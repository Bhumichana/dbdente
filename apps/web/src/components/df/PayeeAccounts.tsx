"use client";

import { Copy, Landmark, Pencil, QrCode } from "lucide-react";
import { useEffect, useState } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Dialog, DialogContent } from "@/components/ui/dialog";
import { Alert, Skeleton } from "@/components/ui/feedback";
import { Field, Input } from "@/components/ui/input";
import { toast } from "@/components/ui/toast";
import { api, ApiError } from "@/lib/api";
import { thaiDate } from "@/lib/format";
import { formatAccountNo, formatPromptPay, type PayeeAccount, type PayeeDetails } from "@/lib/types";

const digits = (v: string) => v.replace(/\D/g, "");
const ppValid = (v: string) => /^0[689]\d{8}$/.test(v) || /^\d{13}$/.test(v) || /^\d{15}$/.test(v);

export async function copyText(text: string, label: string) {
  try {
    await navigator.clipboard.writeText(text);
    toast(`คัดลอก${label}แล้ว`);
  } catch {
    toast("คัดลอกไม่ได้ — เลือกข้อความแล้วคัดลอกเอง", "error");
  }
}

/** แสดงบัญชีแบบย่อ (มีปุ่มคัดลอกเลข) */
export function AccountLines({ a, copy }: { a: PayeeDetails & { taxId?: string }; copy?: boolean }) {
  return (
    <div className="grid gap-1 text-sm">
      {a.accountNo && (
        <p className="flex flex-wrap items-center gap-x-2">
          <Landmark className="size-4 text-ink-400" />
          <span>{a.bank}</span>
          <span className="font-mono">{formatAccountNo(a.accountNo)}</span>
          <span className="text-ink-600">{a.accountName}</span>
          {copy && (
            <Button size="sm" variant="ghost" type="button" aria-label="คัดลอกเลขบัญชี" onClick={() => copyText(a.accountNo!, "เลขบัญชี")}>
              <Copy />
            </Button>
          )}
        </p>
      )}
      {a.taxId && (
        <p className="text-xs text-ink-500">
          เลขผู้เสียภาษี <span className="font-mono">{a.taxId}</span>
        </p>
      )}
      {a.promptpay && (
        <p className="flex flex-wrap items-center gap-x-2">
          <QrCode className="size-4 text-ink-400" />
          พร้อมเพย์ <span className="font-mono">{formatPromptPay(a.promptpay)}</span>
          {copy && (
            <Button size="sm" variant="ghost" type="button" aria-label="คัดลอกพร้อมเพย์" onClick={() => copyText(a.promptpay!, "พร้อมเพย์")}>
              <Copy />
            </Button>
          )}
        </p>
      )}
    </div>
  );
}

