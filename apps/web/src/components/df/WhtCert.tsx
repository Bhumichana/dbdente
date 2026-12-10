"use client";

import { FileText, Printer } from "lucide-react";
import { useParams } from "next/navigation";
import { useEffect, useState } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Alert, Skeleton } from "@/components/ui/feedback";
import { PrintToolbar } from "@/components/ui/print-toolbar";
import { api, ApiError } from "@/lib/api";
import { cn } from "@/lib/cn";
import { thaiDate } from "@/lib/format";
import { baht, bahtText } from "@/lib/money";
import { type DfPayout, type WhtForm, type WhtParty } from "@/lib/types";

/** 1-2345-67890-12-3 */
const taxIdText = (v?: string) => (v && v.length === 13 ? `${v[0]}-${v.slice(1, 5)}-${v.slice(5, 10)}-${v.slice(10, 12)}-${v[12]}` : (v ?? ""));

const INCOME_ROWS = [
  "1. เงินเดือน ค่าจ้าง เบี้ยเลี้ยง โบนัส ฯลฯ ตามมาตรา 40 (1)",
  "2. ค่าธรรมเนียม ค่านายหน้า ฯลฯ ตามมาตรา 40 (2)",
  "3. ค่าแห่งลิขสิทธิ์ ฯลฯ ตามมาตรา 40 (3)",
  "4. ดอกเบี้ย เงินปันผล ฯลฯ ตามมาตรา 40 (4)",
  "5. การจ่ายเงินได้ที่ต้องหักภาษี ณ ที่จ่าย ตามคำสั่งกรมสรรพากรที่ออกตามมาตรา 3 เตรส",
  "6. อื่น ๆ",
];
const FORMS: { key: WhtForm | string; label: string }[] = [
  { key: "pnd1a", label: "ภ.ง.ด.1ก" },
  { key: "pnd2", label: "ภ.ง.ด.2" },
  { key: "pnd3", label: "ภ.ง.ด.3" },
  { key: "pnd2a", label: "ภ.ง.ด.2ก" },
  { key: "pnd3a", label: "ภ.ง.ด.3ก" },
  { key: "pnd53", label: "ภ.ง.ด.53" },
];

function Box({ on }: { on?: boolean }) {
  return <span className={cn("inline-flex size-3.5 items-center justify-center border border-ink-500 align-middle text-[10px] leading-none", on && "font-bold")}>{on ? "✓" : ""}</span>;
}

function PartyBlock({ title, p }: { title: string; p: WhtParty }) {
  return (
    <section className="grid gap-1 border border-ink-400 p-3">
      <p className="flex flex-wrap justify-between gap-2 font-semibold">
        {title}
        <span className="font-normal">
          เลขประจำตัวผู้เสียภาษีอากร <span className="font-mono tracking-wider">{taxIdText(p.taxId) || "………………………"}</span>
        </span>
      </p>
      <p>ชื่อ {p.name}</p>
      <p>ที่อยู่ {p.address || "……………………………………………………"}</p>
    </section>
  );
}

