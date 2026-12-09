"use client";

import { ArrowLeft, Building2, KeyRound, LockKeyhole, LogIn, ShieldCheck, UserRound } from "lucide-react";
import Image from "next/image";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState, type FormEvent, type ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { Alert } from "@/components/ui/feedback";
import { Field, Input } from "@/components/ui/input";
import { toast } from "@/components/ui/toast";
import { api, ApiError } from "@/lib/api";
import { cn } from "@/lib/cn";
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
  receptionist: "ทะเบียนผู้ป่วย (ไม่เห็นข้อมูลการรักษาและฟิล์ม)",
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
      <div className="grid gap-6">
        <form className="grid gap-4" onSubmit={login} noValidate>
          <Field label="รหัสคลินิก" hint="เช่น DBD001, Clinic001 (ตามที่ได้รับจากผู้ดูแลระบบ — เครื่องนี้จะจำไว้)">
            {(p) => (
              <WithIcon icon={<Building2 />}>
                <Input {...p} value={clinicCode} onChange={(e) => setClinicCode(e.target.value.toUpperCase())} placeholder="กรอกรหัสคลินิก" className={LOGIN_FIELD} autoCapitalize="characters" autoComplete="organization" required />
              </WithIcon>
            )}
          </Field>
          <Field label="ชื่อผู้ใช้">
            {(p) => (
              <WithIcon icon={<UserRound />}>
                <Input {...p} value={username} onChange={(e) => setUsername(e.target.value.toLowerCase())} placeholder="กรอกชื่อผู้ใช้" className={LOGIN_FIELD} autoCapitalize="none" autoComplete="username" autoFocus={Boolean(clinicCode)} required />
              </WithIcon>
            )}
          </Field>
          <Field label="รหัสผ่าน">
            {(p) => (
              <WithIcon icon={<LockKeyhole />}>
                <PasswordInput {...p} value={password} onChange={(e) => setPassword(e.target.value)} placeholder="กรอกรหัสผ่าน" className={LOGIN_FIELD} autoComplete="current-password" required />
              </WithIcon>
            )}
          </Field>
          {error && <Alert>{error}</Alert>}
          <Button
            type="submit"
            size="lg"
            className="mt-2 h-13 rounded-xl bg-gradient-to-r from-navy-500 via-navy-700 to-navy-900 text-lg shadow-lg shadow-blue-700/25 hover:brightness-110 disabled:from-ink-300 disabled:via-ink-300 disabled:to-ink-300 disabled:shadow-none [&_svg]:size-5"
            disabled={busy || !clinicCode.trim() || !username.trim() || !password}
          >
            <LogIn />
            {busy ? "กำลังตรวจสอบ…" : "เข้าสู่ระบบ"}
          </Button>
          <button type="button" onClick={() => { setError(null); setMode("forgot"); }} className="justify-self-center font-medium text-navy-700 hover:underline">
            ลืมรหัสผ่าน?
          </button>
          {signup && (
            <p className="border-t border-navy-100 pt-4 text-center text-sm text-ink-600">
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
    <main className="relative flex flex-1 items-center justify-center overflow-hidden bg-[#e6eefb] p-4 sm:p-8">
      {/* พื้นหลังคลื่นแสงฟ้าอ่อน */}
      <div aria-hidden className="pointer-events-none absolute inset-0 bg-[radial-gradient(60%_50%_at_10%_10%,#ffffff_0%,transparent_60%),radial-gradient(55%_60%_at_95%_90%,#b9d1f5_0%,transparent_65%),radial-gradient(40%_40%_at_90%_5%,#cfe0fa_0%,transparent_70%)]" />
      <div
        className={cn(
          "relative grid w-full overflow-hidden rounded-[28px] border border-white/80 bg-[#f1f5fd]/90 shadow-[0_30px_80px_-20px_rgba(11,47,138,0.3)] backdrop-blur-xl",
          "grid-cols-1 lg:grid-cols-[1.2fr_1fr]",
          wide ? "max-w-7xl" : "max-w-6xl",
        )}
      >
        <div className="relative hidden min-h-[600px] lg:block">
          <Image src="/login-hero.webp" alt="" fill preload sizes="(min-width: 1024px) 680px, 0px" className="object-cover object-right" />
        </div>
        <div className="flex min-w-0 flex-col justify-center px-6 py-10 sm:px-12 lg:py-12 lg:pr-14 lg:pl-6">
          <Brand />
          <h1 className="mt-8 mb-5 flex items-center gap-2 text-2xl font-bold text-navy-950 [&_svg]:size-6 [&_svg]:text-navy-600">
            {icon}
            {title}
          </h1>
          {children}
        </div>
      </div>
    </main>
  );
}

function Brand() {
  return (
    <div className="text-center">
      <div className="inline-flex items-center gap-3 sm:gap-4">
        <div className="flex size-14 items-center justify-center rounded-2xl bg-gradient-to-br from-navy-500 to-navy-800 text-3xl font-bold text-white shadow-lg shadow-blue-600/30">
          D
        </div>
        <p className="text-3xl font-bold tracking-tight sm:text-4xl">
          <span className="text-navy-950">DB</span>
          <span className="bg-gradient-to-r from-navy-700 to-navy-500 bg-clip-text text-transparent">Denté</span>
        </p>
      </div>
      <p className="mt-3 text-ink-700">ระบบบริหารคลินิกทันตกรรม + Integrated PACS</p>
      <div className="mx-auto mt-3 h-1 w-20 rounded-full bg-gradient-to-r from-navy-700 to-navy-500" />
    </div>
  );
}

/** ช่องกรอกหน้าเข้าระบบ: ไอคอนนำหน้า พื้นฟ้าอ่อน สูง 48px */
const LOGIN_FIELD = "h-12 rounded-xl border-navy-100 bg-white/70 pl-11 text-base focus:bg-white";

function WithIcon({ icon, children }: { icon: ReactNode; children: ReactNode }) {
  return (
    <div className="relative">
      <span aria-hidden className="pointer-events-none absolute top-1/2 left-3.5 z-10 -translate-y-1/2 text-ink-500 [&_svg]:size-5">
        {icon}
      </span>
      {children}
    </div>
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
        บัญชีนี้ต้องใช้การยืนยันตัวตน 2 ขั้น (MFA) เพื่อป้องกันข้อมูลผู้ป่วยและการเงิน แม้รหัสผ่านหลุดก็เข้าระบบไม่ได้หากไม่มีโทรศัพท์ของคุณ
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
    <div className="border-t border-navy-100 pt-5">
      <p className="mb-2 text-sm font-medium text-ink-700">โหมดเดโม — ทดลองตามบทบาท</p>
      <p className="mb-3 text-xs text-ink-500">ข้อมูลทั้งหมดเป็นข้อมูลสมมติ ไม่ต้องใช้รหัสผ่าน</p>
      <ul className="-mx-2 grid sm:grid-cols-2">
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