/** ฟอร์มแก้บัญชี (เจ้าของ: ของใครก็ได้ · ทันตแพทย์: ของตัวเอง) */
function AccountDialog({ account, onSaved }: { account: PayeeAccount; onSaved: (a: PayeeAccount) => void }) {
  const [f, setF] = useState({
    bank: account.bank ?? "",
    accountNo: account.accountNo ?? "",
    accountName: account.accountName ?? account.name,
    promptpay: account.promptpay ?? "",
    taxId: account.taxId ?? "",
    address: account.address ?? "",
  });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const acctBad = f.accountNo !== "" && (!/^\d{10,15}$/.test(f.accountNo) || !f.bank.trim() || f.accountName.trim().length < 2);
  const ppBad = f.promptpay !== "" && !ppValid(f.promptpay);
  const taxBad = f.taxId !== "" && !/^\d{13}$/.test(f.taxId);
  return (
    <DialogContent title={`บัญชีรับค่ามือหมอ · ${account.name}`} description="ใช้ตอนเจ้าของคลินิกโอนค่ามือหมอ · ใส่บัญชีธนาคาร พร้อมเพย์ หรือทั้งสองอย่าง (เว้นว่างทั้งหมด = ลบ)">
      <form
        className="grid gap-4 p-5"
        noValidate
        onSubmit={async (e) => {
          e.preventDefault();
          setBusy(true);
          setError(null);
          try {
            const a = await api<PayeeAccount>(`/api/df/accounts/${account.dentistId}`, {
              method: "PUT",
              body: JSON.stringify(f.accountNo ? f : { promptpay: f.promptpay, taxId: f.taxId, address: f.address }),
            });
            toast("บันทึกบัญชีแล้ว");
            onSaved(a);
          } catch (err) {
            setError((err as ApiError).message);
            setBusy(false);
          }
        }}
      >
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="ธนาคาร">{(p) => <Input {...p} value={f.bank} maxLength={60} placeholder="เช่น กสิกรไทย" onChange={(e) => setF({ ...f, bank: e.target.value })} />}</Field>
          <Field label="เลขบัญชี" hint="ตัวเลข 10–15 หลัก">
            {(p) => (
              <Input
                {...p}
                inputMode="numeric"
                maxLength={15}
                className="font-mono"
                value={f.accountNo}
                aria-invalid={(f.accountNo !== "" && !/^\d{10,15}$/.test(f.accountNo)) || undefined}
                onChange={(e) => setF({ ...f, accountNo: digits(e.target.value) })}
              />
            )}
          </Field>
        </div>
        <Field label="ชื่อบัญชี">{(p) => <Input {...p} value={f.accountName} maxLength={120} onChange={(e) => setF({ ...f, accountName: e.target.value })} />}</Field>
        <Field label="พร้อมเพย์" hint="เบอร์มือถือ 10 หลัก หรือเลขบัตรประชาชน 13 หลัก · ใช้สร้าง QR ใส่ยอดให้เจ้าของสแกนโอน">
          {(p) => (
            <Input {...p} inputMode="numeric" maxLength={15} className="font-mono" value={f.promptpay} aria-invalid={ppBad || undefined} onChange={(e) => setF({ ...f, promptpay: digits(e.target.value) })} />
          )}
        </Field>
        <fieldset className="grid gap-4 rounded-lg border border-ink-200 p-3">
          <legend className="px-1 text-sm font-medium text-ink-700">สำหรับหนังสือรับรองการหักภาษี ณ ที่จ่าย (50 ทวิ)</legend>
          <Field label="เลขประจำตัวผู้เสียภาษี" hint="เลขบัตรประชาชน 13 หลัก (หรือเลขนิติบุคคลถ้ารับในนามบริษัท)">
            {(p) => <Input {...p} inputMode="numeric" maxLength={13} className="font-mono" value={f.taxId} aria-invalid={taxBad || undefined} onChange={(e) => setF({ ...f, taxId: digits(e.target.value) })} />}
          </Field>
          <Field label="ที่อยู่">{(p) => <Input {...p} value={f.address} maxLength={300} onChange={(e) => setF({ ...f, address: e.target.value })} />}</Field>
        </fieldset>
        {taxBad && <p className="text-sm text-danger">เลขประจำตัวผู้เสียภาษีต้องเป็นตัวเลข 13 หลัก</p>}
        {acctBad && <p className="text-sm text-danger">ใส่ธนาคาร เลขบัญชี 10–15 หลัก และชื่อบัญชีให้ครบ</p>}
        {ppBad && <p className="text-sm text-danger">พร้อมเพย์ต้องเป็นเบอร์มือถือ 10 หลัก เลขบัตรประชาชน 13 หลัก หรือ e-Wallet 15 หลัก</p>}
        {error && <Alert>{error}</Alert>}
        <div className="flex justify-end">
          <Button type="submit" disabled={busy || acctBad || ppBad || taxBad}>
            {busy ? "กำลังบันทึก…" : "บันทึก"}
          </Button>
        </div>
      </form>
    </DialogContent>
  );
}