/** หนังสือรับรองการหักภาษี ณ ที่จ่าย ตามมาตรา 50 ทวิ (ค่ามือหมอรายเดือน) — พิมพ์ฉบับที่ 1 / 2 ให้ทันตแพทย์ */
export function WhtCert() {
  const { id } = useParams<{ id: string }>();
  const [p, setP] = useState<DfPayout | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [copy, setCopy] = useState<1 | 2>(1);
  useEffect(() => {
    api<DfPayout>(`/api/df/payouts/${id}`).then(setP, (e: ApiError) => setError(e.message));
  }, [id]);

  if (error) return <Alert className="m-6">{error}</Alert>;
  if (!p) return <Skeleton className="m-6 h-[600px] max-w-3xl" />;
  if (p.status !== "paid" || !p.whtCert || !p.wht?.amount) return <Alert className="m-6">รอบนี้ยังไม่ได้บันทึกจ่าย หรือไม่มีภาษีหัก ณ ที่จ่าย</Alert>;

  const c = p.whtCert;
  const wht = p.wht;
  const print = (n: 1 | 2) => {
    setCopy(n);
    setTimeout(() => window.print(), 50);
  };

  return (
    <div className="mx-auto grid max-w-3xl gap-4 p-4 sm:p-6 print:max-w-none print:p-0">
      <PrintToolbar
        backHref={`/df/payouts/${p.id}`}
        backLabel="ใบสรุปค่ามือหมอ"
        icon={FileText}
        title="หนังสือรับรองการหักภาษี ณ ที่จ่าย (50 ทวิ)"
        sub={`เลขที่ ${c.no} · ${p.name}`}
        badges={<Badge tone="navy">แสดงฉบับที่ {copy}</Badge>}
      >
        <Button variant="secondary" onClick={() => print(2)}>
          พิมพ์ฉบับที่ 2
        </Button>
        <Button onClick={() => print(1)}>
          <Printer />
          พิมพ์ฉบับที่ 1
        </Button>
      </PrintToolbar>
      {(!c.payee.taxId || !c.payer.taxId) && (
        <Alert tone="warning" className="print:hidden">
          {!c.payer.taxId ? "คลินิกยังไม่มีเลขประจำตัวผู้เสียภาษี (ตั้งค่า → ข้อมูลคลินิก) " : ""}
          {!c.payee.taxId ? "ทันตแพทย์ยังไม่มีเลขประจำตัวผู้เสียภาษี " : ""}— ข้อมูลบนหนังสือรับรองเก็บไว้ตอนบันทึกจ่าย: ใส่ข้อมูลแล้วยกเลิกการบันทึกจ่ายและบันทึกใหม่ (ใช้เลขที่เดิม)
        </Alert>
      )}

      <article className="grid gap-3 rounded-xl border border-ink-200 bg-white p-6 text-sm text-ink-900 sm:p-8 print:rounded-none print:border-0 print:p-0">
        <header className="grid gap-1 text-center">
          <p className="text-right text-xs">
            ฉบับที่ {copy} ({copy === 1 ? "สำหรับผู้ถูกหักภาษี ณ ที่จ่าย ใช้แนบพร้อมกับแบบแสดงรายการภาษี" : "สำหรับผู้ถูกหักภาษี ณ ที่จ่าย เก็บไว้เป็นหลักฐาน"})
          </p>
          <h1 className="text-lg font-semibold">หนังสือรับรองการหักภาษี ณ ที่จ่าย</h1>
          <p>ตามมาตรา 50 ทวิ แห่งประมวลรัษฎากร</p>
          <p className="text-right">
            เล่มที่ <span className="font-mono">{c.no.split("-")[0]}</span> เลขที่ <span className="font-mono">{c.no}</span>
          </p>
        </header>

        <PartyBlock title="ผู้มีหน้าที่หักภาษี ณ ที่จ่าย" p={c.payer} />
        <PartyBlock title="ผู้ถูกหักภาษี ณ ที่จ่าย" p={c.payee} />

        <p className="flex flex-wrap gap-x-4 gap-y-1">
          <span>ในแบบ</span>
          {FORMS.map((f) => (
            <span key={f.key} className="flex items-center gap-1">
              <Box on={f.key === wht.form} /> {f.label}
            </span>
          ))}
        </p>

        <table className="w-full border-collapse border border-ink-400 text-xs">
          <thead>
            <tr className="text-center">
              <th className="border border-ink-400 p-1.5 font-medium">ประเภทเงินได้พึงประเมินที่จ่าย</th>
              <th className="w-28 border border-ink-400 p-1.5 font-medium">วัน เดือน ปีภาษี ที่จ่าย</th>
              <th className="w-28 border border-ink-400 p-1.5 font-medium">จำนวนเงินที่จ่าย</th>
              <th className="w-28 border border-ink-400 p-1.5 font-medium">ภาษีที่หักและนำส่งไว้</th>
            </tr>
          </thead>
          <tbody>
            {INCOME_ROWS.map((r, i) => {
              const ours = i === 4;
              return (
                <tr key={r}>
                  <td className="border border-ink-400 p-1.5">
                    {r}
                    {ours && (
                      <span className="block pl-3">
                        ค่าวิชาชีพอิสระ — ค่ามือทันตแพทย์ งวด{thaiDate(`${p.month}-01`, { month: "long", year: "numeric" })} (อัตรา {wht.rate / 100}%)
                      </span>
                    )}
                  </td>
                  <td className="border border-ink-400 p-1.5 text-center">{ours ? thaiDate(p.paidAt!, { dateStyle: "medium" }) : ""}</td>
                  <td className="border border-ink-400 p-1.5 text-right font-mono">{ours ? baht(p.total) : ""}</td>
                  <td className="border border-ink-400 p-1.5 text-right font-mono">{ours ? baht(wht.amount) : ""}</td>
                </tr>
              );
            })}
            <tr className="font-semibold">
              <td className="border border-ink-400 p-1.5 text-right" colSpan={2}>
                รวมเงินที่จ่ายและภาษีที่หักนำส่ง
              </td>
              <td className="border border-ink-400 p-1.5 text-right font-mono">{baht(p.total)}</td>
              <td className="border border-ink-400 p-1.5 text-right font-mono">{baht(wht.amount)}</td>
            </tr>
          </tbody>
        </table>
        <p>
          รวมเงินภาษีที่หักนำส่ง (ตัวอักษร) <b>{bahtText(wht.amount)}</b>
        </p>

        <p className="flex flex-wrap gap-x-4 gap-y-1">
          <span>ผู้จ่ายเงิน</span>
          <span className="flex items-center gap-1">
            <Box on /> หัก ณ ที่จ่าย
          </span>
          <span className="flex items-center gap-1">
            <Box /> ออกให้ตลอดไป
          </span>
          <span className="flex items-center gap-1">
            <Box /> ออกให้ครั้งเดียว
          </span>
          <span className="flex items-center gap-1">
            <Box /> อื่น ๆ
          </span>
        </p>

        <footer className="mt-4 grid gap-4 sm:grid-cols-2">
          <p className="text-xs leading-relaxed text-ink-600">
            คำเตือน: ผู้มีหน้าที่ออกหนังสือรับรองการหักภาษี ณ ที่จ่าย ฝ่าฝืนไม่ปฏิบัติตามมาตรา 50 ทวิ แห่งประมวลรัษฎากร ต้องรับโทษทางอาญาตามมาตรา 35 แห่งประมวลรัษฎากร
          </p>
          <div className="text-center">
            <p>ขอรับรองว่าข้อความและตัวเลขดังกล่าวข้างต้นถูกต้องตรงกับความจริงทุกประการ</p>
            <div className="mt-10 border-b border-dotted border-ink-400" />
            <p className="mt-1">ลงชื่อ ผู้จ่ายเงิน ({p.paidByName ?? c.payer.name})</p>
            <p className="text-xs text-ink-600">วันที่ออกหนังสือรับรอง {thaiDate(p.paidAt!, { dateStyle: "long" })}</p>
          </div>
        </footer>
      </article>
      <p className="text-xs text-ink-400 print:hidden">รูปแบบตามองค์ประกอบของแบบ 50 ทวิ — ให้นักบัญชีตรวจทานก่อนใช้จริง</p>
    </div>
  );
}
