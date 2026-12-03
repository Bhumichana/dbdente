"use client";

import { ArrowLeft, KeyRound, ShieldCheck } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState, type FormEvent, type ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { Alert } from "@/components/ui/feedback";
import { Field, Input } from "@/components/ui/input";
import { toast } from "@/components/ui/toast";
import { api, ApiError } from "@/lib/api";
import { homeFor } from "@/lib/nav";
import { useHydrated, useSession } from "@/lib/session";
import { ROLE_LABEL, type User } from "@/lib/types";
import { MfaSetupForm, OtpInput, PasswordInput, RecoveryCodes, type MfaSetupData } from "./parts";

export const CLINIC_KEY = "dbdente-clinic-code";

type Step = "mfa" | "change-password" | "mfa-setup";
type Session = { token: string; user: User; recoveryCodes?: string[]; recoveryCodesLeft?: number };
type Challenge = { step: Step; challenge: string; name: string };
type LoginResult = Session | Challenge;

const ROLE_HINT: Record<User["role"], string> = {
  owner: "เห็นทุกอย่าง รวมถึง Audit Log",
  dentist: "ผังฟัน บันทึกการรักษา และ DICOM Viewer",
  receptionist: "ทะเบียนคนไข้ (ไม่เห็นข้อมูลการรักษาและฟิล์ม)",
  assistant: "อัปโหลดและผูกฟิล์ม X-ray กับซี่ฟัน",
};

