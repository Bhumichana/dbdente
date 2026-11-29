"use client";

import { KeyRound, LogOut, ShieldCheck, UserRound } from "lucide-react";
import { useCallback, useEffect, useState, type FormEvent, type ReactNode } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardHeader } from "@/components/ui/card";
import { Dialog, DialogContent } from "@/components/ui/dialog";
import { Alert, Skeleton } from "@/components/ui/feedback";
import { Field } from "@/components/ui/input";
import { toast } from "@/components/ui/toast";
import { api, ApiError } from "@/lib/api";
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

  if (error) return <Alert className="m-6">{error}</Alert>;
  if (!acc) return <Skeleton className="m-6 h-64" />;

  return (
    <div className="mx-auto grid w-full max-w-3xl gap-4 p-4 sm:p-6">
      <Card>
        <CardHeader title={<Title icon={<UserRound />}>บัญชีของฉัน</Title>} />
        <dl className="grid gap-x-6 gap-y-2 px-4 py-4 text-sm sm:grid-cols-[10rem_1fr]">
          <dt className="text-ink-500">ชื่อ</dt>
          <dd className="font-medium">{acc.user.name}</dd>
          <dt className="text-ink-500">บทบาท</dt>
          <dd>{ROLE_LABEL[acc.user.role]}</dd>
          <dt className="text-ink-500">เข้าระบบด้วย</dt>
          <dd className="font-mono">
            {acc.clinicCode} / {acc.user.username ?? "—"}
          </dd>
          <dt className="text-ink-500">เข้าระบบล่าสุด</dt>
          <dd>{when(acc.lastLoginAt)}</dd>
        </dl>
      </Card>
      <PasswordCard acc={acc} onChanged={load} />
      <MfaCard acc={acc} onChanged={load} />
      <LogoutAllCard />
    </div>
  );
}

function Title({ icon, children }: { icon: ReactNode; children: ReactNode }) {
  return (
    <span className="flex items-center gap-2 [&_svg]:size-5 [&_svg]:text-teal-600">
      {icon}
      {children}
    </span>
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
      <CardHeader title={<Title icon={<KeyRound />}>รหัสผ่าน</Title>} description={`เปลี่ยนล่าสุด ${when(acc.passwordChangedAt)}`} />
      <form className="grid gap-4 px-4 py-4 sm:max-w-sm" onSubmit={submit} noValidate>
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
        title={<Title icon={<ShieldCheck />}>ยืนยันตัวตน 2 ขั้น (MFA)</Title>}
        description="เข้าระบบต้องใช้รหัสจากแอป Authenticator ในโทรศัพท์ด้วย — รหัสผ่านหลุดก็ยังปลอดภัย"
        actions={acc.mfaEnabled ? <Badge tone="success">เปิดอยู่</Badge> : <Badge tone={acc.mfaRequired ? "danger" : "neutral"}>ปิดอยู่</Badge>}
      />
      <div className="grid gap-3 px-4 py-4">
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
          <div className="sm:max-w-sm">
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
        title={<Title icon={<LogOut />}>ออกจากระบบเครื่องอื่นทั้งหมด</Title>}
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
