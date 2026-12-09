import type { HTMLAttributes, ReactNode } from "react";
import { cn } from "@/lib/cn";

/** พื้นการ์ดบนหน้าจอ (ขาว มุมมน เงาฟ้านุ่ม ตามแบบเลย์เอาต์) — เอกสารพิมพ์ไม่ใช้ */
export const SURFACE = "rounded-2xl border border-navy-100/70 bg-white shadow-[0_1px_2px_rgba(21,89,201,0.04),0_12px_32px_-20px_rgba(21,89,201,0.35)]";

export function Card({ className, ...p }: HTMLAttributes<HTMLDivElement>) {
  return <div className={cn(SURFACE, className)} {...p} />;
}

export function CardHeader({
  title,
  description,
  actions,
  className,
}: {
  title: ReactNode;
  description?: ReactNode;
  actions?: ReactNode;
  className?: string;
}) {
  return (
    <div className={cn("flex flex-wrap items-start gap-3 border-b border-navy-50 px-5 py-3.5", className)}>
      <div className="min-w-0 flex-1">
        <h2 className="font-semibold text-ink-900">{title}</h2>
        {description && <p className="text-sm text-ink-500">{description}</p>}
      </div>
      {actions && <div className="flex items-center gap-2">{actions}</div>}
    </div>
  );
}
