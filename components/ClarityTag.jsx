"use client";

import { useEffect } from "react";
import Clarity from "@microsoft/clarity";

export default function ClarityTag() {
  useEffect(() => {
    const id = process.env.NEXT_PUBLIC_CLARITY_ID;
    if (!id) return;          // 没配 ID 就静默跳过，本地开发默认不采集
    Clarity.init(id);
  }, []);

  return null;                // 不渲染任何可见内容
}
