"use client";

import {
  CalendarDays,
  ChevronRight,
  Armchair,
  ChartColumn,
  FlaskConical,
  Megaphone,
  Package,
  Plus,
  Receipt,
  RefreshCw,
  Users,
  type LucideIcon,
} from "lucide-react";
import Image from "next/image";
import Link from "next/link";
import { useCallback, useEffect, useState, type ComponentType } from "react";
import { buttonClass } from "@/components/ui/button";
import { SURFACE } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/feedback";
import { ToothIcon } from "@/components/ui/tooth-icon";
import { api } from "@/lib/api";
import { nowLocal } from "@/lib/clinic";
import { cn } from "@/lib/cn";
import { useRealtime } from "@/lib/realtime";
import { useSession } from "@/lib/session";
import type { Appointment, LabCase, Role, StockItem } from "@/lib/types";

interface DisplayItem {
  queueNo: string;
  status: "arrived" | "in_room";
  chairName?: string;
  calledAt?: string;
}

interface Alert {
  key: string;
  icon: LucideIcon;
  text: string;
  href: string;
  tone: "warning" | "danger" | "info";
}

/** กลุ่มสถานะในสรุปวันนี้ — สีผ่าน validator ของ dataviz แล้ว (amber ต่ำกว่า 3:1 จึงต้องมีชื่อกำกับเสมอ) */
const SUMMARY = [
  { key: "done", label: "เสร็จสิ้น", color: "#1f8a5b", statuses: ["awaiting_payment", "done"] },
  { key: "treating", label: "กำลังรักษา", color: "#1f72de", statuses: ["in_room"] },
  { key: "waiting", label: "รอรับบริการ", color: "#d98a0b", statuses: ["booked", "arrived"] },
] as const;

const can = (role: Role | undefined, ...roles: Role[]) => Boolean(role && roles.includes(role));

