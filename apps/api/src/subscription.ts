/**
 * สถานะการใช้งานของคลินิก (ทดลองใช้ / ใช้งาน / ระงับ)
 *
 * หมดช่วงทดลอง · เลยวันที่ชำระไว้ · ถูกระงับ → "ดูได้อย่างเดียว":
 *   ดูข้อมูล พิมพ์ และส่งออกได้ตามปกติ แต่บันทึกใหม่ไม่ได้ (API ตอบ 402 READ_ONLY)
 *   ข้อมูลผู้ป่วยไม่ถูกลบ · Local Bridge เก็บไฟล์ค้างไว้ในเครื่องคลินิกแล้วส่งต่อเองเมื่อเปิดใช้งานอีกครั้ง
 * ทีม DBD ต่ออายุ/เปิดใช้งานผ่าน /api/admin (npm run clinic)
 */
import type { NextFunction, Response } from "express";
import type { AuthedRequest } from "./auth.js";
import type { Clinic, ClinicStatus } from "./domain.js";
import { getDb } from "./store.js";

const DAY = 86_400_000;

export interface Subscription {
  status: ClinicStatus;
  trialEndsAt?: string;
  paidUntil?: string;
  /** วันที่เหลือก่อนหมดอายุ (มีเฉพาะเมื่อมีวันหมดอายุ) */
  daysLeft?: number;
  readOnly: boolean;
  reason?: "trial-ended" | "expired" | "suspended";
}

export function subscriptionOf(c: Clinic, now = Date.now()): Subscription {
  const status = c.status ?? "active";
  const ends = status === "trial" ? c.trialEndsAt : status === "active" ? c.paidUntil : undefined;
  const left = ends ? Date.parse(ends) - now : undefined;
  const reason = status === "suspended" ? "suspended" : left !== undefined && left <= 0 ? (status === "trial" ? "trial-ended" : "expired") : undefined;
  return {
    status,
    trialEndsAt: c.trialEndsAt,
    paidUntil: c.paidUntil,
    daysLeft: left === undefined ? undefined : Math.max(0, Math.ceil(left / DAY)),
    readOnly: Boolean(reason),
    reason,
  };
}

export const READ_ONLY_MESSAGE: Record<NonNullable<Subscription["reason"]>, string> = {
  "trial-ended": "ช่วงทดลองใช้หมดแล้ว — ดูข้อมูลและส่งออกได้ แต่บันทึกใหม่ไม่ได้ ติดต่อทีม DBDenté เพื่อเปิดใช้งานต่อ (ข้อมูลทั้งหมดยังอยู่ครบ)",
  expired: "หมดอายุการใช้งานแล้ว — ดูข้อมูลและส่งออกได้ แต่บันทึกใหม่ไม่ได้ ติดต่อทีม DBDenté เพื่อต่ออายุ (ข้อมูลทั้งหมดยังอยู่ครบ)",
  suspended: "บัญชีคลินิกถูกระงับชั่วคราว — ดูข้อมูลได้อย่างเดียว ติดต่อทีม DBDenté",
};

export const clinicReadOnly = (clinicId: string) => {
  const c = getDb().clinics.find((x) => x.id === clinicId);
  return c ? subscriptionOf(c) : undefined;
};

/** คำขอที่ไม่ได้เปลี่ยนข้อมูลคลินิก หรือเป็นเรื่องความปลอดภัยของบัญชี — ทำได้เสมอ */
const ALWAYS = [/^\/api\/account(\/|$)/, /^\/api\/kiosk\/unlock$/, /^\/api\/df\/preview$/, /^\/api\/backup(\/|$)/];

/** ลงทะเบียนหลัง requireAuth: คลินิกที่ดูได้อย่างเดียว บันทึก/แก้ไขไม่ได้ */
export function enforceSubscription(req: AuthedRequest, res: Response, next: NextFunction) {
  if (["GET", "HEAD", "OPTIONS"].includes(req.method) || !req.user) return next();
  const path = req.originalUrl.split("?")[0];
  if (ALWAYS.some((r) => r.test(path))) return next();
  const s = clinicReadOnly(req.user.clinicId);
  if (!s?.readOnly) return next();
  res.status(402).json({ error: READ_ONLY_MESSAGE[s.reason!], code: "READ_ONLY" });
}