/** เข้าระบบ: รหัสคลินิก + ชื่อผู้ใช้ + รหัสผ่าน → (MFA / เปลี่ยนรหัสชั่วคราว / ตั้ง MFA) */
export function LoginPage() {
  const router = useRouter();
  const hydrated = useHydrated();
  const { token, user, setSession } = useSession();
  const [mode, setMode] = useState<"login" | "forgot" | "forgot-sent">("login");
  // อ่านจาก localStorage ตอนสร้าง state (render หลัง hydrate เท่านั้น — ดู if (!hydrated) ด้านล่าง)
  const [clinicCode, setClinicCode] = useState(() => (typeof window === "undefined" ? "" : (localStorage.getItem(CLINIC_KEY) ?? "")));
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [challenge, setChallenge] = useState<Challenge | null>(null);
  const [codes, setCodes] = useState<{ session: Session; codes: string[] } | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [demoMode, setDemoMode] = useState(false);
  const [signup, setSignup] = useState<{ trialDays: number } | null>(null);

  useEffect(() => {
    if (hydrated && token && !codes) router.replace(homeFor(user?.role));
  }, [hydrated, token, user, codes, router]);

  useEffect(() => {
    api<{ demoMode: boolean; signupEnabled?: boolean; trialDays?: number }>("/api/auth/config")
      .then((c) => {
        setDemoMode(c.demoMode);
        if (c.signupEnabled) setSignup({ trialDays: c.trialDays ?? 30 });
      })
      .catch(() => setError("เชื่อมต่อเซิร์ฟเวอร์ไม่ได้ — ตรวจสอบอินเทอร์เน็ต หรือว่ารัน apps/api แล้ว"));
  }, []);

  function finish(s: Session) {
    setSession(s.token, s.user);
    if (s.recoveryCodesLeft !== undefined)
      toast(`ใช้รหัสสำรองแล้ว เหลือ ${s.recoveryCodesLeft} รหัส${s.recoveryCodesLeft <= 3 ? " — สร้างชุดใหม่ที่หน้า “บัญชีของฉัน”" : ""}`, s.recoveryCodesLeft <= 3 ? "error" : "success");
    router.push(homeFor(s.user.role));
  }

  /** เรียก API ขั้นตอนเข้าระบบ แล้วไปขั้นถัดไป */
  async function run(path: string, body: Record<string, unknown>) {
    setBusy(true);
    setError(null);
    try {
      const r = await api<LoginResult>(path, { method: "POST", body: JSON.stringify(body) });
      if ("token" in r) {
        setChallenge(null);
        if (r.recoveryCodes) setCodes({ session: r, codes: r.recoveryCodes });
        else finish(r);
      } else setChallenge(r);
      return true;
    } catch (e) {
      if (e instanceof ApiError && e.body.code === "CHALLENGE_EXPIRED") restart();
      setError(e instanceof Error ? e.message : "เข้าระบบไม่สำเร็จ");
      return false;
    } finally {
      setBusy(false);
    }
  }

  function restart() {
    setChallenge(null);
    setPassword("");
  }

  async function login(e: FormEvent) {
    e.preventDefault();
    const code = clinicCode.trim().toUpperCase();
    if (await run("/api/auth/login", { clinicCode: code, username, password })) localStorage.setItem(CLINIC_KEY, code);
  }

  async function demoLogin(u: User) {
    const r = await api<Session>("/api/auth/demo-login", { method: "POST", body: JSON.stringify({ userId: u.id }) });
    finish(r);
  }

  if (!hydrated) return null;

  if (codes)
    return (
      <Shell title="บันทึกรหัสสำรองไว้" icon={<ShieldCheck />}>
        <Alert tone="info" className="mb-4">เปิด MFA เรียบร้อยแล้ว</Alert>
        <RecoveryCodes codes={codes.codes} account={`${clinicCode}-${username}`} />
        <Button size="lg" className="mt-5 w-full" onClick={() => finish(codes.session)}>
          บันทึกรหัสแล้ว เข้าใช้งาน
        </Button>
      </Shell>
    );

  if (challenge) return <ChallengeStep challenge={challenge} busy={busy} error={error} run={run} onBack={restart} />;

  if (mode !== "login")
    return <Forgot clinicCode={clinicCode} setClinicCode={setClinicCode} username={username} setUsername={setUsername} sent={mode === "forgot-sent"} onSent={() => setMode("forgot-sent")} onBack={() => setMode("login")} />;

  return (
    <Shell title="เข้าสู่ระบบ" wide={demoMode}>
      <div className={demoMode ? "grid gap-6 md:grid-cols-2" : undefined}>
        <form className="grid gap-4" onSubmit={login} noValidate>
          <Field label="รหัสคลินิก" hint="ขอได้จากเจ้าของคลินิก เช่น DEMO01 (เครื่องนี้จะจำไว้)">
            {(p) => <Input {...p} value={clinicCode} onChange={(e) => setClinicCode(e.target.value.toUpperCase())} autoCapitalize="characters" autoComplete="organization" required />}
          </Field>
          <Field label="ชื่อผู้ใช้">
            {(p) => <Input {...p} value={username} onChange={(e) => setUsername(e.target.value.toLowerCase())} autoCapitalize="none" autoComplete="username" autoFocus={Boolean(clinicCode)} required />}
          </Field>
          <Field label="รหัสผ่าน">
            {(p) => <PasswordInput {...p} value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="current-password" required />}
          </Field>
          {error && <Alert>{error}</Alert>}
          <Button type="submit" size="lg" disabled={busy || !clinicCode.trim() || !username.trim() || !password}>
            {busy ? "กำลังตรวจสอบ…" : "เข้าสู่ระบบ"}
          </Button>
          <button type="button" onClick={() => { setError(null); setMode("forgot"); }} className="justify-self-center text-sm text-navy-700 hover:underline">
            ลืมรหัสผ่าน?
          </button>
          {signup && (
            <p className="border-t border-ink-100 pt-4 text-center text-sm text-ink-600">
              คลินิกยังไม่มีบัญชี?{" "}
              <Link href="/signup" className="font-medium text-teal-700 hover:underline">
                สมัครใช้งาน ทดลองฟรี {signup.trialDays} วัน
              </Link>
            </p>
          )}
        </form>
        {demoMode && <DemoUsers onPick={demoLogin} />}
      </div>
    </Shell>
  );
}

export function Shell({ title, icon, wide, children }: { title: string; icon?: ReactNode; wide?: boolean; children: ReactNode }) {
  return (
    <main className="flex flex-1 items-center justify-center p-6">
      <div className={wide ? "w-full max-w-3xl" : "w-full max-w-md"}>
        <div className="mb-6 text-center">
          <div className="mx-auto mb-3 flex size-12 items-center justify-center rounded-xl bg-navy-700 text-xl font-bold text-white ring-1 ring-teal-400/70">D</div>
          <p className="text-2xl font-semibold">DBDenté</p>
          <p className="text-ink-500">ระบบคลินิกทันตกรรม + Integrated PACS</p>
        </div>
        <div className="rounded-2xl border border-ink-200 bg-white p-6 shadow-sm">
          <h1 className="mb-4 flex items-center gap-2 text-lg font-semibold text-ink-900 [&_svg]:size-5 [&_svg]:text-teal-600">
            {icon}
            {title}
          </h1>
          {children}
        </div>
      </div>
    </main>
  );
}

