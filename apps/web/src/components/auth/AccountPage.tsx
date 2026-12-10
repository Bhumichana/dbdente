"use client";

import { Clock, KeyRound, LifeBuoy, LogOut, ShieldAlert, ShieldCheck } from "lucide-react";
import { useCallback, useEffect, useState, type FormEvent } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardHeader } from "@/components/ui/card";
import { Dialog, DialogContent } from "@/components/ui/dialog";
import { Alert, Skeleton } from "@/components/ui/feedback";
import { PageHero } from "@/components/ui/page-hero";
import { PatientAvatar } from "@/components/ui/patient-avatar";
import { StatCard } from "@/components/ui/stat-card";
import { Field } from "@/components/ui/input";
import { toast } from "@/components/ui/toast";
import { api, ApiError } from "@/lib/api";
import { thaiDate } from "@/lib/format";
import { useSession } from "@/lib/session";
import { ROLE_LABEL, type User } from "@/lib/types";
import { NewPasswordFields } from "./LoginPage";
import { MfaSetupForm, PasswordInput, RecoveryCodes, type MfaSetupData } from "./parts";

interface Account {
  user: User;
  clinicCode: string;
  hasPassword: boolean;
  passwordChangedAt?: string;
  lastLoginAt?: string;
  mfaEnabled: boolean;
  mfaRequired: boolean;
  recoveryCodesLeft: number;
}

const when = (iso?: string) =>
  iso ? new Date(iso).toLocaleString("th-TH", { dateStyle: "medium", timeStyle: "short", timeZone: "Asia/Bangkok" }) : "—";

const errOf = (e: unknown) => ({
  message: e instanceof Error ? e.message : "ไม่สำเร็จ",
  field: e instanceof ApiError && typeof e.body.field === "string" ? e.body.field : undefined,
});

/** บัญชีของฉัน: เปลี่ยนรหัสผ่าน · MFA · รหัสสำรอง · ออกจากระบบทุกเครื่อง */
export function AccountPage() {
  const [acc, setAcc] = useState<Account | null>(null);
  const [error, setError] = useState<string | null>(null);
  const load = useCallback(() => api<Account>("/api/account").then(setAcc).catch((e) => setError(e.message)), []);
  useEffect(() => {
    load();
  }, [load]);

  const hero = <PageHero title="บัญชีของฉัน" compact />;
  if (error)
    return (
      <>
        {hero}
        <Alert className="m-6">{error}</Alert>
      </>
    );
  if (!acc)
    return (
      <>
        {hero}
        <Skeleton className="m-6 h-64" />
      </>
    );

  const mfaMissing = !acc.mfaEnabled && acc.mfaRequired;
  return (
    <div className="flex min-h-full flex-col">
      <PageHero title="บัญชีของฉัน" compact>
        <span className="text-ink-700">รหัสผ่าน · ยืนยันตัวตน 2 ขั้น · การเข้าระบบ</span>
      </PageHero>

      <div className="mx-auto grid w-full max-w-5xl gap-4 p-4 sm:p-6">
        {/* โปรไฟล์ */}
        <Card className="flex flex-wrap items-center gap-x-5 gap-y-3 bg-gradient-to-r from-white to-navy-50/70 p-5">
          <PatientAvatar name={acc.user.name} className="size-16 text-2xl ring-4 ring-white" />
          <div className="min-w-0 flex-1">
            <h2 className="truncate text-xl font-bold text-navy-950">{acc.user.name}</h2>
            <p className="mt-1 flex flex-wrap items-center gap-2 text-sm text-ink-600">
              <Badge tone="navy">{ROLE_LABEL[acc.user.role]}</Badge>
              <span>
                เข้าระบบด้วย{" "}
                <span className="rounded-full bg-white px-2.5 py-px font-medium text-navy-700 tabular-nums ring-1 ring-navy-100">
                  {acc.clinicCode} / {acc.user.username ?? "—"}
                </span>
              </span>
            </p>
          </div>
          <p className="flex items-center gap-1.5 text-sm text-ink-500">
            <Clock className="size-4 text-navy-600" />
            เข้าระบบล่าสุด {when(acc.lastLoginAt)}
          </p>
        </Card>

        {/* สรุปความปลอดภัย */}
        <div className="grid gap-3 sm:grid-cols-3">
          <StatCard
            compact
            icon={acc.mfaEnabled ? ShieldCheck : ShieldAlert}
            tone={acc.mfaEnabled ? "green" : mfaMissing ? "red" : "gray"}
            label="ยืนยันตัวตน 2 ขั้น"
            value={acc.mfaEnabled ? "เปิดอยู่" : "ปิดอยู่"}
            note={acc.mfaEnabled ? "ปลอดภัยแม้รหัสผ่านหลุด" : mfaMissing ? "บัญชีนี้ต้องเปิด MFA" : "แนะนำให้เปิด"}
          />
          <StatCard
            compact
            icon={LifeBuoy}
            tone={!acc.mfaEnabled ? "gray" : acc.recoveryCodesLeft <= 3 ? "amber" : "blue"}
            label="รหัสสำรองเหลือ"
            value={acc.mfaEnabled ? acc.recoveryCodesLeft : "—"}
            unit={acc.mfaEnabled ? "รหัส" : undefined}
            note={!acc.mfaEnabled ? "ใช้เมื่อเปิด MFA" : acc.recoveryCodesLeft <= 3 ? "ควรสร้างชุดใหม่" : "ใช้เมื่อโทรศัพท์หาย"}
          />
          <StatCard
            compact
            icon={KeyRound}
            tone={acc.hasPassword ? "violet" : "amber"}
            label="เปลี่ยนรหัสผ่านล่าสุด"
            value={acc.passwordChangedAt ? thaiDate(acc.passwordChangedAt, { day: "numeric", month: "short", year: "2-digit", timeZone: "Asia/Bangkok" }) : "—"}
            note={acc.hasPassword ? undefined : "ยังไม่ได้ตั้งรหัสผ่าน"}
          />
        </div>

        <div className="grid items-start gap-4 lg:grid-cols-2">
          <PasswordCard acc={acc} onChanged={load} />
          <MfaCard acc={acc} onChanged={load} />
        </div>
        <LogoutAllCard />
      </div>
    </div>
  );
}

