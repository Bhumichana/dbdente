"use client";

import { CalendarCheck, CalendarDays, ChartColumn, FlaskConical, Layers, Package, Receipt, Stethoscope, Store, TrendingDown, TrendingUp, UserPlus, UserRoundCheck, Wallet } from "lucide-react";
import Link from "next/link";
import { useEffect, useState } from "react";
import { buttonClass } from "@/components/ui/button";
import { Card, CardHeader, SURFACE } from "@/components/ui/card";
import { Alert, EmptyState, Skeleton } from "@/components/ui/feedback";
import { BranchFilter, branchQuery, type BranchScope } from "./BranchFilter";
import { PageHero } from "@/components/ui/page-hero";
import { StatCard } from "@/components/ui/stat-card";
import { api, ApiError } from "@/lib/api";
import { addDays } from "@/lib/clinic";
import { cn } from "@/lib/cn";
import { thaiDate, todayTH } from "@/lib/format";
import { baht } from "@/lib/money";
import { useRole } from "@/lib/session";
import type { ReportSummary } from "@/lib/types";

type Range = "7" | "30" | "month" | "90";
const RANGES: { v: Range; label: string }[] = [
  { v: "7", label: "7 วัน" },
  { v: "30", label: "30 วัน" },
  { v: "month", label: "เดือนนี้" },
  { v: "90", label: "90 วัน" },
];
const rangeOf = (r: Range) => {
  const to = todayTH();
  if (r === "month") return { from: `${to.slice(0, 7)}-01`, to };
  return { from: addDays(to, -(Number(r) - 1)), to };
};
/** ตัวเลขย่อสำหรับแกน/ป้าย: 12,500 → 12.5K */
const short = (satang: number) => {
  const b = satang / 100;
  return b >= 1_000_000 ? `${(b / 1_000_000).toFixed(1)}M` : b >= 1000 ? `${Math.round(b / 100) / 10}K` : String(Math.round(b));
};