function ChallengeStep({
  challenge,
  busy,
  error,
  run,
  onBack,
}: {
  challenge: Challenge;
  busy: boolean;
  error: string | null;
  run: (path: string, body: Record<string, unknown>) => Promise<boolean>;
  onBack: () => void;
}) {
  const [code, setCode] = useState("");
  const [pw, setPw] = useState({ next: "", confirm: "" });
  const [setup, setSetup] = useState<MfaSetupData | null>(null);
  const [setupError, setSetupError] = useState<string | null>(null);
  const c = challenge.challenge;

  useEffect(() => {
    if (challenge.step !== "mfa-setup") return;
    api<MfaSetupData>("/api/auth/mfa-setup", { method: "POST", body: JSON.stringify({ challenge: c }) })
      .then(setSetup)
      .catch((e) => setSetupError(e.message));
  }, [challenge.step, c]);

  const back = (
    <button type="button" onClick={onBack} className="mt-2 inline-flex items-center gap-1 justify-self-center text-sm text-navy-700 hover:underline">
      <ArrowLeft className="size-4" />
      กลับไปหน้าเข้าสู่ระบบ
    </button>
  );

  if (challenge.step === "mfa")
    return (
      <Shell title="ยืนยันตัวตน (MFA)" icon={<ShieldCheck />}>
        <form className="grid gap-4" onSubmit={(e) => (e.preventDefault(), run("/api/auth/mfa", { challenge: c, code }))}>
          <p className="text-sm text-ink-600">สวัสดี {challenge.name} — เปิดแอป Authenticator แล้วใส่รหัส 6 หลัก หรือใช้รหัสสำรองถ้าไม่มีโทรศัพท์</p>
          <OtpInput allowRecovery value={code} onChange={(e) => setCode(e.target.value)} autoFocus aria-label="รหัส MFA" />
          {error && <Alert>{error}</Alert>}
          <Button type="submit" size="lg" disabled={busy || code.trim().length < 6}>
            {busy ? "กำลังตรวจ…" : "ยืนยัน"}
          </Button>
          {back}
        </form>
      </Shell>
    );

  if (challenge.step === "change-password") {
    const mismatch = pw.confirm.length > 0 && pw.next !== pw.confirm;
    return (
      <Shell title="ตั้งรหัสผ่านใหม่" icon={<KeyRound />}>
        <form className="grid gap-4" onSubmit={(e) => (e.preventDefault(), run("/api/auth/change-password", { challenge: c, newPassword: pw.next }))}>
          <p className="text-sm text-ink-600">คุณเข้าระบบด้วยรหัสชั่วคราว กรุณาตั้งรหัสผ่านของคุณเองก่อนใช้งาน</p>
          <NewPasswordFields value={pw} onChange={setPw} />
          {error && <Alert>{error}</Alert>}
          <Button type="submit" size="lg" disabled={busy || pw.next.length < 8 || mismatch}>
            {busy ? "กำลังบันทึก…" : "บันทึกรหัสผ่านใหม่"}
          </Button>
          {back}
        </form>
      </Shell>
    );
  }

  return (
    <Shell title="ตั้งค่า MFA ก่อนใช้งาน" icon={<ShieldCheck />}>
      <p className="mb-4 text-sm text-ink-600">
        บัญชีนี้ต้องใช้การยืนยันตัวตน 2 ขั้น (MFA) เพื่อป้องกันข้อมูลคนไข้และการเงิน แม้รหัสผ่านหลุดก็เข้าระบบไม่ได้หากไม่มีโทรศัพท์ของคุณ
      </p>
      {setupError && <Alert className="mb-3">{setupError}</Alert>}
      {setup ? <MfaSetupForm data={setup} busy={busy} error={error} onConfirm={(code) => run("/api/auth/mfa-setup/confirm", { challenge: c, code })} /> : !setupError && <p className="text-ink-400">กำลังเตรียม QR…</p>}
      <div className="grid">{back}</div>
    </Shell>
  );
}

export function NewPasswordFields({
  value,
  onChange,
  autoFocus = true,
}: {
  value: { next: string; confirm: string };
  onChange: (v: { next: string; confirm: string }) => void;
  autoFocus?: boolean;
}) {
  const mismatch = value.confirm.length > 0 && value.next !== value.confirm;
  return (
    <>
      <Field label="รหัสผ่านใหม่" hint="อย่างน้อย 8 ตัวอักษร ใช้ประโยคที่จำง่ายได้ เช่น “ฟันสวย-ทุกวัน-2569”">
        {(p) => <PasswordInput {...p} value={value.next} onChange={(e) => onChange({ ...value, next: e.target.value })} autoComplete="new-password" autoFocus={autoFocus} />}
      </Field>
      <Field label="ยืนยันรหัสผ่านใหม่" error={mismatch ? "รหัสผ่านไม่ตรงกัน" : null}>
        {(p) => <PasswordInput {...p} value={value.confirm} onChange={(e) => onChange({ ...value, confirm: e.target.value })} autoComplete="new-password" />}
      </Field>
    </>
  );
}

