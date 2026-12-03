"use client";

import { Clock, Lock } from "lucide-react";
import { useEffect, useState } from "react";
import { api } from "@/lib/api";
import { cn } from "@/lib/cn";
import { useSession } from "@/lib/session";

interface Subscription {
  status: "trial" | "active" | "suspended";
  daysLeft?: number;
  readOnly: boolean;
  reason?: "trial-ended" | "expired" | "suspended";
}

const READ_ONLY: Record<NonNullable<Subscription["reason"]>, string> = {
  "trial-ended": "ช่วงทดลองใช้หมดแล้ว",
  expired: "หมดอายุการใช้งานแล้ว",
  suspended: "บัญชีคลินิกถูกระงับชั่วคราว",
};

/** แถบแจ้งสถานะการใช้งาน: ทดลองใช้เหลือกี่วัน · ดูได้อย่างเดียว (หมดอายุ/ระงับ) */
export function SubscriptionBanner() {
  const token = useSession((s) => s.token);
  const role = useSession((s) => s.user?.role);
  const [sub, setSub] = useState<Subscription | null>(null);

  useEffect(() => {
    if (!token) return;
    let alive = true;
    const load = () =>
      api<{ subscription?: Subscription }>("/api/me")
        .then((r) => alive && setSub(r.subscription ?? null))
        .catch(() => undefined);
    load();
    const t = setInterval(load, 30 * 60_000);
    return () => {
      alive = false;
      clearInterval(t);
    };
  }, [token]);

  if (!sub) return null;
  if (sub.readOnly)
    return (
      <div role="status" className="flex items-center gap-2 border-b border-danger/20 bg-danger-soft px-4 py-2 text-sm text-danger print:hidden">
        <Lock className="size-4 shrink-0" />
        <span>
          <b>{READ_ONLY[sub.reason!]}</b> — ดูข้อมูล พิมพ์ และส่งออกได้ตามปกติ แต่บันทึกใหม่ไม่ได้ ข้อมูลทั้งหมดยังอยู่ครบ
          {role === "owner" ? " · ติดต่อทีม DBDenté เพื่อเปิดใช้งานต่อ" : " · แจ้งเจ้าของคลินิก"}
        </span>
      </div>
    );
  // แสดงเฉพาะช่วงทดลองใช้ (ใช้งานจริงแล้วแจ้งเมื่อใกล้หมดอายุ 14 วัน) · พนักงานไม่ต้องเห็นจนกว่าจะเหลือน้อย
  if (sub.daysLeft === undefined) return null;
  const soon = sub.daysLeft <= 7;
  if (sub.status === "active" && sub.daysLeft > 14) return null;
  if (role !== "owner" && !soon) return null;
  return (
    <div role="status" className={cn("flex items-center gap-2 border-b px-4 py-2 text-sm print:hidden", soon ? "border-warning/20 bg-warning-soft text-warning" : "border-navy-100 bg-navy-50 text-navy-800")}>
      <Clock className="size-4 shrink-0" />
      <span>
        {sub.status === "trial" ? "ทดลองใช้ฟรี" : "ใช้งานได้"} เหลืออีก <b>{sub.daysLeft} วัน</b>
        {soon ? " — หลังจากนั้นจะดูข้อมูลได้อย่างเดียว" : ""}
        {role === "owner" ? " · ติดต่อทีม DBDenté เพื่อเปิดใช้งานต่อ" : ""}
      </span>
    </div>
  );
}