/** Dashboard: เจ้าของเห็นทั้งคลินิก · ทันตแพทย์เห็นเฉพาะของตัวเอง · เคาน์เตอร์ใช้รายงานปิดยอด */
export function Dashboard() {
  const role = useRole();
  const [range, setRange] = useState<Range>("30");
  const [branch, setBranch] = useState<BranchScope>("all");
  const [data, setData] = useState<ReportSummary | null>(null);
  const [error, setError] = useState<string | null>(null);
  const { from, to } = rangeOf(range);
  useEffect(() => {
    if (role === "receptionist") return;
    api<ReportSummary>(`/api/reports/summary?from=${from}&to=${to}${branchQuery(branch)}`).then(setData, (e: ApiError) => setError(e.message));
  }, [from, to, role, branch]);

  if (role === "receptionist")
    return (
      <div>
        <PageHero title="รายงาน" />
        <div className="mx-auto max-w-xl p-6">
        <EmptyState
          className={cn(SURFACE, "border-solid py-14")}
          icon={<CalendarCheck />}
          title="รายงานของเคาน์เตอร์คือรายงานปิดยอด"
          action={
            <Link href="/billing/close" className={buttonClass()}>
              เปิดรายงานปิดยอด
            </Link>
          }
        >
          ดูยอดรับตามช่องทาง เงินสดในลิ้นชัก และประวัติการปิดยอด
        </EmptyState>
        </div>
      </div>
    );
  if (error) return <Alert className="m-6">{error}</Alert>;

  const k = data?.kpis;
  const delta = k && k.prevRevenue ? (k.revenue - k.prevRevenue) / k.prevRevenue : null;

  const title = (icon: React.ReactNode, text: string) => (
    <span className="flex items-center gap-2 [&_svg]:size-5 [&_svg]:text-navy-600">
      {icon}
      {text}
    </span>
  );

  return (
    <div>
      <PageHero title="รายงาน">
        <span className="flex items-center gap-1.5 text-ink-700">
          <CalendarDays className="size-4 text-navy-700" />
          {thaiDate(from)} – {thaiDate(to)}
        </span>
        {data?.scope === "self" && <span className="rounded-full bg-navy-50 px-3 py-0.5 text-sm font-medium text-navy-700 ring-1 ring-navy-100">เฉพาะเคสของคุณ</span>}
      </PageHero>
    <div className="mx-auto grid max-w-6xl gap-5 p-4 sm:p-6">
      {/* ตัวกรองแถวเดียวเหนือกราฟ */}
      <div className={cn(SURFACE, "flex flex-wrap items-center gap-3 p-3")}>
        <span className="pl-1 text-sm font-medium text-navy-900">ช่วงเวลา</span>
        <div role="tablist" aria-label="ช่วงเวลา" className="flex flex-wrap gap-1.5">
          {RANGES.map((r) => (
            <button
              key={r.v}
              role="tab"
              aria-selected={range === r.v}
              onClick={() => setRange(r.v)}
              className={cn(
                "h-10 rounded-full px-4 text-sm font-medium transition-colors",
                range === r.v ? "bg-gradient-to-r from-navy-500 to-navy-700 text-white shadow-sm" : "bg-navy-50 text-navy-800 hover:bg-navy-100",
              )}
            >
              {r.label}
            </button>
          ))}
        </div>
        <BranchFilter value={branch} onChange={setBranch} className="ml-auto" />
      </div>

      {!data || !k ? (
        <Skeleton className="h-96 rounded-2xl" />
      ) : (
        <>
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <StatCard
              icon={delta !== null && delta < 0 ? TrendingDown : TrendingUp}
              tone="blue"
              label="รายได้ค่ารักษา"
              value={`฿${baht(k.revenue).replace(/\.00$/, "")}`}
              note={
                delta !== null && (
                  <span className={cn("font-medium", delta >= 0 ? "text-success" : "text-danger")}>
                    {delta >= 0 ? "▲" : "▼"} {Math.abs(delta * 100).toFixed(1)}% จากช่วงก่อนหน้า
                  </span>
                )
              }
            />
            <StatCard
              icon={Stethoscope}
              tone="green"
              label="Visit ที่รักษาเสร็จ"
              value={k.visits.toLocaleString("th-TH")}
              unit="ครั้ง"
              note={`เฉลี่ย ฿${baht(k.avgPerVisit).replace(/\.00$/, "")} / visit`}
            />
            <StatCard icon={UserPlus} tone="violet" label={data.scope === "self" ? "ผู้ป่วยใหม่ที่ฉันรักษา" : "ผู้ป่วยใหม่"} value={k.newPatients.toLocaleString("th-TH")} unit="ราย" />
            <StatCard
              icon={UserRoundCheck}
              tone={k.showRate != null && k.showRate < 0.85 ? "amber" : "green"}
              label="อัตรามาตามนัด"
              value={k.showRate == null ? "—" : `${(k.showRate * 100).toFixed(1)}%`}
              note={`ไม่มาตามนัด ${k.noShow} ราย`}
            />
          </div>

          {data.watch && (
            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
              <StatCard compact href="/billing" icon={Receipt} tone={data.watch.outstanding > 0 ? "amber" : "gray"} label="บิลรอชำระ" value={`฿${baht(data.watch.outstanding).replace(/\.00$/, "")}`} />
              <StatCard compact href="/installments" icon={Wallet} tone="gray" label="มัดจำคงเหลือของผู้ป่วย" value={`฿${baht(data.watch.deposits).replace(/\.00$/, "")}`} />
              <StatCard compact href="/lab" icon={FlaskConical} tone={data.watch.labOverdue > 0 ? "red" : "gray"} label="งานแล็บเลยกำหนด" value={data.watch.labOverdue} unit="งาน" />
              <StatCard compact href="/stock" icon={Package} tone={data.watch.stockLow > 0 ? "amber" : "gray"} label="วัสดุต่ำกว่าจุดสั่งซื้อ" value={data.watch.stockLow} unit="รายการ" />
            </div>
          )}

          <Card>
            <CardHeader title={title(<ChartColumn />, "รายได้รายวัน")} description="ค่ารักษาจากใบเสร็จที่ชำระแล้ว (ไม่รวมรับมัดจำ)" />
            <DailyBars days={data.byDay} />
          </Card>

          {(data.byBranch?.length ?? 0) > 1 && (
            <Card>
              <CardHeader title={title(<Store />, "รายได้ตามสาขา")} />
              <RankBars rows={data.byBranch!} total={k.revenue} />
            </Card>
          )}
          <div className={cn("grid gap-5", data.byDentist.length > 0 && "lg:grid-cols-2")}>
            {data.byDentist.length > 0 && (
              <Card>
                <CardHeader title={title(<Stethoscope />, "รายได้ตามทันตแพทย์")} />
                <RankBars rows={data.byDentist} total={k.revenue} />
              </Card>
            )}
            <Card>
              <CardHeader title={title(<Layers />, "รายได้ตามหมวดหัตถการ")} />
              <RankBars rows={data.byCategory} total={k.revenue} />
            </Card>
          </div>
          <Card>
            <CardHeader title={title(<TrendingUp />, "หัตถการที่ทำรายได้สูงสุด")} />
            <RankBars rows={data.topProcedures} total={k.revenue} />
          </Card>
        </>
      )}
    </div>
    </div>
  );
}