/** เจ้าของ: บัญชีของทันตแพทย์ทุกคน */
export function AccountsDialog() {
  const [list, setList] = useState<PayeeAccount[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [edit, setEdit] = useState<PayeeAccount | null>(null);
  useEffect(() => {
    api<PayeeAccount[]>("/api/df/accounts").then(setList, (e: ApiError) => setError(e.message));
  }, []);
  return (
    <DialogContent title="บัญชีรับค่ามือหมอ" description="ทันตแพทย์แก้บัญชีของตัวเองได้จากหน้าค่ามือหมอ — ถ้าเพิ่งแก้ ควรยืนยันกับทันตแพทย์ก่อนโอน" className="max-w-2xl">
      <div className="grid gap-3 p-5">
        {error && <Alert>{error}</Alert>}
        {!list && !error && <Skeleton className="h-32" />}
        {list?.map((a) => (
          <Card key={a.dentistId} className="flex flex-wrap items-start gap-3 p-3">
            <div className="grid min-w-0 flex-1 gap-1">
              <p className="font-medium text-ink-900">{a.name}</p>
              {a.accountNo || a.promptpay ? <AccountLines a={a} /> : <p className="text-sm text-ink-500">ยังไม่มีบัญชี</p>}
              {a.updatedAt && (
                <p className="text-xs text-ink-500">
                  แก้ไขล่าสุด {thaiDate(a.updatedAt, { dateStyle: "medium", timeStyle: "short" })} โดย {a.updatedByName}
                  {a.selfEdited && (
                    <Badge tone="warning" className="ml-1.5">
                      ทันตแพทย์แก้เอง
                    </Badge>
                  )}
                </p>
              )}
            </div>
            <Button size="sm" variant="secondary" onClick={() => setEdit(a)}>
              <Pencil />
              แก้ไข
            </Button>
          </Card>
        ))}
      </div>
      <Dialog open={!!edit} onOpenChange={(o) => !o && setEdit(null)}>
        {edit && (
          <AccountDialog
            account={edit}
            onSaved={(a) => {
              setList((l) => l && l.map((x) => (x.dentistId === a.dentistId ? a : x)));
              setEdit(null);
            }}
          />
        )}
      </Dialog>
    </DialogContent>
  );
}

/** ทันตแพทย์: บัญชีของตัวเอง */
export function MyAccountCard({ dentistId }: { dentistId: string }) {
  const [a, setA] = useState<PayeeAccount | null>(null);
  const [open, setOpen] = useState(false);
  useEffect(() => {
    api<PayeeAccount>(`/api/df/accounts/${dentistId}`).then(setA, () => undefined);
  }, [dentistId]);
  if (!a) return null;
  const has = !!(a.accountNo || a.promptpay);
  return (
    <Card className="flex flex-wrap items-center gap-3 px-4 py-3">
      <div className="grid min-w-0 flex-1 gap-1">
        <p className="text-sm font-medium text-ink-900">บัญชีรับค่ามือหมอของฉัน</p>
        {has ? <AccountLines a={a} /> : <p className="text-sm text-warning">ยังไม่ได้ใส่บัญชี — ใส่ไว้เพื่อให้คลินิกโอนค่ามือหมอได้สะดวก</p>}
        {!a.taxId && <p className="text-xs text-warning">ยังไม่มีเลขประจำตัวผู้เสียภาษี — ใช้ออกหนังสือรับรองการหักภาษี ณ ที่จ่าย (50 ทวิ)</p>}
      </div>
      <Button size="sm" variant="secondary" onClick={() => setOpen(true)}>
        <Pencil />
        {has ? "แก้ไข" : "ใส่บัญชี"}
      </Button>
      <Dialog open={open} onOpenChange={setOpen}>
        {open && (
          <AccountDialog
            account={a}
            onSaved={(x) => {
              setA(x);
              setOpen(false);
            }}
          />
        )}
      </Dialog>
    </Card>
  );
}
