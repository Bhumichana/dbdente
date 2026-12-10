"use client";

import { ArrowLeft, Building2, CheckCircle2, MailCheck } from "lucide-react";
import Link from "next/link";
import { useEffect, useState, type FormEvent } from "react";
import { Button, buttonClass } from "@/components/ui/button";
import { Alert } from "@/components/ui/feedback";
import { Field, Input } from "@/components/ui/input";
import { api, ApiError } from "@/lib/api";
import { useHydrated } from "@/lib/session";
import { CopyButton } from "./parts";
import { CLINIC_KEY, NewPasswordFields, Shell } from "./LoginPage";

type Form = { clinicName: string; ownerName: string; email: string; phone: string; username: string };

/** คลินิกสมัครใช้งานเอง: กรอกข้อมูล → ยืนยันอีเมล → ได้รหัสคลินิก */
export function SignupPage() {
  const hydrated = useHydrated();
  const [cfg, setCfg] = useState<{ signupEnabled?: boolean; trialDays?: number } | null>(null);
  const [f, setF] = useState<Form>({ clinicName: "", ownerName: "", email: "", phone: "", username: "" });
  const [pw, setPw] = useState({ next: "", confirm: "" });
  const [accept, setAccept] = useState(false);
  const [website, setWebsite] = useState(""); // ช่องซ่อนกัน bot
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<{ message: string; field?: string } | null>(null);
  const [sentTo, setSentTo] = useState<string | null>(null);

  useEffect(() => {
    api<{ signupEnabled?: boolean; trialDays?: number }>("/api/auth/config")
      .then(setCfg)
      .catch(() => setCfg({}));
  }, []);

  const set = (k: keyof Form) => (e: React.ChangeEvent<HTMLInputElement>) => setF({ ...f, [k]: k === "username" ? e.target.value.toLowerCase() : e.target.value });
  const err = (field: string) => (error?.field === field ? error.message : null);
  const mismatch = pw.confirm.length > 0 && pw.next !== pw.confirm;

  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const r = await api<{ email: string }>("/api/signup", {
        method: "POST",
        body: JSON.stringify({ ...f, password: pw.next, acceptTerms: accept, website }),
      });
      setSentTo(r.email);
    } catch (e) {
      setError({ message: e instanceof Error ? e.message : "สมัครไม่สำเร็จ", field: e instanceof ApiError ? (e.body.field as string | undefined) : undefined });
    } finally {
      setBusy(false);
    }
  }

  if (!hydrated || !cfg) return null;

  const back = (
    <Link href="/" className="inline-flex items-center gap-1 justify-self-center text-sm text-navy-700 hover:underline">
      <ArrowLeft className="size-4" />
      กลับไปหน้าเข้าสู่ระบบ
    </Link>
  );

  if (!cfg.signupEnabled)
    return (
      <Shell title="สมัครใช้งาน" icon={<Building2 />}>
        <div className="grid gap-4">
          <Alert tone="info">ระบบนี้ไม่เปิดให้สมัครใช้งานเอง — ติดต่อทีม DBDenté เพื่อเปิดบัญชีคลินิก</Alert>
          {back}
        </div>
      </Shell>
    );

  if (sentTo)
    return (
      <Shell title="ตรวจอีเมลของคุณ" icon={<MailCheck />}>
        <div className="grid gap-4">
          <p className="text-sm text-ink-700">
            ส่งลิงก์ยืนยันไปที่ <b className="break-all">{sentTo}</b> แล้ว เปิดลิงก์ภายใน 24 ชั่วโมงเพื่อเปิดใช้งานคลินิก
          </p>
          <p className="text-sm text-ink-500">ไม่เห็นอีเมล? ตรวจในกล่องจดหมายขยะ (Spam) หรือรอสักครู่ ถ้าพิมพ์อีเมลผิดให้สมัครใหม่</p>
          <Button variant="secondary" onClick={() => setSentTo(null)}>
            แก้ไขข้อมูลแล้วส่งใหม่
          </Button>
          {back}
        </div>
      </Shell>
    );

  return (
    <Shell title={`สมัครใช้งาน — ทดลองฟรี ${cfg.trialDays ?? 30} วัน`} icon={<Building2 />} wide>
      <form className="grid gap-5" onSubmit={submit} noValidate>
        <div className="grid gap-4 md:grid-cols-2">
          <Field label="ชื่อคลินิก" hint="แสดงบนหัวใบเสร็จ แก้ภายหลังได้" error={err("clinicName")}>
            {(p) => <Input {...p} value={f.clinicName} onChange={set("clinicName")} autoComplete="organization" autoFocus required />}
          </Field>
          <Field label="เบอร์โทรคลินิก (ไม่บังคับ)" error={err("phone")}>
            {(p) => <Input {...p} value={f.phone} onChange={set("phone")} inputMode="tel" autoComplete="tel" placeholder="02xxxxxxx" />}
          </Field>
          <Field label="ชื่อเจ้าของคลินิก" hint="ชื่อที่แสดงในระบบ เช่น ทพ. สมชาย ใจดี" error={err("ownerName")}>
            {(p) => <Input {...p} value={f.ownerName} onChange={set("ownerName")} autoComplete="name" required />}
          </Field>
          <Field label="อีเมลเจ้าของคลินิก" hint="ใช้ยืนยันการสมัคร และกู้รหัสผ่านเมื่อลืม" error={err("email")}>
            {(p) => <Input {...p} type="email" value={f.email} onChange={set("email")} autoComplete="email" required />}
          </Field>
        </div>

        <fieldset className="grid gap-4 rounded-xl border border-ink-200 p-4 md:grid-cols-2">
          <legend className="px-1 text-sm font-medium text-ink-700">บัญชีเข้าระบบของเจ้าของ</legend>
          <Field label="ชื่อผู้ใช้" hint="a-z 0-9 . _ - เช่น somchai" error={err("username")} className="md:col-span-2">
            {(p) => <Input {...p} value={f.username} onChange={set("username")} autoCapitalize="none" autoComplete="username" required />}
          </Field>
          <NewPasswordFields value={pw} onChange={setPw} autoFocus={false} />
          {err("password") && <p className="text-xs text-danger md:col-span-2">{err("password")}</p>}
        </fieldset>

        {/* ช่องนี้มองไม่เห็น — มีไว้ดัก bot */}
        <input type="text" name="website" value={website} onChange={(e) => setWebsite(e.target.value)} tabIndex={-1} autoComplete="off" aria-hidden className="absolute -left-[9999px] h-0 w-0 opacity-0" />

        <label className="flex items-start gap-2.5 text-sm text-ink-700">
          <input type="checkbox" checked={accept} onChange={(e) => setAccept(e.target.checked)} className="mt-0.5 size-4 accent-navy-700" />
          <span>
            ยอมรับเงื่อนไขการใช้งาน และรับทราบว่า DBD SOLUTION เป็นผู้ประมวลผลข้อมูลส่วนบุคคลของผู้ป่วยแทนคลินิก ตาม พ.ร.บ.คุ้มครองข้อมูลส่วนบุคคล (PDPA)
          </span>
        </label>
        {err("acceptTerms") && <p className="-mt-3 text-xs text-danger">{err("acceptTerms")}</p>}

        {error && !error.field && <Alert>{error.message}</Alert>}
        <Button
          type="submit"
          size="lg"
          disabled={busy || !accept || !f.clinicName.trim() || !f.ownerName.trim() || !f.email.trim() || !f.username.trim() || pw.next.length < 8 || mismatch}
        >
          {busy ? "กำลังส่ง…" : "สมัครและส่งลิงก์ยืนยันทางอีเมล"}
        </Button>
        {back}
      </form>
    </Shell>
  );
}

