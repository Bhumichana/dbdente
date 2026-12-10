"use client";

import { ArrowLeft, Download, Printer } from "lucide-react";
import Link from "next/link";
import { useEffect, useState } from "react";
import { Badge } from "@/components/ui/badge";
import { Button, buttonClass } from "@/components/ui/button";
import { Alert, EmptyState, Skeleton } from "@/components/ui/feedback";
import { PageHero } from "@/components/ui/page-hero";
import { Input } from "@/components/ui/input";
import { Table, TBody, TD, TH, THead } from "@/components/ui/table";
import { BranchFilter, branchQuery, type BranchScope } from "@/components/reports/BranchFilter";
import { api, ApiError } from "@/lib/api";
import { cn } from "@/lib/cn";
import { thaiDate, todayTH } from "@/lib/format";
import { baht } from "@/lib/money";
import { branchLabel, type SalesTaxReport as Report } from "@/lib/types";

const csvCell = (v: string | number) => {
  const t = String(v);
  return /[",\n]/.test(t) ? `"${t.replace(/"/g, '""')}"` : t;
};
const money = (satang: number) => (satang / 100).toFixed(2);

/** รายงานภาษีขายรายเดือน (คลินิกจด VAT) — ดู / พิมพ์ / ส่งออก CSV ให้นักบัญชี */
export function SalesTaxReport() {
  const [month, setMonth] = useState(todayTH().slice(0, 7));
  const [branch, setBranch] = useState<BranchScope>("all");
  const [loaded, setLoaded] = useState<Report | null>(null);
  const [error, setError] = useState<string | null>(null);
  // ข้อมูลของเดือนที่เลือกอยู่เท่านั้น (เปลี่ยนเดือน → แสดงกำลังโหลดจนกว่าข้อมูลใหม่มา)
  const data = loaded?.month === month && (loaded.branchId ?? "all") === branch ? loaded : null;
  useEffect(() => {
    api<Report>(`/api/reports/sales-tax?month=${month}${branchQuery(branch)}`).then(
      (r) => (setLoaded(r), setError(null)),
      (e: ApiError) => setError(e.message),
    );
  }, [month, branch]);

  function exportCsv() {
    if (!data) return;
    const head = ["วันที่", "เลขที่ใบกำกับภาษี", "เลขที่ใบเสร็จ", "ชื่อผู้ซื้อ", "เลขประจำตัวผู้เสียภาษีผู้ซื้อ", "สาขา", "มูลค่าก่อน VAT", "VAT", "ยกเว้น VAT", "รวม", "สถานะ"];
    const rows = data.rows.map((r) => [
      r.date,
      r.taxInvoiceNo,
      r.receiptNo ?? "",
      r.buyerName,
      r.buyerTaxId ?? "",
      r.buyerTaxId ? branchLabel(r.buyerBranchNo) : "",
      money(r.base),
      money(r.vat),
      money(r.exempt),
      money(r.total),
      r.status === "void" ? "ยกเลิก" : "",
    ]);
    const t = data.totals;
    rows.push(["", "", "", "รวม", "", "", money(t.base), money(t.vat), money(t.exempt), money(t.total), ""]);
    // BOM ให้ Excel อ่านภาษาไทยถูก
    const blob = new Blob(["﻿" + [head, ...rows].map((r) => r.map(csvCell).join(",")).join("\r\n")], { type: "text/csv;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    Object.assign(document.createElement("a"), { href: url, download: `sales-tax-${month}.csv` }).click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  return (
    <div>
      <PageHero
        title="รายงานภาษีขาย"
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
        <p className="max-w-3xl text-ink-700">
          เดือน{thaiDate(`${month}-01`, { month: "long", year: "numeric" })}
          {data && (
            <>
              {" "}
              · {data.seller.name}
              {data.seller.taxId && (
                <>
                  {" "}
                  · เลขประจำตัวผู้เสียภาษี <span className="font-mono">{data.seller.taxId}</span> · {branchLabel(data.seller.branchNo)}
                </>
              )}
            </>
          )}
        </p>
      </PageHero>
    <div className="mx-auto grid max-w-6xl gap-4 p-4 sm:p-6 print:max-w-none print:p-0">
      {/* หัวรายงานสำหรับพิมพ์ (แถบหัวบนจอซ่อนตอนพิมพ์) */}
      <div className="hidden print:block">
      <div>
        <h1 className="text-xl font-semibold text-ink-900">รายงานภาษีขาย</h1>
        <p className="text-sm text-ink-500">
          เดือน{thaiDate(`${month}-01`, { month: "long", year: "numeric" })}
          {data && (
            <>
              {" "}
              · {data.seller.name}
              {data.seller.taxId && (
                <>
                  {" "}
                  · เลขประจำตัวผู้เสียภาษี <span className="font-mono">{data.seller.taxId}</span> · {branchLabel(data.seller.branchNo)}
                </>
              )}
            </>
          )}
        </p>
      </div>
      </div>

      {error && <Alert>{error}</Alert>}
      {!data && !error && <Skeleton className="h-48" />}
      {data && !data.vatRegistered && (
        <Alert tone="info">คลินิกยังไม่ได้ตั้งค่าว่าจดทะเบียน VAT (หน้าตั้งค่า → ข้อมูลคลินิก) — ใบเสร็จที่ออกจึงไม่ใช่ใบกำกับภาษี</Alert>
      )}
      {data && data.rows.length === 0 && <EmptyState title="ไม่มีใบกำกับภาษีในเดือนนี้" />}
      {data && data.rows.length > 0 && (
        <Table className="min-w-[860px]">
          <THead>
            <tr>
              <TH>วันที่</TH>
              <TH>เลขที่ใบกำกับภาษี</TH>
              <TH>ผู้ซื้อ</TH>
              <TH>เลขผู้เสียภาษี / สาขา</TH>
              <TH className="text-right">ก่อน VAT</TH>
              <TH className="text-right">VAT</TH>
              <TH className="text-right">ยกเว้น VAT</TH>
              <TH className="text-right">รวม</TH>
            </tr>
          </THead>
          <TBody>
            {data.rows.map((r) => (
              <tr key={r.id} className={cn(r.status === "void" && "text-ink-400")}>
                <TD className="whitespace-nowrap">{thaiDate(r.date)}</TD>
                <TD>
                  <Link href={`/billing/receipt/${r.id}`} className={cn("font-mono hover:underline", r.status === "void" && "line-through")}>
                    {r.taxInvoiceNo}
                  </Link>
                  {r.status === "void" && <Badge className="ml-2">ยกเลิก</Badge>}
                </TD>
                <TD className="max-w-64 truncate">{r.buyerName}</TD>
                <TD className="font-mono text-xs">{r.buyerTaxId ? `${r.buyerTaxId} · ${branchLabel(r.buyerBranchNo)}` : "—"}</TD>
                <TD num>{baht(r.base)}</TD>
                <TD num>{baht(r.vat)}</TD>
                <TD num>{baht(r.exempt)}</TD>
                <TD num>{baht(r.total)}</TD>
              </tr>
            ))}
          </TBody>
          <tfoot className="border-t-2 border-ink-200 bg-ink-50 font-semibold">
            <tr>
              <TD colSpan={4}>
                รวม {data.totals.count} ใบ{data.totals.voided > 0 && <span className="font-normal text-ink-500"> (ยกเลิก {data.totals.voided} ใบ ไม่นับยอด)</span>}
              </TD>
              <TD num>{baht(data.totals.base)}</TD>
              <TD num>{baht(data.totals.vat)}</TD>
              <TD num>{baht(data.totals.exempt)}</TD>
              <TD num>{baht(data.totals.total)}</TD>
            </tr>
          </tfoot>
        </Table>
      )}
      <p className="text-xs text-ink-400 print:hidden">ใช้ประกอบการยื่น ภ.พ.30 — ให้นักบัญชีตรวจทานก่อนยื่น</p>
    </div>
    </div>
  );
}
