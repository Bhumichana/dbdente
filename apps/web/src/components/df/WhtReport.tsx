"use client";

import { ArrowLeft, Download, Printer } from "lucide-react";
import Link from "next/link";
import { useEffect, useState } from "react";
import { Badge } from "@/components/ui/badge";
import { Button, buttonClass } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Alert, EmptyState, Skeleton } from "@/components/ui/feedback";
import { PageHero } from "@/components/ui/page-hero";
import { Input } from "@/components/ui/input";
import { Table, TBody, TD, TH, THead } from "@/components/ui/table";
import { api, ApiError } from "@/lib/api";
import { thaiDate, todayTH } from "@/lib/format";
import { baht } from "@/lib/money";
import { WHT_FORM, type WhtForm, type WhtReport as Report } from "@/lib/types";

const csvCell = (v: string | number) => {
  const t = String(v);
  return /[",\n]/.test(t) ? `"${t.replace(/"/g, '""')}"` : t;
};
const money = (satang: number) => (satang / 100).toFixed(2);

/** สรุปภาษีหัก ณ ที่จ่ายค่ามือหมอ ตามเดือนที่จ่าย — ใช้กรอก ภ.ง.ด.3 / ภ.ง.ด.53 (ยื่นภายในวันที่ 7 ของเดือนถัดไป) */
export function WhtReport() {
  const [month, setMonth] = useState(todayTH().slice(0, 7));
  const [loaded, setLoaded] = useState<Report | null>(null);
  const [error, setError] = useState<string | null>(null);
  const data = loaded?.month === month ? loaded : null;
  useEffect(() => {
    api<Report>(`/api/df/wht?month=${month}`).then(
      (r) => (setLoaded(r), setError(null)),
      (e: ApiError) => setError(e.message),
    );
  }, [month]);

  function exportCsv() {
    if (!data) return;
    const head = ["แบบ", "เลขที่ 50 ทวิ", "วันที่จ่าย", "ชื่อผู้มีเงินได้", "เลขประจำตัวผู้เสียภาษี", "ที่อยู่", "ประเภทเงินได้", "อัตรา %", "จำนวนเงินที่จ่าย", "ภาษีที่หัก"];
    const rows = data.rows.map((r) => [
      WHT_FORM[r.form],
      r.certNo,
      r.paidAt,
      r.payee.name,
      r.payee.taxId ?? "",
      r.payee.address ?? "",
      "ค่าวิชาชีพอิสระ 40(6)",
      (r.rate / 100).toFixed(2),
      money(r.income),
      money(r.tax),
    ]);
    const blob = new Blob(["﻿" + [head, ...rows].map((r) => r.map(csvCell).join(",")).join("\r\n")], { type: "text/csv;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    Object.assign(document.createElement("a"), { href: url, download: `wht-${month}.csv` }).click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  return (
    <div>
      <PageHero
        title="ภาษีหัก ณ ที่จ่าย — ค่ามือหมอ"
        actions={
          <>
            <Link href="/df" className={buttonClass("secondary", "md", "rounded-xl")}>
              <ArrowLeft />
              ค่ามือหมอ
            </Link>
            <Input type="month" aria-label="เดือนที่จ่าย" value={month} max={todayTH().slice(0, 7)} onChange={(e) => e.target.value && setMonth(e.target.value)} className="h-10 w-44 rounded-xl" />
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
          จ่ายในเดือน{thaiDate(`${month}-01`, { month: "long", year: "numeric" })} · ยื่นแบบภายในวันที่ 7 ของเดือนถัดไป (ยื่นออนไลน์ได้ถึงวันที่ 15)
          {data?.payer.taxId && (
            <>
              {" "}
              · ผู้หัก {data.payer.name} <span className="font-mono">{data.payer.taxId}</span>
            </>
          )}
        </p>
      </PageHero>
    <div className="mx-auto grid max-w-6xl gap-4 p-4 sm:p-6 print:max-w-none print:p-0">
      {/* หัวรายงานสำหรับพิมพ์ (แถบหัวบนจอซ่อนตอนพิมพ์) */}
      <div className="hidden print:block">
      <div>
        <h1 className="text-xl font-semibold text-ink-900">ภาษีหัก ณ ที่จ่าย — ค่ามือหมอ</h1>
        <p className="text-sm text-ink-500">
          จ่ายในเดือน{thaiDate(`${month}-01`, { month: "long", year: "numeric" })} · ยื่นแบบภายในวันที่ 7 ของเดือนถัดไป (ยื่นออนไลน์ได้ถึงวันที่ 15)
          {data?.payer.taxId && (
            <>
              {" "}
              · ผู้หัก {data.payer.name} <span className="font-mono">{data.payer.taxId}</span>
            </>
          )}
        </p>
      </div>
      </div>

      {error && <Alert>{error}</Alert>}
      {!data && !error && <Skeleton className="h-48" />}
      {data && data.rows.length === 0 && <EmptyState title="ไม่มีการหักภาษี ณ ที่จ่ายในเดือนนี้">นับตามวันที่บันทึกจ่ายค่ามือหมอ</EmptyState>}
      {data && data.rows.length > 0 && (
        <>
          <div className="grid gap-3 sm:grid-cols-2">
            {(Object.keys(data.totals) as WhtForm[])
              .filter((f) => data.totals[f].count > 0)
              .map((f) => (
                <Card key={f} className="grid gap-1 p-4 text-sm">
                  <span className="font-semibold text-ink-900">{WHT_FORM[f]}</span>
                  <span className="flex justify-between">
                    จำนวนราย <span className="font-mono">{data.totals[f].count}</span>
                  </span>
                  <span className="flex justify-between">
                    เงินได้ที่จ่าย <span className="font-mono">{baht(data.totals[f].income)}</span>
                  </span>
                  <span className="flex justify-between font-semibold">
                    ภาษีที่หักนำส่ง <span className="font-mono">{baht(data.totals[f].tax)}</span>
                  </span>
                </Card>
              ))}
          </div>
          <Table className="min-w-[860px]">
            <THead>
              <tr>
                <TH>เลขที่ 50 ทวิ</TH>
                <TH>วันที่จ่าย</TH>
                <TH>ผู้มีเงินได้</TH>
                <TH>เลขผู้เสียภาษี</TH>
                <TH>งวด</TH>
                <TH className="text-right">อัตรา</TH>
                <TH className="text-right">เงินได้</TH>
                <TH className="text-right">ภาษี</TH>
              </tr>
            </THead>
            <TBody>
              {data.rows.map((r) => (
                <tr key={r.payoutId}>
                  <TD>
                    <Link href={`/df/payouts/${r.payoutId}/wht`} className="font-mono hover:underline">
                      {r.certNo}
                    </Link>
                    <Badge className="ml-2">{WHT_FORM[r.form]}</Badge>
                  </TD>
                  <TD className="whitespace-nowrap">{thaiDate(r.paidAt)}</TD>
                  <TD>
                    {r.payee.name}
                    {r.payee.address && <span className="block text-xs text-ink-500">{r.payee.address}</span>}
                  </TD>
                  <TD className="font-mono text-xs">{r.payee.taxId ?? <span className="font-sans text-warning">ยังไม่มี</span>}</TD>
                  <TD className="whitespace-nowrap">{thaiDate(`${r.month}-01`, { month: "short", year: "numeric" })}</TD>
                  <TD num>{r.rate / 100}%</TD>
                  <TD num>{baht(r.income)}</TD>
                  <TD num>{baht(r.tax)}</TD>
                </tr>
              ))}
            </TBody>
          </Table>
        </>
      )}
      <p className="text-xs text-ink-400 print:hidden">ใช้ประกอบการยื่นแบบ — ให้นักบัญชีตรวจทานก่อนยื่น</p>
    </div>
    </div>
  );
}