/** หน้าหลัก: ภาพรวมวันนี้ (นัด คิว สรุป และเรื่องที่ต้องติดตาม) — แสดงเฉพาะข้อมูลจริงตามสิทธิ์ของบทบาท */
export function HomeDashboard() {
  const user = useSession((s) => s.user);
  const role = user?.role;
  const today = nowLocal().slice(0, 10);
  const [appts, setAppts] = useState<Appointment[] | null>(null);
  const [queue, setQueue] = useState<DisplayItem[]>([]);
  const [alerts, setAlerts] = useState<Alert[] | null>(null);
  const [spinning, setSpinning] = useState(false);

  const load = useCallback(() => {
    const jobs: Promise<unknown>[] = [
      api<Appointment[]>(`/api/appointments?date=${today}`).then(setAppts),
      api<DisplayItem[]>("/api/queue/display").then(setQueue),
    ];
    // เรื่องที่ต้องติดตาม: ดึงเฉพาะที่บทบาทนี้มีสิทธิ์ดู
    const found: Alert[] = [];
    if (can(role, "owner", "receptionist"))
      jobs.push(
        api<{ pending: unknown[] }>("/api/billing/worklist").then((w) => {
          if (w.pending.length) found.push({ key: "bill", icon: Receipt, text: `บิลรอชำระ ${w.pending.length} ใบ`, href: "/billing", tone: "info" });
        }),
      );
    if (can(role, "owner", "dentist", "receptionist"))
      jobs.push(
        api<LabCase[]>("/api/lab-cases").then((l) => {
          const late = l.filter((c) => c.overdue).length;
          const soon = l.filter((c) => c.dueSoon).length;
          if (late) found.push({ key: "lab-late", icon: FlaskConical, text: `งานแลปเลยกำหนดรับ ${late} งาน`, href: "/lab", tone: "danger" });
          if (soon) found.push({ key: "lab-soon", icon: FlaskConical, text: `งานแลปใกล้ถึงวันรับ ${soon} งาน`, href: "/lab", tone: "info" });
        }),
      );
    if (can(role, "owner", "assistant"))
      jobs.push(
        api<{ items: StockItem[] }>("/api/stock").then(({ items }) => {
          const low = items.filter((i) => i.low).length;
          const expiring = items.filter((i) => i.expired > 0 || i.expiringSoon > 0).length;
          if (low) found.push({ key: "stock-low", icon: Package, text: `เวชภัณฑ์ใกล้หมดสต็อก ${low} รายการ`, href: "/stock", tone: "warning" });
          if (expiring) found.push({ key: "stock-exp", icon: Package, text: `เวชภัณฑ์หมดอายุ/ใกล้หมดอายุ ${expiring} รายการ`, href: "/stock", tone: "warning" });
        }),
      );
    const order = { danger: 0, warning: 1, info: 2 };
    return Promise.allSettled(jobs).then(() => setAlerts(found.sort((a, b) => order[a.tone] - order[b.tone])));
  }, [today, role]);

  useEffect(() => {
    load();
  }, [load]);
  const live = useRealtime(() => void load());

  const list = appts ?? [];
  const active = list.filter((a) => a.status !== "cancelled");
  const count = (...s: Appointment["status"][]) => active.filter((a) => s.includes(a.status)).length;
  const inRoom = queue.filter((q) => q.status === "in_room").sort((a, b) => (b.calledAt ?? "").localeCompare(a.calledAt ?? ""));
  const waiting = queue.filter((q) => q.status === "arrived");
  const dateLabel = new Date().toLocaleDateString("th-TH", { weekday: "long", day: "numeric", month: "long", year: "numeric", timeZone: "Asia/Bangkok" });

  return (
    <div className="@container mx-auto w-full max-w-[1600px] p-4 sm:p-6">
    <div className="grid gap-5">
      {/* ทักทาย */}
      <section className={cn(SURFACE, "relative overflow-hidden bg-gradient-to-r from-white via-white to-navy-50")}>
        <Image
          src="/home-hero.webp"
          alt=""
          width={602}
          height={154}
          preload
          className="pointer-events-none absolute inset-y-0 right-0 hidden h-full w-auto object-cover [mask-image:linear-gradient(90deg,transparent,#000_35%)] md:block"
        />
        <div className="relative flex items-center gap-5 px-6 py-6 sm:px-8">
          <ToothIcon className="size-16 shrink-0 text-navy-600 drop-shadow-[0_4px_10px_rgba(43,140,240,0.35)]" strokeWidth={1.6} />
          <div className="min-w-0">
            <h1 className="text-2xl font-bold text-navy-950 sm:text-3xl">สวัสดี {user?.name}</h1>
            <p className="mt-1 text-ink-600">
              ยินดีต้อนรับสู่ <b className="text-navy-900">DBDenté</b> — ระบบบริหารคลินิกทันตกรรม + Integrated PACS
            </p>
          </div>
        </div>
      </section>

      {/* วันนี้ + ปุ่ม */}
      <div className="flex flex-wrap items-center gap-3">
        <CalendarDays className="size-7 text-navy-700" />
        <h2 className="text-2xl font-bold text-navy-950">วันนี้</h2>
        <span className="text-ink-600">{dateLabel}</span>
        <span className={cn("inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-sm font-medium", live ? "bg-success-soft text-success" : "bg-ink-100 text-ink-500")}>
          <span className={cn("size-2 rounded-full", live ? "bg-success" : "bg-ink-400")} />
          {live ? "อัปเดตอัตโนมัติ" : "กำลังเชื่อมต่อ…"}
        </span>
        <span className="flex-1" />
        <button
          onClick={async () => {
            setSpinning(true);
            await load();
            setSpinning(false);
          }}
          className={buttonClass("secondary", "lg", "rounded-xl")}
        >
          <RefreshCw className={cn(spinning && "animate-spin")} />
          รีเฟรชข้อมูล
        </button>
        {can(role, "owner", "receptionist") && (
          <Link href="/appointments?new=1" className={buttonClass("primary", "lg", "rounded-xl bg-gradient-to-r from-navy-500 to-navy-700 shadow-md shadow-navy-600/25 hover:brightness-110")}>
            <Plus />
            เพิ่มนัดหมาย
          </Link>
        )}
      </div>

      {/* ตัวเลขวันนี้ */}
      <div className="grid gap-4 @xl:grid-cols-2 @5xl:grid-cols-4">
        <Stat href="/appointments" icon={CalendarDays} label="นัดหมายวันนี้" value={appts && active.length} tone="blue" />
        <Stat href="/queue" icon={Users} label="มารับบริการแล้ว" value={appts && count("arrived", "in_room", "awaiting_payment", "done")} tone="green" />
        <Stat href="/queue" icon={Armchair} label="รอเรียกคิว" value={appts && count("arrived")} tone="amber" />
        <Stat href="/queue" icon={ToothIcon} label="การรักษาที่กำลังดำเนินการ" value={appts && count("in_room")} tone="violet" />
      </div>

      <div className="grid items-start gap-5 @5xl:grid-cols-[1.15fr_1fr]">
        {/* คิว */}
        <section className={cn(SURFACE, "p-5")}>
          <CardTitle icon={Users} title="คิวเรียกบริการ" note="(ล่าสุด)" href="/queue" link="ดูคิวทั้งหมด" />
          <div className="mt-4 grid gap-4 sm:grid-cols-[minmax(0,0.9fr)_minmax(0,1fr)]">
            <div className="flex flex-col overflow-hidden rounded-2xl bg-gradient-to-br from-navy-400 via-navy-500 to-navy-700 p-3 text-center shadow-lg shadow-navy-600/25">
              <p className="py-2 text-xl font-bold text-white">คิวปัจจุบัน</p>
              <div className="flex flex-1 flex-col items-center justify-center rounded-xl bg-white px-3 py-5">
                {inRoom[0] ? (
                  <>
                    <p className="text-6xl leading-none font-bold tracking-tight text-navy-950 tabular-nums">{inRoom[0].queueNo}</p>
                    <p className="mt-3 flex items-center gap-2 border-t border-navy-100 pt-3 text-xl font-semibold text-navy-800">
                      <ToothIcon className="size-6 text-navy-600" />
                      {inRoom[0].chairName}
                    </p>
                  </>
                ) : (
                  <p className="py-6 text-ink-500">ยังไม่มีการเรียกคิว</p>
                )}
              </div>
            </div>
            <div className="min-w-0">
              <div className="grid grid-cols-2 rounded-xl bg-navy-50 py-2 text-center text-sm font-semibold text-navy-800">
                <span>ลำดับคิว</span>
                <span>ห้องบริการ</span>
              </div>
              {waiting.length === 0 ? (
                <p className="py-8 text-center text-sm text-ink-500">ไม่มีคิวรอ</p>
              ) : (
                <ol className="mt-2 grid gap-1.5">
                  {waiting.slice(0, 5).map((q) => (
                    <li key={q.queueNo} className="grid grid-cols-2 items-center rounded-xl bg-navy-50/50 py-2 text-center ring-1 ring-navy-100/70">
                      <span className="text-lg font-bold text-navy-950 tabular-nums">{q.queueNo}</span>
                      <span className="flex items-center justify-center gap-1.5 text-sm font-medium text-navy-900">
                        {q.chairName ? (
                          <>
                            <ToothIcon className="size-4 text-navy-600" />
                            {q.chairName}
                          </>
                        ) : (
                          <span className="text-ink-500">รอเรียก</span>
                        )}
                      </span>
                    </li>
                  ))}
                  {waiting.length > 5 && <li className="text-center text-xs text-ink-500">และอีก {waiting.length - 5} คิว</li>}
                </ol>
              )}
            </div>
          </div>
        </section>

        <div className="grid content-start gap-5">
          {/* สรุปวันนี้ */}
          <section className={cn(SURFACE, "p-5")}>
            <CardTitle icon={ChartColumn} title="สรุปการให้บริการวันนี้" />
            {appts ? <Summary appts={active.filter((a) => a.status !== "no_show")} noShow={count("no_show")} /> : <Skeleton className="mt-4 h-28" />}
          </section>

          {/* แจ้งเตือน */}
          <section className={cn(SURFACE, "p-5")}>
            <CardTitle icon={Megaphone} title="แจ้งเตือน / ประกาศ" />
            {!alerts ? (
              <Skeleton className="mt-4 h-16" />
            ) : alerts.length === 0 ? (
              <p className="mt-3 text-sm text-ink-500">ไม่มีเรื่องที่ต้องติดตามตอนนี้</p>
            ) : (
              <ul className="mt-3 grid gap-1">
                {alerts.map((a) => (
                  <li key={a.key}>
                    <Link href={a.href} className="group flex items-center gap-3 rounded-xl px-2 py-2 hover:bg-navy-50">
                      <span
                        className={cn(
                          "flex size-8 shrink-0 items-center justify-center rounded-lg [&_svg]:size-4",
                          a.tone === "danger" ? "bg-danger-soft text-danger" : a.tone === "warning" ? "bg-warning-soft text-warning" : "bg-navy-50 text-navy-700",
                        )}
                      >
                        <a.icon />
                      </span>
                      <span className="flex-1 text-sm text-ink-800">{a.text}</span>
                      <ChevronRight className="size-4 text-ink-400 group-hover:text-navy-700" />
                    </Link>
                  </li>
                ))}
              </ul>
            )}
          </section>
        </div>
      </div>
    </div>
    </div>
  );
}

