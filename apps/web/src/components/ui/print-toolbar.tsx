import { ArrowLeft } from "lucide-react";
import Link from "next/link";
import type { ComponentType, ReactNode } from "react";
import { SURFACE } from "@/components/ui/card";
import { cn } from "@/lib/cn";

/**
 * แถบปุ่มบนจอของหน้าเอกสารพิมพ์ (ใบเสร็จ · ใบเสนอราคา · ใบยินยอม · ใบสรุป DF · 50 ทวิ)
 * ไม่ถูกพิมพ์ (print:hidden) — ตัวเอกสารด้านล่างยังเป็นแบบเดิม
 * badges = สถานะ/ผลตรวจ hash · children = ปุ่มพิมพ์ (ขวา)
 */
export function PrintToolbar({
  backHref,
  backLabel,
  icon: Icon,
  title,
  sub,
  badges,
  children,
}: {
  backHref: string;
  backLabel: string;
  icon: ComponentType<{ className?: string }>;
  title: ReactNode;
  sub?: ReactNode;
  badges?: ReactNode;
  children?: ReactNode;
}) {
  return (
    <div className={cn(SURFACE, "sticky top-2 z-10 grid print:hidden")}>
      <div className="flex flex-wrap items-center gap-2 p-2.5">
        <Link
          href={backHref}
          className="inline-flex h-10 items-center gap-1.5 rounded-xl border border-navy-100 bg-white px-3 text-sm font-medium text-navy-800 shadow-sm transition-colors hover:bg-navy-50 [&_svg]:size-4"
        >
          <ArrowLeft />
          {backLabel}
        </Link>
        <span className="flex-1" />
        {children && <div className="flex flex-wrap items-center gap-2 [&_a]:rounded-xl [&_button]:rounded-xl">{children}</div>}
      </div>
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2 border-t border-navy-50 px-4 py-3">
        <span className="flex size-10 shrink-0 items-center justify-center rounded-xl bg-navy-50 text-navy-700">
          <Icon className="size-5" />
        </span>
        <div className="min-w-0 flex-1 leading-snug">
          <h1 className="font-bold text-navy-950">{title}</h1>
          {sub && <p className="text-sm text-ink-500 tabular-nums">{sub}</p>}
        </div>
        {badges && <div className="flex flex-wrap items-center gap-1.5">{badges}</div>}
      </div>
    </div>
  );
}
