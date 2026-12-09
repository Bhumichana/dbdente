"use client";

import { SURFACE } from "@/components/ui/card";
import { ArrowLeft, CalendarCheck, CalendarDays, CreditCard, FileText, Receipt, ReceiptText, TriangleAlert, Wallet } from "lucide-react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useCallback, useEffect, useState } from "react";
import { Badge } from "@/components/ui/badge";
import { buttonClass } from "@/components/ui/button";
import { EmptyState, Skeleton } from "@/components/ui/feedback";
import { PageHero } from "@/components/ui/page-hero";
import { StatCard } from "@/components/ui/stat-card";
import { api } from "@/lib/api";
import { cn } from "@/lib/cn";
import { thaiDate, todayTH } from "@/lib/format";
import { baht } from "@/lib/money";
import { useSocketEvent } from "@/lib/realtime";
import { INVOICE_STATUS, PAYMENT_METHOD, type InvoiceSummary } from "@/lib/types";
import { InvoiceEditor } from "./InvoiceEditor";

interface Worklist {
  pending: InvoiceSummary[];
  today: InvoiceSummary[];
}

/** หน้ารับชำระ: ซ้าย = บิลรอชำระ + ใบเสร็จวันนี้ · ขวา = บิลที่เลือก (?id=) */
export function BillingWorkspace() {
  const router = useRouter();
  const id = useSearchParams().get("id");
  const [list, setList] = useState<Worklist | null>(null);
  const load = useCallback(() => api<Worklist>("/api/billing/worklist").then(setList), []);
  useEffect(() => {
    load();
  }, [load]);
  const live = useSocketEvent("billing:changed", load, load);
  const select = (x: string | null) => router.replace(x ? `/billing?id=${x}` : "/billing", { scroll: false });

  const todayPaid = list?.today.filter((i) => i.status === "paid") ?? [];
  const todayTotal = todayPaid.reduce((s, i) => s + i.total, 0);

  return (
    <div>
      <PageHero
        title="รับชำระเงิน"
        actions={
          <>
            <Link href="/billing/cards" className={buttonClass("secondary", "md", "rounded-xl")}>
              <CreditCard />
              รายงานบัตร
            </Link>
            <Link href="/billing/sales-tax" className={buttonClass("secondary", "md", "rounded-xl")}>
              <FileText />
              ภาษีขาย
            </Link>
            <Link href="/billing/close" className={buttonClass("primary", "md", "rounded-xl bg-gradient-to-r from-navy-500 to-navy-700 shadow-md shadow-navy-600/25 hover:brightness-110")}>
              <CalendarCheck />
              ปิดยอดประจำวัน
            </Link>
          </>
        }
      >
        <span className="flex items-center gap-1.5 text-ink-700">
          <CalendarDays className="size-4 text-navy-700" />
          {thaiDate(todayTH(), { weekday: "long", day: "numeric", month: "long" })}
        </span>
        <span className={cn("flex items-center gap-1.5 rounded-full px-3 py-0.5 text-sm font-medium", live ? "bg-success-soft text-success" : "bg-ink-100 text-ink-500")}>
          <span className={cn("size-2 rounded-full", live ? "animate-pulse bg-success" : "bg-ink-400")} />
          {live ? "อัปเดตอัตโนมัติ" : "กำลังเชื่อมต่อ…"}
        </span>
      </PageHero>

    <div className="grid content-start gap-4 p-4 sm:p-6 lg:grid-cols-[320px_minmax(0,1fr)] lg:items-start">
      <aside className={cn("grid content-start gap-4", id && "hidden lg:grid")}>
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-1">
          <StatCard
            icon={Wallet}
            tone="green"
            label="รับแล้ววันนี้"
            value={list ? `฿${baht(todayTotal)}` : null}
            note={list && `${todayPaid.length} ใบเสร็จ`}
          />
          <StatCard
            icon={Receipt}
            tone="amber"
            label="บิลรอชำระ"
            value={list ? list.pending.length : null}
            unit="บิล"
            note={list && list.pending.length > 0 ? `รวม ฿${baht(list.pending.reduce((s, i) => s + i.total, 0))}` : "ไม่มีค้าง"}
          />
        </div>

        <section className="grid gap-2">
          <h2 className="flex items-center gap-2 px-1 font-bold text-navy-950">
            <Receipt className="size-5 text-warning" />
            รอชำระ
            <span className="ml-auto rounded-full bg-warning-soft px-2.5 text-sm font-semibold text-warning tabular-nums">{list?.pending.length ?? "–"}</span>
          </h2>
          {!list && <Skeleton className="h-20 w-full rounded-2xl" />}
          {list?.pending.length === 0 && <p className="rounded-2xl border border-dashed border-navy-200 bg-white/70 px-3 py-5 text-center text-sm text-ink-500">ไม่มีบิลรอชำระ</p>}
          {list?.pending.map((i) => (
            <button
              key={i.id}
              onClick={() => select(i.id)}
              aria-current={i.id === id || undefined}
              className={cn(
                SURFACE,
                "grid gap-1 p-3.5 text-left transition-all hover:border-navy-300",
                i.id === id && "border-navy-500 ring-2 ring-navy-200",
                (i.patient?.allergies.length ?? 0) > 0 && "border-l-4 border-l-danger",
              )}
            >
              <span className="flex items-center gap-2">
                {i.queueNo && <span className="rounded-md bg-navy-50 px-1.5 text-sm font-bold text-navy-700 tabular-nums">{i.queueNo}</span>}
                <b className="min-w-0 flex-1 truncate text-navy-950">{i.patient?.fullName}</b>
                <span className="font-semibold text-navy-950 tabular-nums">฿{baht(i.total)}</span>
              </span>
              <span className="flex items-center gap-2 text-sm text-ink-500">
                <span className="min-w-0 flex-1 truncate">{i.procedure ?? "—"}</span>
                {(i.patient?.allergies.length ?? 0) > 0 && <TriangleAlert className="size-3.5 text-danger" aria-label="แพ้ยา" />}
              </span>
            </button>
          ))}
        </section>

        <section className="grid gap-2">
          <h2 className="flex items-center gap-2 px-1 font-bold text-navy-950">
            <ReceiptText className="size-5 text-success" />
            ใบเสร็จวันนี้
            <span className="ml-auto rounded-full bg-success-soft px-2.5 text-sm font-semibold text-success tabular-nums">{list?.today.length ?? "–"}</span>
          </h2>
          <div className={cn(SURFACE, "divide-y divide-navy-50 overflow-hidden")}>
            {list?.today.length === 0 && <p className="px-3 py-5 text-center text-sm text-ink-500">ยังไม่มีใบเสร็จ</p>}
            {list?.today.map((i) => (
              <button
                key={i.id}
                onClick={() => select(i.id)}
                aria-current={i.id === id || undefined}
                className={cn("flex w-full items-center gap-2 px-3.5 py-2.5 text-left text-sm hover:bg-navy-50/70", i.id === id && "bg-navy-50")}
              >
                <span className={cn("shrink-0 font-mono text-xs whitespace-nowrap", i.status === "void" ? "text-ink-400 line-through" : "text-ink-600")}>{i.receiptNo}</span>
                <span className="min-w-16 flex-1 truncate">{i.patient?.fullName}</span>
                {i.status === "void" ? (
                  <Badge tone={INVOICE_STATUS.void.tone} className="px-1.5 py-0">
                    ยกเลิก
                  </Badge>
                ) : (
                  <span className="max-w-24 shrink truncate text-xs text-ink-400" title={i.methods.map((m) => PAYMENT_METHOD[m]).join(" + ")}>
                    {i.methods.map((m) => PAYMENT_METHOD[m].split(/[ /]/)[0]).join("+")}
                  </span>
                )}
                <span className={cn("font-semibold tabular-nums", i.status === "void" && "text-ink-400 line-through")}>{baht(i.total)}</span>
              </button>
            ))}
          </div>
        </section>
      </aside>

      <section className={cn("min-w-0", !id && "hidden lg:block")}>
        {id ? (
          <div className="grid gap-3">
            <button onClick={() => select(null)} className="flex items-center gap-1 text-sm text-navy-700 lg:hidden">
              <ArrowLeft className="size-4" />
              รายการบิล
            </button>
            <InvoiceEditor
              key={id}
              id={id}
              onPaid={(inv) => {
                load();
                router.push(`/billing/receipt/${inv.id}`);
              }}
              onReplaced={(newId) => {
                load();
                select(newId);
              }}
            />
          </div>
        ) : (
          <EmptyState className={cn(SURFACE, "border-solid py-16")} icon={list?.pending.length ? <Receipt /> : <ReceiptText />} title={list?.pending.length ? "เลือกบิลทางซ้ายเพื่อรับชำระ" : "ไม่มีบิลรอชำระ"}>
            บิลจะขึ้นที่นี่อัตโนมัติเมื่อทันตแพทย์กด “เสร็จการรักษา” ในหน้าคิว รายการดึงจากหัตถการที่ทำเสร็จในผังฟัน
          </EmptyState>
        )}
      </section>
    </div>
    </div>
  );
}
