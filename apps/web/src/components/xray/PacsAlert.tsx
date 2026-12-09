"use client";

import { RefreshCw, WifiOff } from "lucide-react";
import { useState } from "react";
import { cn } from "@/lib/cn";

/**
 * แถบเตือนเมื่อโหลดภาพ X-ray ไม่ได้ (PACS ปิด / เน็ตหลุด) — แสดงเฉพาะในส่วนภาพ
 * ส่วนอื่นของแฟ้มผู้ป่วย (ผังฟัน, SOAP, การเงิน) ยังใช้งานได้ตามปกติ
 * tone="dark" ใช้บนพื้นที่ Viewer
 */
export function PacsAlert({
  message,
  onRetry,
  tone = "light",
  className,
}: {
  message: string;
  onRetry: () => Promise<unknown> | void;
  tone?: "light" | "dark";
  className?: string;
}) {
  const [busy, setBusy] = useState(false);
  return (
    <div
      role="alert"
      className={cn(
        "flex flex-wrap items-center gap-3 rounded-lg px-4 py-3 text-sm",
        tone === "dark" ? "bg-viewer-raised text-ink-100" : "bg-warning-soft text-warning",
        className,
      )}
    >
      <WifiOff className="size-5 shrink-0" />
      <span className="min-w-48 flex-1">
        <span className="block font-medium">{message}</span>
        <span className={tone === "dark" ? "text-ink-400" : "text-warning/80"}>
          ผังฟัน บันทึกการรักษา และการเงินยังใช้งานได้ตามปกติ
        </span>
      </span>
      <button
        disabled={busy}
        onClick={async () => {
          setBusy(true);
          try {
            await onRetry();
          } finally {
            setBusy(false);
          }
        }}
        className={cn(
          "inline-flex h-9 items-center gap-1.5 rounded-lg px-3 font-medium disabled:opacity-60",
          tone === "dark" ? "bg-ink-100 text-ink-900" : "border border-warning/40 bg-white text-warning hover:bg-warning-soft",
        )}
      >
        <RefreshCw className={cn("size-4", busy && "animate-spin")} />
        {busy ? "กำลังลองใหม่…" : "ลองใหม่"}
      </button>
    </div>
  );
}
