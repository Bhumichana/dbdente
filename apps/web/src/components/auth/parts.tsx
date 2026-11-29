"use client";

import { Check, Copy, Download, Eye, EyeOff } from "lucide-react";
import { useState, type InputHTMLAttributes } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/cn";

/** ช่องรหัสผ่าน + ปุ่มแสดง/ซ่อน */
export function PasswordInput({ className, ...p }: InputHTMLAttributes<HTMLInputElement>) {
  const [show, setShow] = useState(false);
  return (
    <div className="relative">
      <Input {...p} type={show ? "text" : "password"} className={cn("pr-11", className)} />
      <button
        type="button"
        onClick={() => setShow(!show)}
        aria-label={show ? "ซ่อนรหัสผ่าน" : "แสดงรหัสผ่าน"}
        className="absolute top-1/2 right-1 -translate-y-1/2 rounded-md p-2 text-ink-500 hover:bg-ink-100"
      >
        {show ? <EyeOff className="size-4" /> : <Eye className="size-4" />}
      </button>
    </div>
  );
}

/** ช่องรหัส 6 หลักจากแอป (หรือรหัสสำรองถ้า allowRecovery) */
export function OtpInput({ allowRecovery, ...p }: InputHTMLAttributes<HTMLInputElement> & { allowRecovery?: boolean }) {
  return (
    <Input
      {...p}
      inputMode={allowRecovery ? "text" : "numeric"}
      autoComplete="one-time-code"
      maxLength={allowRecovery ? 12 : 7}
      placeholder={allowRecovery ? "123456 หรือ abcd-2345" : "123456"}
      className="h-12 text-center font-mono text-xl tracking-[0.3em]"
    />
  );
}

export function CopyButton({ text, label = "คัดลอก" }: { text: string; label?: string }) {
  const [done, setDone] = useState(false);
  return (
    <Button
      type="button"
      variant="secondary"
      size="sm"
      onClick={async () => {
        await navigator.clipboard?.writeText(text).catch(() => undefined);
        setDone(true);
        setTimeout(() => setDone(false), 1500);
      }}
    >
      {done ? <Check /> : <Copy />}
      {done ? "คัดลอกแล้ว" : label}
    </Button>
  );
}

/** รหัสสำรอง MFA — แสดงครั้งเดียว ให้คัดลอก/ดาวน์โหลดเก็บไว้ */
export function RecoveryCodes({ codes, account }: { codes: string[]; account: string }) {
  const text = `รหัสสำรอง DBDenté (${account})\nใช้แทนรหัสจากแอปได้รหัสละ 1 ครั้ง เมื่อไม่มีโทรศัพท์\n\n${codes.join("\n")}\n`;
  return (
    <div className="grid gap-3">
      <p className="text-sm text-ink-600">
        เก็บรหัสเหล่านี้ไว้ในที่ปลอดภัย (เช่น พิมพ์เก็บไว้ในตู้เซฟ) ใช้แทนรหัสจากแอปได้ <b>รหัสละ 1 ครั้ง</b> เมื่อโทรศัพท์หายหรือเปลี่ยนเครื่อง
        — ระบบจะไม่แสดงรหัสชุดนี้อีก
      </p>
      <ul className="grid grid-cols-2 gap-2 rounded-lg bg-navy-50 p-4 font-mono text-base text-ink-900">
        {codes.map((c) => (
          <li key={c}>{c}</li>
        ))}
      </ul>
      <div className="flex flex-wrap gap-2">
        <CopyButton text={text} />
        <Button
          type="button"
          variant="secondary"
          size="sm"
          onClick={() => {
            const url = URL.createObjectURL(new Blob([text], { type: "text/plain;charset=utf-8" }));
            Object.assign(document.createElement("a"), { href: url, download: `dbdente-recovery-${account}.txt` }).click();
            setTimeout(() => URL.revokeObjectURL(url), 1000);
          }}
        >
          <Download />
          ดาวน์โหลด
        </Button>
      </div>
    </div>
  );
}

export interface MfaSetupData {
  secret: string;
  otpauthUrl: string;
  qr: string;
}

/** ขั้นตอนตั้ง MFA: สแกน QR → ใส่รหัส 6 หลักยืนยัน */
export function MfaSetupForm({
  data,
  busy,
  error,
  onConfirm,
}: {
  data: MfaSetupData;
  busy: boolean;
  error: string | null;
  onConfirm: (code: string) => void;
}) {
  const [code, setCode] = useState("");
  return (
    <form
      className="grid gap-4"
      onSubmit={(e) => {
        e.preventDefault();
        onConfirm(code);
      }}
    >
      <ol className="list-decimal space-y-1 pl-5 text-sm text-ink-600">
        <li>ติดตั้งแอป Google Authenticator หรือ Microsoft Authenticator ในโทรศัพท์</li>
        <li>ในแอป กด “+” แล้วสแกน QR นี้</li>
        <li>ใส่รหัส 6 หลักที่แอปแสดง</li>
      </ol>
      <div className="flex flex-col items-center gap-2">
        {/* eslint-disable-next-line @next/next/no-img-element -- QR เป็น data URL จาก API */}
        <img src={data.qr} alt="QR สำหรับตั้งค่าแอป Authenticator" width={200} height={200} className="rounded-lg border border-ink-200" />
        <details className="text-center text-xs text-ink-500">
          <summary className="cursor-pointer">สแกนไม่ได้? ใส่รหัสเอง</summary>
          <p className="mt-1 font-mono text-sm break-all text-ink-800 select-all">{data.secret.replace(/(.{4})/g, "$1 ").trim()}</p>
        </details>
      </div>
      <label className="grid gap-1.5">
        <span className="text-sm font-medium text-ink-700">รหัส 6 หลักจากแอป</span>
        <OtpInput value={code} onChange={(e) => setCode(e.target.value)} autoFocus aria-invalid={error ? true : undefined} />
      </label>
      {error && <p className="text-sm text-danger">{error}</p>}
      <Button type="submit" size="lg" disabled={busy || code.replace(/\s/g, "").length < 6}>
        {busy ? "กำลังตรวจ…" : "ยืนยันและเปิด MFA"}
      </Button>
    </form>
  );
}