function Forgot({
  clinicCode,
  setClinicCode,
  username,
  setUsername,
  sent,
  onSent,
  onBack,
}: {
  clinicCode: string;
  setClinicCode: (v: string) => void;
  username: string;
  setUsername: (v: string) => void;
  sent: boolean;
  onSent: () => void;
  onBack: () => void;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const back = (
    <button type="button" onClick={onBack} className="inline-flex items-center gap-1 justify-self-center text-sm text-navy-700 hover:underline">
      <ArrowLeft className="size-4" />
      กลับไปหน้าเข้าสู่ระบบ
    </button>
  );
  return (
    <Shell title="ลืมรหัสผ่าน" icon={<KeyRound />}>
      <div className="grid gap-4">
        <Alert tone="info">
          <b>พนักงาน:</b> แจ้งเจ้าของคลินิกให้ตั้งรหัสชั่วคราวให้ (เมนูตั้งค่าคลินิก → ผู้ใช้และบทบาท)
        </Alert>
        {sent ? (
          <p className="text-sm text-ink-700">
            ถ้าเป็นบัญชีเจ้าของคลินิกที่มีอีเมล ระบบได้ส่งลิงก์ตั้งรหัสผ่านใหม่ไปแล้ว ลิงก์ใช้ได้ 30 นาที — ตรวจในกล่องจดหมายขยะด้วย
          </p>
        ) : (
          <form
            className="grid gap-4"
            onSubmit={async (e) => {
              e.preventDefault();
              setBusy(true);
              setError(null);
              try {
                await api("/api/auth/forgot", { method: "POST", body: JSON.stringify({ clinicCode: clinicCode.trim().toUpperCase(), username }) });
                onSent();
              } catch (err) {
                setError(err instanceof Error ? err.message : "ส่งไม่สำเร็จ");
              } finally {
                setBusy(false);
              }
            }}
          >
            <p className="text-sm text-ink-600"><b>เจ้าของคลินิก:</b> ระบบจะส่งลิงก์ตั้งรหัสใหม่ไปที่อีเมลของบัญชี</p>
            <Field label="รหัสคลินิก">{(p) => <Input {...p} value={clinicCode} onChange={(e) => setClinicCode(e.target.value.toUpperCase())} />}</Field>
            <Field label="ชื่อผู้ใช้">{(p) => <Input {...p} value={username} onChange={(e) => setUsername(e.target.value.toLowerCase())} autoCapitalize="none" />}</Field>
            {error && <Alert>{error}</Alert>}
            <Button type="submit" size="lg" disabled={busy || !clinicCode.trim() || !username.trim()}>
              {busy ? "กำลังส่ง…" : "ส่งลิงก์ทางอีเมล"}
            </Button>
          </form>
        )}
        {back}
      </div>
    </Shell>
  );
}

function DemoUsers({ onPick }: { onPick: (u: User) => void }) {
  const [users, setUsers] = useState<User[] | null>(null);
  useEffect(() => {
    api<User[]>("/api/auth/demo-users").then(setUsers).catch(() => setUsers([]));
  }, []);
  return (
    <div className="border-t border-ink-100 pt-5 md:border-t-0 md:border-l md:pt-0 md:pl-6">
      <p className="mb-2 text-sm font-medium text-ink-700">โหมดเดโม — ทดลองตามบทบาท</p>
      <p className="mb-3 text-xs text-ink-500">ข้อมูลทั้งหมดเป็นข้อมูลสมมติ ไม่ต้องใช้รหัสผ่าน</p>
      <ul className="-mx-2">
        {users?.map((u) => (
          <li key={u.id}>
            <button onClick={() => onPick(u)} className="flex w-full items-center justify-between gap-3 rounded-xl px-3 py-2.5 text-left hover:bg-navy-50 active:bg-navy-100">
              <span className="min-w-0">
                <span className="block truncate text-sm font-medium">{u.name}</span>
                <span className="block truncate text-xs text-ink-500">{ROLE_HINT[u.role]}</span>
              </span>
              <span className="shrink-0 rounded-full bg-ink-100 px-2.5 py-0.5 text-xs text-ink-600">{ROLE_LABEL[u.role]}</span>
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}