/** เปลี่ยนรหัส/ออกทุกเครื่อง: API ออก token ใหม่ให้เครื่องนี้ (token เก่าถูกยกเลิก) */
const keepSession = (token: string) => useSession.setState({ token });

function PasswordCard({ acc, onChanged }: { acc: Account; onChanged: () => void }) {
  const [current, setCurrent] = useState("");
  const [pw, setPw] = useState({ next: "", confirm: "" });
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<{ message: string; field?: string } | null>(null);
  const mismatch = pw.confirm.length > 0 && pw.next !== pw.confirm;

  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setErr(null);
    try {
      const r = await api<{ token: string }>("/api/account/password", { method: "POST", body: JSON.stringify({ currentPassword: current, newPassword: pw.next }) });
      keepSession(r.token);
      setCurrent("");
      setPw({ next: "", confirm: "" });
      toast("เปลี่ยนรหัสผ่านแล้ว — เครื่องอื่นต้องเข้าระบบใหม่");
      onChanged();
    } catch (e) {
      setErr(errOf(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Card>
      <CardHeader icon={KeyRound} title="เปลี่ยนรหัสผ่าน" description={`เปลี่ยนล่าสุด ${when(acc.passwordChangedAt)}`} />
      <form className="grid gap-4 px-5 py-5" onSubmit={submit} noValidate>
        {acc.hasPassword && (
          <Field label="รหัสผ่านปัจจุบัน" error={err?.field === "currentPassword" ? err.message : null}>
            {(p) => <PasswordInput {...p} value={current} onChange={(e) => setCurrent(e.target.value)} autoComplete="current-password" />}
          </Field>
        )}
        <NewPasswordFields value={pw} onChange={setPw} autoFocus={false} />
        {err?.field === "newPassword" && <p className="-mt-2 text-xs text-danger">{err.message}</p>}
        {err && !err.field && <Alert>{err.message}</Alert>}
        <Button type="submit" disabled={busy || pw.next.length < 8 || mismatch || (acc.hasPassword && !current)} className="justify-self-start">
          {busy ? "กำลังบันทึก…" : "เปลี่ยนรหัสผ่าน"}
        </Button>
      </form>
    </Card>
  );
}

function MfaCard({ acc, onChanged }: { acc: Account; onChanged: () => void }) {
  const [setup, setSetup] = useState<MfaSetupData | null>(null);
  const [codes, setCodes] = useState<string[] | null>(null);
  const [ask, setAsk] = useState<"disable" | "codes" | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const account = `${acc.clinicCode}-${acc.user.username ?? acc.user.id}`;

  async function call<T>(path: string, body: unknown = {}) {
    setBusy(true);
    setError(null);
    try {
      return await api<T>(path, { method: "POST", body: JSON.stringify(body) });
    } catch (e) {
      setError(errOf(e).message);
      return null;
    } finally {
      setBusy(false);
    }
  }

  return (
    <Card>
      <CardHeader
        icon={ShieldCheck}
        title="ยืนยันตัวตน 2 ขั้น (MFA)"
        description="เข้าระบบต้องใช้รหัสจากแอป Authenticator ในโทรศัพท์ด้วย — รหัสผ่านหลุดก็ยังปลอดภัย"
        actions={acc.mfaEnabled ? <Badge tone="success">เปิดอยู่</Badge> : <Badge tone={acc.mfaRequired ? "danger" : "neutral"}>ปิดอยู่</Badge>}
      />
      <div className="grid gap-3 px-5 py-5">
        {acc.mfaRequired && <p className="text-sm text-ink-600">{acc.user.role === "owner" ? "เจ้าของคลินิกต้องใช้ MFA เสมอ" : "เจ้าของคลินิกกำหนดให้บัญชีนี้ต้องใช้ MFA"}</p>}
        {acc.mfaEnabled ? (
          <>
            <p className="text-sm text-ink-600">
              รหัสสำรองเหลือ <b>{acc.recoveryCodesLeft}</b> รหัส{acc.recoveryCodesLeft <= 3 && " — ควรสร้างชุดใหม่"}
            </p>
            <div className="flex flex-wrap gap-2">
              <Button variant="secondary" onClick={() => setAsk("codes")}>
                สร้างรหัสสำรองชุดใหม่
              </Button>
              {!acc.mfaRequired && (
                <Button variant="ghost" onClick={() => setAsk("disable")}>
                  ปิด MFA
                </Button>
              )}
            </div>
          </>
        ) : setup ? (
          <div>
            <MfaSetupForm
              data={setup}
              busy={busy}
              error={error}
              onConfirm={async (code) => {
                const r = await call<{ recoveryCodes: string[] }>("/api/account/mfa/confirm", { code });
                if (r) {
                  setSetup(null);
                  setCodes(r.recoveryCodes);
                  onChanged();
                }
              }}
            />
          </div>
        ) : (
          <Button className="justify-self-start" disabled={busy} onClick={async () => setSetup(await call<MfaSetupData>("/api/account/mfa/setup"))}>
            เปิด MFA
          </Button>
        )}
        {error && !setup && <Alert>{error}</Alert>}
      </div>

      <Dialog open={codes !== null} onOpenChange={(v) => !v && setCodes(null)}>
        {codes && (
          <DialogContent title="รหัสสำรองของคุณ">
            <div className="grid gap-4 p-5">
              <RecoveryCodes codes={codes} account={account} />
              <Button onClick={() => setCodes(null)}>บันทึกรหัสแล้ว</Button>
            </div>
          </DialogContent>
        )}
      </Dialog>

      <ConfirmPassword
        open={ask !== null}
        onOpenChange={(v) => !v && setAsk(null)}
        title={ask === "disable" ? "ปิด MFA" : "สร้างรหัสสำรองชุดใหม่"}
        description={ask === "disable" ? "บัญชีจะเหลือแค่รหัสผ่านอย่างเดียว" : "รหัสสำรองชุดเดิมทั้งหมดจะใช้ไม่ได้"}
        action={ask === "disable" ? "ปิด MFA" : "สร้างชุดใหม่"}
        onConfirm={async (password) => {
          if (ask === "disable") {
            await api("/api/account/mfa/disable", { method: "POST", body: JSON.stringify({ password }) });
            toast("ปิด MFA แล้ว");
          } else {
            const r = await api<{ recoveryCodes: string[] }>("/api/account/recovery-codes", { method: "POST", body: JSON.stringify({ password }) });
            setCodes(r.recoveryCodes);
          }
          setAsk(null);
          onChanged();
        }}
      />
    </Card>
  );
}

function ConfirmPassword({
  open,
  onOpenChange,
  title,
  description,
  action,
  onConfirm,
}: {
  open: boolean;
  onOpenChange: (v: boolean) => void;
  title: string;
  description: string;
  action: string;
  onConfirm: (password: string) => Promise<void>;
}) {
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  return (
    <Dialog
      open={open}
      onOpenChange={(v) => {
        if (!v) {
          setPassword("");
          setError(null);
        }
        onOpenChange(v);
      }}
    >
      {open && (
        <DialogContent title={title} description={description}>
          <form
            className="grid gap-4 p-5"
            onSubmit={async (e) => {
              e.preventDefault();
              setBusy(true);
              setError(null);
              try {
                await onConfirm(password);
                setPassword("");
              } catch (err) {
                setError(errOf(err).message);
              } finally {
                setBusy(false);
              }
            }}
          >
            <Field label="ยืนยันด้วยรหัสผ่าน" error={error}>
              {(p) => <PasswordInput {...p} value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="current-password" autoFocus />}
            </Field>
            <div className="flex justify-end gap-2">
              <Button variant="ghost" onClick={() => onOpenChange(false)}>
                ยกเลิก
              </Button>
              <Button type="submit" disabled={busy || !password}>
                {busy ? "กำลังทำ…" : action}
              </Button>
            </div>
          </form>
        </DialogContent>
      )}
    </Dialog>
  );
}

function LogoutAllCard() {
  const [busy, setBusy] = useState(false);
  return (
    <Card>
      <CardHeader
        icon={LogOut}
        title="ออกจากระบบเครื่องอื่นทั้งหมด"
        description="ใช้เมื่อลืมออกจากระบบที่เครื่องอื่น หรือสงสัยว่ามีคนอื่นใช้บัญชีของคุณ (เครื่องนี้ยังใช้งานต่อได้)"
        actions={
          <Button
            variant="secondary"
            disabled={busy}
            onClick={async () => {
              setBusy(true);
              try {
                const r = await api<{ token: string }>("/api/account/logout-all", { method: "POST" });
                keepSession(r.token);
                toast("ออกจากระบบเครื่องอื่นแล้ว");
              } catch (e) {
                toast(errOf(e).message, "error");
              } finally {
                setBusy(false);
              }
            }}
          >
            ออกจากเครื่องอื่น
          </Button>
        }
      />
    </Card>
  );
}
