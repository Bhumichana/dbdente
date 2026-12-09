import { ChevronRight } from "lucide-react";
import Link from "next/link";
import type { ComponentType, ReactNode } from "react";
import { SURFACE } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/feedback";
import { cn } from "@/lib/cn";

export const STAT_TONE = {
  blue: { card: "from-white to-navy-50/70", icon: "bg-navy-100 text-navy-700", num: "text-navy-950" },
  green: { card: "from-white to-success-soft/70", icon: "bg-success-soft text-success", num: "text-navy-950" },
  amber: { card: "from-white to-warning-soft/70", icon: "bg-warning-soft text-warning", num: "text-navy-950" },
  violet: { card: "from-white to-violet-50", icon: "bg-violet-100 text-violet-700", num: "text-navy-950" },
  red: { card: "from-white to-danger-soft/80", icon: "bg-danger-soft text-danger", num: "text-danger" },
  gray: { card: "from-white to-ink-50", icon: "bg-ink-100 text-ink-500", num: "text-navy-950" },
} as const;
export type StatTone = keyof typeof STAT_TONE;

/**
 * การ์ดตัวเลขสรุป (ไอคอนสี + ป้าย + ตัวเลขใหญ่) — ใช้ทั้งหน้าหลักและหน้าการเงิน
 * value = null → กำลังโหลด · href → ทั้งการ์ดเป็นลิงก์
 */
export function StatCard({
  icon: Icon,
  label,
  value,
  unit,
  note,
  tone = "blue",
  href,
  className,
}: {
  icon: ComponentType<{ className?: string }>;
  label: string;
  value: ReactNode | null;
  unit?: string;
  note?: ReactNode;
  tone?: StatTone;
  href?: string;
  className?: string;
}) {
  const t = STAT_TONE[tone];
  const body = (
    <>
      <span className={cn("flex size-14 shrink-0 items-center justify-center rounded-2xl [&_svg]:size-7", t.icon)}>
        <Icon />
      </span>
      <span className="min-w-0 flex-1">
        <span className="line-clamp-2 block leading-snug font-semibold text-navy-950">{label}</span>
        {value === null ? (
          <Skeleton className="mt-1.5 h-8 w-16" />
        ) : (
          <span className="block truncate">
            <span className={cn("text-3xl font-bold tabular-nums", t.num)}>{value}</span>
            {unit && <span className="text-ink-600"> {unit}</span>}
          </span>
        )}
        {note && <span className="block truncate text-sm text-ink-500">{note}</span>}
      </span>
      {href && <ChevronRight className="size-5 self-start text-ink-400 group-hover:text-navy-700" />}
    </>
  );
  const cls = cn(SURFACE, "group flex items-center gap-4 bg-gradient-to-br p-4", t.card, className);
  return href ? (
    <Link href={href} className={cn(cls, "transition-shadow hover:shadow-[0_14px_36px_-18px_rgba(21,89,201,0.5)]")}>
      {body}
    </Link>
  ) : (
    <div className={cls}>{body}</div>
  );
}