/** แท่งรายวัน (สีเดียว) · แกน y เดียว · เส้นกริดจาง · ชี้/แตะเพื่อดูค่า · มีตารางให้ดูแทนได้ */
function DailyBars({ days }: { days: { date: string; revenue: number }[] }) {
  const [hover, setHover] = useState<number | null>(null);
  const max = Math.max(...days.map((d) => d.revenue), 1);
  // เพดานแกนปัดขึ้นเป็นเลขกลมๆ
  const step = 10 ** Math.floor(Math.log10(max / 100)) * 100;
  const top = Math.ceil(max / step / 4) * step * 4;
  const ticks = [0, 0.25, 0.5, 0.75, 1].map((f) => f * top);
  const W = 900;
  const H = 240;
  const padL = 44;
  const padB = 24;
  const padT = 12;
  const bw = (W - padL) / days.length;
  const y = (v: number) => padT + (H - padB - padT) * (1 - v / top);
  const labelEvery = Math.ceil(days.length / 10);
  const h = hover != null ? days[hover] : null;

  return (
    <div className="grid gap-2 p-4">
      <div className="relative">
        <svg viewBox={`0 0 ${W} ${H}`} className="h-auto w-full" role="img" aria-label="กราฟแท่งรายได้รายวัน" onMouseLeave={() => setHover(null)}>
          {ticks.map((t) => (
            <g key={t}>
              <line x1={padL} x2={W} y1={y(t)} y2={y(t)} className="stroke-ink-100" strokeWidth={1} />
              <text x={padL - 6} y={y(t) + 4} textAnchor="end" className="fill-ink-400 font-mono text-[10px]">
                {short(t)}
              </text>
            </g>
          ))}
          {days.map((d, i) => {
            const x = padL + i * bw;
            const barW = Math.max(1, bw - 2); // ช่องว่าง 2px ระหว่างแท่ง
            const bh = (H - padB) - y(d.revenue);
            const r = Math.min(4, barW / 2, bh);
            const yTop = y(d.revenue);
            return (
              <g key={d.date}>
                {d.revenue > 0 && (
                  // มุมโค้งเฉพาะด้านบน ฐานติดแกน
                  <path
                    d={`M${x + 1},${H - padB} V${yTop + r} Q${x + 1},${yTop} ${x + 1 + r},${yTop} H${x + 1 + barW - r} Q${x + 1 + barW},${yTop} ${x + 1 + barW},${yTop + r} V${H - padB} Z`}
                    className={cn(hover === i ? "fill-navy-700" : "fill-navy-500")}
                  />
                )}
                {i % labelEvery === 0 && (
                  <text x={x + bw / 2} y={H - 6} textAnchor="middle" className="fill-ink-400 font-mono text-[10px]">
                    {Number(d.date.slice(8))}
                  </text>
                )}
                {/* พื้นที่ชี้ใหญ่กว่าแท่ง */}
                <rect x={x} y={0} width={bw} height={H - padB} fill="transparent" onMouseEnter={() => setHover(i)} onClick={() => setHover(i)} />
              </g>
            );
          })}
        </svg>
        {h && hover != null && (
          <div
            role="status"
            className="pointer-events-none absolute top-0 -translate-x-1/2 rounded-lg border border-navy-100 bg-white px-3 py-1.5 text-xs shadow-md"
            style={{ left: `${((padL + (hover + 0.5) * bw) / W) * 100}%` }}
          >
            <div className="text-ink-500">{thaiDate(h.date, { weekday: "short", day: "numeric", month: "short" })}</div>
            <div className="font-mono text-sm text-ink-900">฿{baht(h.revenue)}</div>
          </div>
        )}
      </div>
      <details className="text-sm">
        <summary className="cursor-pointer font-medium text-navy-700">ดูเป็นตาราง</summary>
        <div className="mt-2 max-h-64 overflow-y-auto">
          <table className="w-full">
            <tbody className="divide-y divide-ink-100">
              {days.map((d) => (
                <tr key={d.date}>
                  <td className="py-1 pr-4">{thaiDate(d.date, { weekday: "short", day: "numeric", month: "short" })}</td>
                  <td className="py-1 text-right font-mono">{baht(d.revenue)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </details>
    </div>
  );
}

/** แท่งแนวนอนเรียงจากมากไปน้อย (สีเดียว — ป้ายชื่อบอกตัวตน ไม่ใช้สีแยก) */
function RankBars({ rows, total }: { rows: { label: string; revenue: number }[]; total: number }) {
  const max = Math.max(...rows.map((r) => r.revenue), 1);
  if (!rows.length) return <p className="px-4 py-6 text-sm text-ink-400">ยังไม่มีข้อมูลในช่วงนี้</p>;
  return (
    <ul className="grid gap-2.5 p-4">
      {rows.map((r) => (
        <li key={r.label} className="grid gap-1" title={`${r.label}: ฿${baht(r.revenue)}`}>
          <div className="flex items-baseline gap-2 text-sm">
            <span className="min-w-0 flex-1 truncate text-ink-800">{r.label}</span>
            <span className="font-mono text-ink-900">฿{baht(r.revenue).replace(/\.00$/, "")}</span>
            <span className="w-12 text-right font-mono text-xs text-ink-500">{total ? `${Math.round((r.revenue / total) * 100)}%` : ""}</span>
          </div>
          <div className="h-2 rounded-r bg-navy-50">
            <div className="h-2 rounded-r bg-navy-500" style={{ width: `${(r.revenue / max) * 100}%` }} />
          </div>
        </li>
      ))}
    </ul>
  );
}
