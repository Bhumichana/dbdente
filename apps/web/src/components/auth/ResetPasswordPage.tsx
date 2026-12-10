"use client";

import { CheckCircle2, KeyRound } from "lucide-react";
import Link from "next/link";
import { useEffect, useState } from "react";
import { Button, buttonClass } from "@/components/ui/button";
import { Alert } from "@/components/ui/feedback";
import { api } from "@/lib/api";
import { useHydrated } from "@/lib/session";
import { NewPasswordFields } from "./LoginPage";

/** ตั้งรหัสผ่านใหม่จากลิงก์ในอีเมล (token อยู่หลัง # จึงไม่ถูกส่งไปเซิร์ฟเวอร์/บันทึกใน log ตอนเปิดหน้า) */
export function ResetPasswordPage() {
  const hydrated = useHydrated();
  const [token] = useState(() => (typeof window === "undefined" ? "" : (new URLSearchParams(window.location.hash.slice(1)).get("token") ?? "")));
  const [pw, setPw] = useState({ next: "", confirm: "" });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState(false);

  useEffect(() => {
    if (window.location.hash) history.replaceState(null, "", window.location.pathname); // ไม่ให้ token ค้างในประวัติเบราว์เซอร์
  }, []);

  const mismatch = pw.confirm.length > 0 && pw.next !== pw.confirm;
  if (!hydrated) return null;

  return (
    <main className="flex flex-1 items-center justify-center p-6">
      <div className="w-full max-w-md rounded-2xl border border-ink-200 bg-white p-6 shadow-sm">
        <h1 className="mb-4 flex items-center gap-2 text-lg font-semibold [&_svg]:size-5 [&_svg]:text-navy-600">
          {done ? <CheckCircle2 /> : <KeyRound />}
          {done ? "ตั้งรหัสผ่านใหม่แล้ว" : "ตั้งรหัสผ่านใหม่"}
        </h1>
        {done ? (
          <div className="grid gap-4">
            <p className="text-sm text-ink-600">เข้าสู่ระบบด้วยรหัสผ่านใหม่ได้เลย (ยังต้องใช้รหัสจากแอป Authenticator ตามปกติ) เครื่องอื่นที่เคยเข้าระบบไว้จะถูกออกจากระบบ</p>
            <Link href="/" className={buttonClass("primary", "lg")}>
              ไปหน้าเข้าสู่ระบบ
            </Link>
          </div>
        ) : token === "" ? (
          <Alert>ลิงก์ไม่ครบ — เปิดลิงก์จากอีเมลอีกครั้ง หรือขอลิงก์ใหม่ที่หน้าเข้าสู่ระบบ</Alert>
        ) : (
          <form
            className="grid gap-4"
            onSubmit={async (e) => {
              e.preventDefault();
              setBusy(true);
              setError(null);
              try {
                await api("/api/auth/reset-password", { method: "POST", body: JSON.stringify({ token, newPassword: pw.next }) });
                setDone(true);
              } catch (err) {
                setError(err instanceof Error ? err.message : "ตั้งรหัสไม่สำเร็จ");
              } finally {
                setBusy(false);
              }
            }}
          >
            <NewPasswordFields value={pw} onChange={setPw} />
            {error && <Alert>{error}</Alert>}
            <Button type="submit" size="lg" disabled={busy || !token || pw.next.length < 8 || mismatch}>
              {busy ? "กำลังบันทึก…" : "บันทึกรหัสผ่านใหม่"}
            </Button>
            <Link href="/" className="justify-self-center text-sm text-navy-700 hover:underline">
              กลับไปหน้าเข้าสู่ระบบ
            </Link>
          </form>
        )}
      </div>
    </main>
  );
}
