# zero-to-tech

个人站点 ＋「文字实验室」：前端 Next.js 静态导出，后端 FastAPI ＋ SQLite（拼音、情绪分析）。
Nginx 托管前端静态文件，`/api/` 反代到本机 FastAPI；**前端构建在 GitHub Actions 上完成，服务器不装 Node、不跑 build**。

本地开发：`npm install && npm run dev`，`.env.local` 填 `NEXT_PUBLIC_API_BASE_URL=http://127.0.0.1:8000`；后端 `cd backend && .venv/bin/fastapi dev`。

## 部署到服务器

前提：服务器装好 Python 3.10+ 和 Nginx。**不需要装 Node.js**。

**1. 拉取代码**

```bash
sudo mkdir -p /home/ubuntu/zero-to-tech
sudo chown ubuntu:ubuntu /home/ubuntu/zero-to-tech
sudo -u ubuntu git clone git@github.com:jyc18224/zero-to-tech.git /home/ubuntu/zero-to-tech
```

**2. 后端：建环境、装依赖、写配置**

```bash
cd /home/ubuntu/zero-to-tech/backend
python3 -m venv --prompt=zero-to-tech .venv      # 首次部署才需要
.venv/bin/pip install -r requirements.txt
cp .env.example .env                              # 按「配置说明」填好
```

**3. 后端：委托给 systemd**（首次部署才需要）

新建 `/etc/systemd/system/zero-backend.service`：

```ini
[Unit]
Description=zero-to-tech backend
After=network-online.target
Wants=network-online.target

[Service]
User=ubuntu
Group=ubuntu
WorkingDirectory=/home/ubuntu/zero-to-tech/backend
EnvironmentFile=/home/ubuntu/zero-to-tech/backend/.env
ExecStart=/home/ubuntu/zero-to-tech/backend/.venv/bin/fastapi run
Restart=always
RestartSec=3

[Install]
WantedBy=multi-user.target
```

```bash
sudo systemctl daemon-reload
sudo systemctl enable --now zero-backend
systemctl status zero-backend --no-pager | head -5   # 看到 active (running) 就对了
```

**4. Nginx：静态文件 ＋ `/api/` 反向代理**（首次部署才需要）

编辑 `/etc/nginx/sites-enabled/default`：

```nginx
server {
    listen 80 default_server;
    server_name _;

    root /home/ubuntu/zero-to-tech/out;
    index index.html;

    location / {
        try_files $uri $uri.html $uri/ =404;      # /text-lab → text-lab.html
    }

    location /api/ {
        proxy_pass http://127.0.0.1:8000;         # 末尾不要加斜杠
        proxy_set_header Host            $host;
        proxy_set_header X-Real-IP       $remote_addr;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
    }
}
```

```bash
sudo nginx -t && sudo systemctl reload nginx
```

**5. 目录权限**（首次部署必做）

```bash
sudo chown -R ubuntu:ubuntu /home/ubuntu/zero-to-tech
```

服务以 `ubuntu` 运行，代码和数据库就必须归 `ubuntu`。漏掉这步，页面能打开、但提交分析会报
`attempt to write a readonly database`——因为 SQLite 还要在数据库所在目录里写 journal 文件。

**6. 域名与 HTTPS**（首次部署才需要）

1. 在域名控制台加两条 A 记录：主机记录分别填 `@` 和 `www`，记录值都填服务器 IP（服务器在中国大陆的，要先完成 ICP 备案）
2. 给网站单独建一份以域名命名的配置，`default` 只留作兜底：

   ```bash
   sudo cp /etc/nginx/sites-available/default /etc/nginx/sites-available/example.com
   sudo vim /etc/nginx/sites-available/example.com
   sudo vim /etc/nginx/sites-available/default
   sudo ln -s /etc/nginx/sites-available/example.com /etc/nginx/sites-enabled/
   sudo nginx -t && sudo systemctl reload nginx
   ```

   - `example.com`：两行 `listen` 去掉 `default_server`，`server_name _;` 改成 `server_name example.com www.example.com;`，再加一行 `access_log /var/log/nginx/example.com.access.log;`
   - `default`：整个换成兜底块——`listen 80 default_server;`、`listen [::]:80 default_server;`、`server_name _;`、`return 404;`

3. 安装 certbot，签发证书（两个域名都要选上，直接回车即全选）：

   ```bash
   sudo snap install --classic certbot
   sudo ln -s /snap/bin/certbot /usr/bin/certbot
   sudo certbot --nginx
   sudo certbot renew --dry-run      # 彩排一次续期，跑通就不用管了
   ```


**7. 安全组 / 防火墙**

只放行 **22（SSH）** 和 **80（HTTP）**。**8000 不要放行**——后端只监听 `127.0.0.1`，由 Nginx 转发。

**8. 验证**

浏览器访问 `https://example.com`，地址栏不再标"不安全"；再敲 `http://` 开头的，应该自动跳到 `https://`。做一次分析、看一眼历史记录。


**9. 首次上线前端**

推一次代码到 `master`，由 CI 构建并部署（见下一节）；然后在浏览器访问 `http://服务器IP`，做一次分析、看一眼历史记录。

## CI/CD：推送即部署

`.github/workflows/deploy.yml`，push 到 `master` 自动执行：

- **CI**：GitHub 临时容器里 `npm ci` → `npm run build`，产出 `out/`
- **CD**：备份线上 `out.prev` → `rsync` 到 `/home/ubuntu/zero-to-tech/out/` → `curl` 冒烟测试