const TONE = {
  blue: { card: "from-white to-navy-50/70", icon: "bg-navy-100 text-navy-700" },
  green: { card: "from-white to-success-soft/70", icon: "bg-success-soft text-success" },
  amber: { card: "from-white to-warning-soft/70", icon: "bg-warning-soft text-warning" },
  violet: { card: "from-white to-violet-50", icon: "bg-violet-100 text-violet-700" },
} as const;

function Stat({ href, icon: Icon, label, value, tone }: { href: string; icon: ComponentType<{ className?: string }>; label: string; value: number | null; tone: keyof typeof TONE }) {
  const t = TONE[tone];
  return (
    <Link href={href} className={cn(SURFACE, "group flex items-center gap-4 bg-gradient-to-br p-4 transition-shadow hover:shadow-[0_14px_36px_-18px_rgba(21,89,201,0.5)]", t.card)}>
      <span className={cn("flex size-14 shrink-0 items-center justify-center rounded-2xl [&_svg]:size-7", t.icon)}>
        <Icon />
      </span>
      <span className="min-w-0 flex-1">
        <span className="line-clamp-2 block leading-snug font-semibold text-navy-950">{label}</span>
        {value === null ? (
          <Skeleton className="mt-1.5 h-8 w-16" />
        ) : (
          <span className="block">
            <span className="text-3xl font-bold text-navy-950 tabular-nums">{value}</span> <span className="text-ink-600">ราย</span>
          </span>
        )}
      </span>
      <ChevronRight className="size-5 self-start text-ink-400 group-hover:text-navy-700" />
    </Link>
  );
}