type Verified = { clinicCode: string; clinicName: string; username: string; trialEndsAt?: string; already?: boolean };

/** เปิดลิงก์จากอีเมล (token อยู่หลัง # ไม่ถูกส่งไปเซิร์ฟเวอร์ตอนเปิดหน้า) → สร้างคลินิก → แสดงรหัสคลินิก */
export function SignupVerifyPage() {
  const hydrated = useHydrated();
  const [token] = useState(() => (typeof window === "undefined" ? "" : (new URLSearchParams(window.location.hash.slice(1)).get("token") ?? "")));
  const [result, setResult] = useState<Verified | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (window.location.hash) history.replaceState(null, "", window.location.pathname);
    if (!token) return;
    api<Verified>("/api/signup/verify", { method: "POST", body: JSON.stringify({ token }) })
      .then((r) => {
        localStorage.setItem(CLINIC_KEY, r.clinicCode); // หน้าเข้าระบบกรอกรหัสคลินิกให้
        setResult(r);
      })
      .catch((e) => setError(e instanceof Error ? e.message : "ยืนยันไม่สำเร็จ"));
  }, [token]);

  if (!hydrated) return null;

  if (!result)
    return (
      <Shell title="ยืนยันอีเมล" icon={<MailCheck />}>
        <div className="grid gap-4">
          {!token ? <Alert>ลิงก์ไม่ครบ — เปิดลิงก์จากอีเมลอีกครั้ง</Alert> : error ? <Alert>{error}</Alert> : <p className="text-ink-500">กำลังเปิดใช้งานคลินิก…</p>}
          {(error || !token) && (
            <Link href="/signup" className={buttonClass("secondary", "md")}>
              สมัครใหม่
            </Link>
          )}
        </div>
      </Shell>
    );

  const until = result.trialEndsAt && new Date(result.trialEndsAt).toLocaleDateString("th-TH", { day: "numeric", month: "long", year: "numeric" });
  return (
    <Shell title="เปิดใช้งานคลินิกแล้ว" icon={<CheckCircle2 />}>
      <div className="grid gap-4">
        <p className="text-sm text-ink-700">
          {result.clinicName} พร้อมใช้งาน{until ? ` — ทดลองใช้ฟรีถึง ${until}` : ""}
        </p>
        <div className="rounded-xl bg-navy-50 p-4 text-center">
          <p className="text-sm text-ink-600">รหัสคลินิก (ใช้ทุกครั้งที่เข้าระบบ ทั้งเจ้าของและพนักงาน)</p>
          <p className="my-1 font-mono text-3xl font-bold tracking-[0.2em] text-navy-900 select-all">{result.clinicCode}</p>
          <p className="text-sm text-ink-600">
            ชื่อผู้ใช้ของคุณ: <b className="font-mono">{result.username}</b>
          </p>
          <div className="mt-3 flex justify-center">
            <CopyButton text={result.clinicCode} label="คัดลอกรหัสคลินิก" />
          </div>
        </div>
        <p className="text-sm text-ink-500">
          ส่งรหัสนี้ไปที่อีเมลของคุณด้วยแล้ว · เข้าระบบครั้งแรก ระบบจะให้ตั้งการยืนยันตัวตน 2 ขั้น (MFA) — เตรียมโทรศัพท์ที่ติดตั้งแอป Google Authenticator หรือ Microsoft Authenticator
        </p>
        <Link href="/" className={buttonClass("primary", "lg")}>
          เข้าสู่ระบบ
        </Link>
      </div>
    </Shell>
  );
}
