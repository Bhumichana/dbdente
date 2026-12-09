"use client";

import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Alert } from "@/components/ui/feedback";
import { Input } from "@/components/ui/input";
import { api, ApiError } from "@/lib/api";
import { cn } from "@/lib/cn";
import { thaiDate } from "@/lib/format";
import { baht, bahtText } from "@/lib/money";
import { SIGNER_RELATION, type TreatmentPlan } from "@/lib/types";
import { SignaturePad } from "./SignaturePad";

type Relation = keyof typeof SIGNER_RELATION;

/** Kiosk: ผู้ป่วยอ่านแผนการรักษา/ค่าใช้จ่าย แล้วเซ็นรับ */
export function PlanSignForm({ plan, onSigned }: { plan: TreatmentPlan; onSigned: () => void }) {
  const [agree, setAgree] = useState(false);
  const [relation, setRelation] = useState<Relation>("self");
  const [signerName, setSignerName] = useState("");
  const [signature, setSignature] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const visits = [...new Set(plan.items.map((i) => i.visit))].sort((a, b) => a - b);
  const ready = agree && !!signature && (relation === "self" || signerName.trim().length > 1);

  async function submit() {
    setBusy(true);
    setError(null);
    try {
      await api(`/api/treatment-plans/${plan.id}/accept`, {
        method: "POST",
        body: JSON.stringify({ via: "kiosk", agree, signature, signerRelation: relation, signerName: relation === "self" ? undefined : signerName }),
      });
      onSigned();
    } catch (e) {
      setError((e as ApiError).message);
      setBusy(false);
    }
  }

  return (
    <main className="grid min-h-0 flex-1 md:grid-cols-[minmax(0,1fr)_minmax(360px,42%)]">
      <section className="max-h-[50dvh] overflow-y-auto border-b border-ink-200 px-6 py-6 md:max-h-none md:border-r md:border-b-0 sm:px-10">
        <h1 className="text-2xl font-semibold text-navy-900">แผนการรักษาและค่าใช้จ่าย</h1>
        <p className="mb-5 text-base text-ink-500">
          {plan.patient?.fullName} · ทันตแพทย์ {plan.dentistName} · เลขที่ {plan.quoteNo}
        </p>
        <div className="grid gap-4 text-[17px]">
          {visits.map((v) => {
            const list = plan.items.filter((i) => i.visit === v);
            return (
              <div key={v} className="grid gap-1">
                <h2 className="text-base font-semibold text-navy-800">ครั้งที่ {v}</h2>
                {list.map((i) => (
                  <div key={i.id} className="flex items-baseline gap-3 border-b border-ink-100 py-1.5">
                    <span className="min-w-0 flex-1">
                      {i.name}
                      {i.teeth.length > 0 && <span className="text-ink-500"> · ซี่ {i.teeth.join(", ")}</span>}
                      {i.qty > 1 && <span className="text-ink-500"> × {i.qty}</span>}
                    </span>
                    <span className="font-mono">{baht(i.qty * i.unitPrice - i.discount)}</span>
                  </div>
                ))}
              </div>
            );
          })}
          <div className="flex items-baseline justify-between border-t-2 border-navy-200 pt-3 text-xl font-semibold">
            รวมทั้งสิ้น <span className="font-mono">฿{baht(plan.total)}</span>
          </div>
          <p className="-mt-2 text-right text-base text-ink-600">({bahtText(plan.total)})</p>
          {plan.note && <p className="rounded-xl bg-navy-50 p-3 text-base">หมายเหตุ: {plan.note}</p>}
          <p className="text-base text-ink-600">
            ราคาเป็นค่าใช้จ่ายโดยประมาณ ยืนราคาถึง {thaiDate(plan.validUntil, { dateStyle: "long" })} อาจเปลี่ยนได้หากพบสภาพในช่องปากที่ต่างจากการตรวจ
            โดยทันตแพทย์จะแจ้งก่อนทุกครั้ง · ชำระตามรายการที่ทำในแต่ละครั้ง
          </p>
        </div>
      </section>

      <section className="grid content-start gap-5 overflow-y-auto bg-navy-50 px-6 py-6 sm:px-8">
        <label className="flex cursor-pointer items-start gap-3 rounded-xl bg-white p-3 text-[17px] leading-snug shadow-sm">
          <input type="checkbox" className="mt-0.5 size-7 shrink-0 accent-navy-700" checked={agree} onChange={(e) => setAgree(e.target.checked)} />
          <span>
            ข้าพเจ้าได้รับคำอธิบายแผนการรักษาและค่าใช้จ่ายข้างต้นแล้ว และตกลงรับการรักษาตามแผนนี้<span className="text-danger"> *</span>
          </span>
        </label>

        <div className="grid gap-2">
          <span className="text-base font-medium">ผู้ลงนาม</span>
          <div className="grid grid-cols-3 gap-2" role="radiogroup">
            {(Object.keys(SIGNER_RELATION) as Relation[]).map((r) => (
              <button
                key={r}
                type="button"
                role="radio"
                aria-checked={relation === r}
                onClick={() => setRelation(r)}
                className={cn("min-h-12 rounded-xl border px-2 text-[15px]", relation === r ? "border-navy-700 bg-navy-700 text-white" : "border-ink-200 bg-white text-ink-700")}
              >
                {SIGNER_RELATION[r]}
              </button>
            ))}
          </div>
          {relation === "self" ? (
            <p className="text-base text-ink-600">{plan.patient?.fullName}</p>
          ) : (
            <Input
              aria-label="ชื่อ-นามสกุลผู้ลงนามแทน"
              placeholder="ชื่อ-นามสกุลผู้ลงนามแทน"
              value={signerName}
              maxLength={100}
              onChange={(e) => setSignerName(e.target.value)}
              className="h-12 text-base"
            />
          )}
        </div>

        <SignaturePad onChange={setSignature} className="h-48" />

        {error && <Alert className="text-base">{error}</Alert>}
        <Button size="lg" className="h-14 text-lg" disabled={busy || !ready} onClick={submit}>
          ยืนยันและลงนาม
        </Button>
        {!ready && (
          <p className="text-center text-sm text-ink-500">{!agree ? "ติ๊กช่องที่มีเครื่องหมาย *" : !signature ? "เซ็นชื่อในกรอบด้านบน" : "กรอกชื่อผู้ลงนามแทน"}</p>
        )}
      </section>
    </main>
  );
}
