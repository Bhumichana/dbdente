"use client";

import { BadgeCheck, FileText, Printer, ShieldAlert } from "lucide-react";
import { useParams } from "next/navigation";
import { useEffect, useState } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Alert, Skeleton } from "@/components/ui/feedback";
import { PrintToolbar } from "@/components/ui/print-toolbar";
import { api, ApiError } from "@/lib/api";
import { thaiDate } from "@/lib/format";
import { baht, bahtText } from "@/lib/money";
import { SIGNER_RELATION, TREATMENT_STATUS, type TreatmentPlan, type TreatmentPlanItem } from "@/lib/types";

const lineTotal = (i: TreatmentPlanItem) => i.qty * i.unitPrice - i.discount;

/** ใบเสนอราคา / แผนการรักษา — พิมพ์จากเบราว์เซอร์ (บันทึกเป็น PDF ได้) */
export function QuoteView() {
  const { id, pid } = useParams<{ id: string; pid: string }>();
  const [plan, setPlan] = useState<TreatmentPlan | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    api<TreatmentPlan>(`/api/treatment-plans/${pid}`).then(setPlan, (e: ApiError) => setError(e.message));
  }, [pid]);

  if (error) return <Alert className="m-6">{error}</Alert>;
  if (!plan) return <Skeleton className="m-6 h-[600px] max-w-3xl" />;

  const visits = [...new Set(plan.items.map((i) => i.visit))].sort((a, b) => a - b);
  const discount = plan.items.reduce((s, i) => s + i.discount, 0);
  const signed = plan.status === "accepted" || plan.status === "completed" || !!plan.acceptedAt;

  return (
    <div className="mx-auto grid max-w-3xl gap-4 p-4 sm:p-6 print:max-w-none print:p-0">
      <PrintToolbar
        backHref={`/patients/${id}?tab=plan`}
        backLabel="แฟ้มผู้ป่วย"
        icon={FileText}
        title="ใบเสนอราคา / แผนการรักษา"
        sub={[plan.quoteNo, plan.patient?.fullName].filter(Boolean).join(" · ")}
        badges={
          <>
            <Badge tone={TREATMENT_STATUS[plan.status].tone}>{TREATMENT_STATUS[plan.status].label}</Badge>
            {plan.hash &&
          (plan.verified ? (
            <Badge tone="success">
              <BadgeCheck className="size-3.5" />
              รายการ/ราคาตรงกับตอนเซ็น
            </Badge>
          ) : (
            <Badge tone="danger-solid">
              <ShieldAlert className="size-3.5" />
              เนื้อหาไม่ตรงกับ hash
            </Badge>
          ))}
          </>
        }
      >
        <Button onClick={() => window.print()}>
          <Printer />
          พิมพ์ / บันทึก PDF
        </Button>
      </PrintToolbar>

      <article className="relative overflow-hidden rounded-xl border border-ink-200 bg-white p-6 text-sm text-ink-900 sm:p-8 print:rounded-none print:border-0">
        {plan.status === "cancelled" && (
          <div aria-hidden className="pointer-events-none absolute inset-0 flex items-center justify-center">
            <span className="-rotate-[20deg] rounded-xl border-8 border-danger/30 px-8 text-7xl font-bold text-danger/30">ยกเลิก</span>
          </div>
        )}

        <header className="flex flex-wrap items-start justify-between gap-4 border-b border-ink-200 pb-4">
          <div>
            <h1 className="text-base font-semibold">{plan.clinic?.name}</h1>
            {plan.clinic?.address && <p className="max-w-sm text-ink-600">{plan.clinic.address}</p>}
            <p className="text-ink-600">
              {plan.clinic?.phone && <>โทร {plan.clinic.phone}</>}
              {plan.clinic?.taxId && (
                <>
                  {" "}
                  · เลขประจำตัวผู้เสียภาษี <span className="font-mono">{plan.clinic.taxId}</span>
                </>
              )}
            </p>
          </div>
          <div className="ml-auto text-right">
            <h2 className="text-xl font-semibold text-navy-900">ใบเสนอราคา / แผนการรักษา</h2>
            <p>
              เลขที่ <span className="font-mono">{plan.quoteNo}</span>
            </p>
            <p className="text-ink-600">วันที่ {thaiDate(plan.createdAt, { dateStyle: "long" })}</p>
            <p className="text-ink-600">ยืนราคาถึง {thaiDate(plan.validUntil, { dateStyle: "long" })}</p>
          </div>
        </header>

        <section className="grid gap-0.5 border-b border-ink-200 py-3">
          <p>
            ผู้รับการรักษา <b>{plan.patient?.fullName}</b> <span className="font-mono text-ink-600">({plan.patient?.hn})</span>
          </p>
          <p className="text-ink-600">
            {plan.title} · ทันตแพทย์ {plan.dentistName}
            {plan.replacesQuoteNo && <> · ฉบับแก้ไขของ {plan.replacesQuoteNo}</>}
          </p>
        </section>

        <table className="my-3 w-full">
          <thead className="border-b border-ink-200 text-left text-xs text-ink-500">
            <tr>
              <th className="py-2 font-medium">รายการ</th>
              <th className="py-2 text-right font-medium">จำนวน</th>
              <th className="py-2 text-right font-medium">ราคา/หน่วย</th>
              <th className="py-2 text-right font-medium">ส่วนลด</th>
              <th className="py-2 text-right font-medium">จำนวนเงิน</th>
            </tr>
          </thead>
          {visits.map((v) => {
            const list = plan.items.filter((i) => i.visit === v);
            return (
              <tbody key={v} className="break-inside-avoid">
                <tr>
                  <td colSpan={4} className="pt-3 pb-1 text-xs font-semibold text-navy-800">
                    ครั้งที่ {v}
                  </td>
                  <td className="pt-3 pb-1 text-right font-mono text-xs text-navy-800">{baht(list.reduce((s, i) => s + lineTotal(i), 0))}</td>
                </tr>
                {list.map((i) => (
                  <tr key={i.id} className="border-t border-ink-100">
                    <td className="py-1.5 pr-2">
                      {i.name}
                      {i.teeth.length > 0 && (
                        <span className="text-ink-500">
                          {" "}
                          · ซี่ <span className="font-mono">{i.teeth.join(", ")}</span>
                        </span>
                      )}
                    </td>
                    <td className="py-1.5 text-right font-mono">{i.qty}</td>
                    <td className="py-1.5 text-right font-mono">{baht(i.unitPrice)}</td>
                    <td className="py-1.5 text-right font-mono">{i.discount ? baht(i.discount) : "—"}</td>
                    <td className="py-1.5 text-right font-mono">{baht(lineTotal(i))}</td>
                  </tr>
                ))}
              </tbody>
            );
          })}
        </table>

        <div className="grid gap-1 border-t border-ink-200 pt-3">
          {discount > 0 && (
            <p className="flex justify-between text-ink-600">
              ส่วนลดรวม <span className="font-mono">{baht(discount)}</span>
            </p>
          )}
          <p className="flex items-baseline justify-between text-base font-semibold">
            รวมทั้งสิ้น ({visits.length} ครั้ง) <span className="font-mono text-lg">{baht(plan.total)}</span>
          </p>
          <p className="text-right text-ink-600">({bahtText(plan.total)})</p>
        </div>

        <section className="mt-4 grid gap-1 text-xs leading-relaxed text-ink-600">
          {plan.note && <p className="text-sm text-ink-800">หมายเหตุ: {plan.note}</p>}
          <p>• ราคาเป็นค่าใช้จ่ายโดยประมาณตามแผน ณ วันที่ออกเอกสาร อาจเปลี่ยนแปลงได้หากพบสภาพในช่องปากที่ต่างจากการตรวจ โดยทันตแพทย์จะแจ้งก่อนทุกครั้ง</p>
          <p>• ชำระค่ารักษาตามรายการที่ทำในแต่ละครั้ง · ใบเสนอราคานี้ไม่ใช่ใบเสร็จรับเงิน</p>
        </section>

        <footer className="mt-8 grid grid-cols-2 gap-8">
          <div className="text-center">
            {plan.signature ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={plan.signature} alt="ลายเซ็นผู้รับการรักษา" className="mx-auto h-16 object-contain" />
            ) : (
              <div className="h-16" />
            )}
            <div className="border-b border-dotted border-ink-400" />
            <p className="mt-1">
              {signed && plan.signerName ? plan.signerName : "ผู้รับการรักษา / ผู้แทน"}
              {signed && plan.signerRelation && plan.signerRelation !== "self" && ` (${SIGNER_RELATION[plan.signerRelation]})`}
            </p>
            <p className="text-xs text-ink-500">
              {plan.acceptedAt
                ? `ตกลงรับแผน ${thaiDate(plan.acceptedAt, { dateStyle: "medium", timeStyle: "short" })}${plan.acceptedVia === "paper" ? " · เซ็นบนกระดาษ" : ""}`
                : "ข้าพเจ้ารับทราบแผนการรักษาและค่าใช้จ่ายข้างต้น"}
            </p>
          </div>
          <div className="text-center">
            <div className="h-16" />
            <div className="border-b border-dotted border-ink-400" />
            <p className="mt-1">ทันตแพทย์ · {plan.dentistName}</p>
          </div>
        </footer>
        {plan.hash && <p className="mt-6 text-center font-mono text-[10px] text-ink-400">SHA-256 {plan.hash}</p>}
      </article>
    </div>
  );
}