function CardTitle({ icon: Icon, title, note, href, link }: { icon: LucideIcon; title: string; note?: string; href?: string; link?: string }) {
  return (
    <div className="flex items-center gap-2.5">
      <Icon className="size-6 text-navy-600" />
      <h3 className="text-lg font-bold text-navy-950">
        {title} {note && <span className="font-normal text-ink-500">{note}</span>}
      </h3>
      <span className="flex-1" />
      {href && (
        <Link href={href} className="flex items-center gap-0.5 text-sm font-medium text-navy-700 hover:underline">
          {link}
          <ChevronRight className="size-4" />
        </Link>
      )}
    </div>
  );
}

/** ยอดรวม + แถบสัดส่วนบาง (ไม่มีตัวเลขบนแถบ) + รายการชื่อ/จำนวน/% — ตาม dataviz: part-to-whole ที่มีตัวเลขกำกับข้าง ๆ */
function Summary({ appts, noShow }: { appts: Appointment[]; noShow: number }) {
  const total = appts.length;
  const rows = SUMMARY.map((s) => ({ ...s, n: appts.filter((a) => (s.statuses as readonly string[]).includes(a.status)).length }));
  const pct = (n: number) => (total ? Math.round((n / total) * 100) : 0);
  return (
    <div className="mt-4 grid items-center gap-5 sm:grid-cols-[auto_1fr]">
      <div className="text-center sm:pr-5 sm:text-left">
        <p className="text-5xl leading-none font-bold text-navy-950 tabular-nums">{total}</p>
        <p className="mt-1 text-sm text-ink-600">ราย รวมทั้งหมด</p>
      </div>
      <div className="min-w-0">
        {total > 0 ? (
          <div className="flex h-3 gap-0.5 overflow-hidden rounded-full" role="img" aria-label={rows.map((r) => `${r.label} ${r.n} ราย`).join(", ")}>
            {rows
              .filter((r) => r.n)
              .map((r) => (
                <span key={r.key} title={`${r.label} ${r.n} ราย (${pct(r.n)}%)`} className="h-full first:rounded-l-full last:rounded-r-full" style={{ width: `${(r.n / total) * 100}%`, background: r.color }} />
              ))}
          </div>
        ) : (
          <div className="h-3 rounded-full bg-ink-100" />
        )}
        <ul className="mt-3 grid gap-1.5">
          {rows.map((r) => (
            <li key={r.key} className="grid grid-cols-[auto_1fr_auto_3.5rem] items-center gap-2.5 text-sm">
              <span className="size-3 rounded-full" style={{ background: r.color }} />
              <span className="text-ink-800">{r.label}</span>
              <span className="font-semibold text-navy-950 tabular-nums">{r.n} ราย</span>
              <span className="text-right text-ink-600 tabular-nums">{pct(r.n)}%</span>
            </li>
          ))}
        </ul>
        {noShow > 0 && <p className="mt-2 text-xs text-ink-500">ไม่มาตามนัด {noShow} ราย (ไม่นับในยอดรวม)</p>}
      </div>
    </div>
  );
}