仓库 `Settings → Secrets and variables → Actions` 需要 3 个 secret：

| Secret | 值 |
|---|---|
| `SSH_HOST` | 服务器 IP |
| `SSH_USER` | `ubuntu` |
| `SSH_PRIVATE_KEY` | 部署专用 ed25519 私钥全文 |

对应公钥装在服务器的 `/home/ubuntu/.ssh/authorized_keys`（`chmod 600`）。

### 换服务器 / 换域名时，这些地方要一起改

CI 里的地址全来自 Secrets，**改地址不用改代码**；但服务器那一侧的路径、用户、证书不会自己跟着变，必须逐项对齐：

| # | 位置 | 要改什么 |
|---|---|---|
| 1 | GitHub → Settings → Secrets and variables → **Actions / Secrets** | `SSH_HOST`（新 IP 或域名）、`SSH_USER`（新机器的登录用户；RainYun 这类镜像通常只有 `root`）、`SSH_PRIVATE_KEY`（新机器要重新装公钥） |
| 2 | 同上 → **Variables** 页签 | 只有用 `vars.*` 时才生效，本项目走的是 Secrets 同名项，别两处混填 |
| 3 | **Environment secrets** | 仅当 workflow 里写了 `environment: xxx` 才存在；换机时最容易被忘掉的一层，本项目未使用 |
| 4 | 新服务器 `~/.ssh/authorized_keys` | 追加 `.pub` 内容；`chmod 700 ~/.ssh && chmod 600 ~/.ssh/authorized_keys`；用 root 登录还要确认 `sshd_config` 允许 `PermitRootLogin prohibit-password` |
| 5 | `deploy.yml` 的 `env` 默认值 | `SSH_PORT` / `DEPLOY_PATH` / `SMOKE_URL` 的兜底值是按旧机器写的；新机器只要加同名 Secret 就覆盖，兜底值也建议一起改掉 |
| 6 | 新服务器上的目标目录 | `mkdir -p $DEPLOY_PATH` 并把属主改成部署用户；`rsync --delete` 会删掉该目录里多出来的文件 |
| 7 | nginx 的 `root` | 必须等于 `DEPLOY_PATH`。否则同步成功、页面还是旧的，最容易误判成"部署没生效" |
| 8 | 后端 systemd unit | `User` / `WorkingDirectory` / `EnvironmentFile` / `ExecStart` 里所有 `/home/ubuntu/...` 都要换 |
| 9 | DNS A 记录 ＋ 备案 | `@` 与 `www` 指向新 IP；大陆机房未备案会被拦在门口 |
| 10 | 防火墙 / 安全组 | 放行 22（端口改过就放新端口）、80、443；8000 仍然不要放行 |

换完按 1→4 的顺序验，哪一步断就是哪一类问题：

```bash
ssh -p <port> -i <key> <user>@<host> 'echo ok'                        # 1 能登录
ssh -p <port> -i <key> <user>@<host> 'test -w <DEPLOY_PATH>'          # 2 目录可写
rsync -avzn -e 'ssh -p <port> -i <key>' out/ <user>@<host>:<DEPLOY_PATH>/   # 3 干跑（-n 不落盘）
curl -sI http://<host>/ | head -3                                     # 4 线上 200
```

## 配置说明

| 变量 | 位置 | 线上值 |
|---|---|---|
| `NEXT_PUBLIC_API_BASE_URL` | 前端，构建期注入 | **留空**（留空即请求同源 `/api/...`） |
| `ALLOWED_ORIGINS` | `backend/.env` | 前后端同源，正常访问用不到；仅本地开发需要 |

`NEXT_PUBLIC_*` 会被编译进 JS，所以 CI 在构建前写一份 `.env.production`：

```yaml
- run: printf 'NEXT_PUBLIC_API_BASE_URL=\n' > .env.production
```

两点必须守住：**变量名要和代码一致**（代码读的是 `NEXT_PUBLIC_API_BASE_URL`，少一个 `_URL` 会让请求变成 `/undefined/api/analyze`）；**值不能填 `/api`**，否则会拼成 `/api/api/analyze`。

## 日常发布

前端改动，不用登服务器：

```bash
git push            # CI 自动构建并部署，1 分钟左右生效
```

后端改动：

```bash
cd ~/zero-to-tech && git pull
sudo systemctl restart zero-backend
```

回滚前端（部署前会自动留 `out.prev`）：

```bash
cd /home/ubuntu/zero-to-tech
mv out out.new && mv out.prev out && mv out.new out.prev
```

## 常用运维命令

```bash
sudo systemctl status zero-backend     # 看状态
sudo systemctl restart zero-backend    # 重启
sudo systemctl stop zero-backend       # 停掉
journalctl -u zero-backend -f          # 实时看日志（Ctrl+C 退出）
journalctl -u zero-backend -n 50       # 看最后 50 行

sudo nginx -t                          # 改完 Nginx 配置先验语法
sudo systemctl reload nginx            # 再让它重读

curl -sI localhost | head -3                          # 静态页是否正常
curl -s -o /dev/null -w '%{http_code}\n' localhost/api/profile   # 反代是否通
```

排错先看响应头的 `Server`：`uvicorn` 说明是应用抛异常，去 `journalctl` 找 traceback 末行；`nginx` 说明请求压根没到后端，查 `location` 与产物路径。
