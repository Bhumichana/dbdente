"use client";

import { ArrowLeft, Download, Printer } from "lucide-react";
import Link from "next/link";
import { useEffect, useState } from "react";
import { Button, buttonClass } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Alert, EmptyState, Skeleton } from "@/components/ui/feedback";
import { PageHero } from "@/components/ui/page-hero";
import { Input } from "@/components/ui/input";
import { Table, TBody, TD, TH, THead } from "@/components/ui/table";
import { BranchFilter, branchQuery, type BranchScope } from "@/components/reports/BranchFilter";
import { api, ApiError } from "@/lib/api";
import { thaiDate, todayTH } from "@/lib/format";
import { baht } from "@/lib/money";
import { CARD_BRAND, CARD_TYPE, type CardReport as Report } from "@/lib/types";

const csvCell = (v: string | number) => {
  const t = String(v);
  return /[",\n]/.test(t) ? `"${t.replace(/"/g, '""')}"` : t;
};
const money = (satang: number) => (satang / 100).toFixed(2);

/** รายงานบัตรรายเดือน: ยอดรูด − ค่าธรรมเนียม = ยอดที่ธนาคารโอนเข้า (ใช้เทียบ statement) */
export function CardReport() {
  const [month, setMonth] = useState(todayTH().slice(0, 7));
  const [branch, setBranch] = useState<BranchScope>("all");
  const [loaded, setLoaded] = useState<Report | null>(null);
  const [error, setError] = useState<string | null>(null);
  const data = loaded?.month === month && (loaded.branchId ?? "all") === branch ? loaded : null;
  useEffect(() => {
    api<Report>(`/api/reports/cards?month=${month}${branchQuery(branch)}`).then(
      (r) => (setLoaded(r), setError(null)),
      (e: ApiError) => setError(e.message),
    );
  }, [month, branch]);

  function exportCsv() {
    if (!data) return;
    const head = ["วันเวลา", "เลขที่ใบเสร็จ", "เครื่อง EDC", "เครือข่าย", "ประเภท", "เลขท้าย", "รหัสอนุมัติ", "ยอดรูด", "ค่าธรรมเนียม", "ยอดสุทธิ"];
    const rows = data.rows.map((r) => [
      thaiDate(r.paidAt, { dateStyle: "short", timeStyle: "short" }),
      r.receiptNo ?? "",
      r.terminalName,
      r.brand ? CARD_BRAND[r.brand] : "",
      r.type ? CARD_TYPE[r.type] : "",
      r.last4 ?? "",
      r.approval ?? "",
      money(r.amount),
      money(r.fee),
      money(r.amount - r.fee),
    ]);
    const t = data.totals;
    rows.push(["", "", "รวม", "", "", "", "", money(t.amount), money(t.fee), money(t.net)]);
    const blob = new Blob(["﻿" + [head, ...rows].map((r) => r.map(csvCell).join(",")).join("\r\n")], { type: "text/csv;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    Object.assign(document.createElement("a"), { href: url, download: `cards-${month}.csv` }).click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  return (
    <div>
      <PageHero
        title="รายงานบัตรเครดิต/เดบิต"
        actions={
          <>
            <Link href="/billing/close" className={buttonClass("secondary", "md", "rounded-xl")}>
              <ArrowLeft />
              ปิดยอด
            </Link>
            <Input type="month" aria-label="เดือน" value={month} max={todayTH().slice(0, 7)} onChange={(e) => e.target.value && setMonth(e.target.value)} className="h-10 w-44 rounded-xl" />
            <BranchFilter value={branch} onChange={setBranch} />
            <Button variant="secondary" className="rounded-xl" disabled={!data?.rows.length} onClick={exportCsv}>
              <Download />
              CSV
            </Button>
            <Button variant="secondary" className="rounded-xl" disabled={!data} onClick={() => window.print()}>
              <Printer />
              พิมพ์
            </Button>
          </>
        }
      >
        <p className="max-w-3xl text-ink-700">เดือน{thaiDate(`${month}-01`, { month: "long", year: "numeric" })} · ค่าธรรมเนียมคิดตามอัตราของเครื่อง ณ วันรับชำระ (ประมาณการ — ยอดจริงดูจาก statement ธนาคาร)</p>
      </PageHero>
    <div className="mx-auto grid max-w-6xl gap-4 p-4 sm:p-6 print:max-w-none print:p-0">
      {/* หัวรายงานสำหรับพิมพ์ (แถบหัวบนจอซ่อนตอนพิมพ์) */}
      <div className="hidden print:block">
      <div>
        <h1 className="text-xl font-semibold text-ink-900">รายงานบัตรเครดิต/เดบิต</h1>
        <p className="text-sm text-ink-500">เดือน{thaiDate(`${month}-01`, { month: "long", year: "numeric" })} · ค่าธรรมเนียมคิดตามอัตราของเครื่อง ณ วันรับชำระ (ประมาณการ — ยอดจริงดูจาก statement ธนาคาร)</p>
      </div>
      </div>

      {error && <Alert>{error}</Alert>}
      {!data && !error && <Skeleton className="h-48" />}
      {data && data.rows.length === 0 && <EmptyState title="ไม่มีรายการบัตรในเดือนนี้" />}
      {data && data.rows.length > 0 && (
        <>
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {data.terminals.map((t) => (
              <Card key={t.terminalId ?? ""} className="grid gap-1 p-4 text-sm">
                <span className="font-semibold text-ink-900">{t.name}</span>
                <span className="flex justify-between text-ink-600">
                  {t.count} รายการ · เครดิต ฿{baht(t.credit)} · เดบิต ฿{baht(t.debit)}
                </span>
                <span className="flex justify-between">
                  ยอดรูด <span className="font-mono">{baht(t.amount)}</span>
                </span>
                <span className="flex justify-between text-ink-600">
                  ค่าธรรมเนียม <span className="font-mono">−{baht(t.fee)}</span>
                </span>
                <span className="flex justify-between font-semibold">
                  ยอดโอนเข้า <span className="font-mono">{baht(t.net)}</span>
                </span>
              </Card>
            ))}
          </div>
          <Table className="min-w-[860px]">
            <THead>
              <tr>
                <TH>วันเวลา</TH>
                <TH>ใบเสร็จ</TH>
                <TH>เครื่อง</TH>
                <TH>บัตร</TH>
                <TH>อนุมัติ</TH>
                <TH className="text-right">ยอดรูด</TH>
                <TH className="text-right">ค่าธรรมเนียม</TH>
                <TH className="text-right">สุทธิ</TH>
              </tr>
            </THead>
            <TBody>
              {data.rows.map((r, i) => (
                <tr key={`${r.invoiceId}:${i}`}>
                  <TD className="whitespace-nowrap">{thaiDate(r.paidAt, { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" })}</TD>
                  <TD>
                    <Link href={`/billing/receipt/${r.invoiceId}`} className="font-mono hover:underline">
                      {r.receiptNo}
                    </Link>
                  </TD>
                  <TD>{r.terminalName}</TD>
                  <TD className="whitespace-nowrap">
                    {r.brand ? `${CARD_BRAND[r.brand]} ${r.type ? CARD_TYPE[r.type] : ""}` : "—"} {r.last4 && <span className="font-mono">••{r.last4}</span>}
                  </TD>
                  <TD className="font-mono">{r.approval ?? "—"}</TD>
                  <TD num>{baht(r.amount)}</TD>
                  <TD num>{baht(r.fee)}</TD>
                  <TD num>{baht(r.amount - r.fee)}</TD>
                </tr>
              ))}
            </TBody>
            <tfoot className="border-t-2 border-ink-200 bg-ink-50 font-semibold">
              <tr>
                <TD colSpan={5}>รวม {data.totals.count} รายการ</TD>
                <TD num>{baht(data.totals.amount)}</TD>
                <TD num>{baht(data.totals.fee)}</TD>
                <TD num>{baht(data.totals.net)}</TD>
              </tr>
            </tfoot>
          </Table>
        </>
      )}
    </div>
    </div>
  );
}
