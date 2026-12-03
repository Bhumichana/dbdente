/**
 * งานของทีม DBD (ไม่ใช่ผู้ใช้คลินิก): ดูรายชื่อคลินิก · ต่อช่วงทดลอง · เปิดใช้งาน/ต่ออายุ · ระงับ
 * ใช้ผ่าน CLI: npm run clinic -- list | extend <รหัส> <วัน> | activate <รหัส> [YYYY-MM-DD] | suspend <รหัส>
 *
 * Authorization: Admin <ADMIN_TOKEN> · ไม่ตั้ง ADMIN_TOKEN = ปิดทั้งหมด (ตอบ 404)
 * ทำผ่าน API (ไม่แก้ DB ตรง) เพราะ API ถือข้อมูลของคลินิกที่ใช้งานไว้ในหน่วยความจำ — แก้ผ่าน store จึงกันชนกันและแจ้งเครื่องอื่นได้
 */
import crypto from "node:crypto";
import type { Express, NextFunction, Request, Response } from "express";
import { config } from "./config.js";
import { sql } from "drizzle-orm";
import { clinics as clinicTable } from "./db/schema.js";
import type { Clinic } from "./domain.js";
import { audit, clinicIdByCode, clinicScope, fromRow, getDb, save, system } from "./store.js";
import { subscriptionOf } from "./subscription.js";

const DAY = 86_400_000;
const bad = (res: Response, status: number, error: string) => void res.status(status).json({ error });

function requireAdmin(req: Request, res: Response, next: NextFunction) {
  if (!config.adminToken) return bad(res, 404, "not found");
  const h = String(req.headers.authorization ?? "");
  const got = Buffer.from(h.startsWith("Admin ") ? h.slice(6) : "");
  const want = Buffer.from(config.adminToken);
  if (got.length !== want.length || !crypto.timingSafeEqual(got, want)) return bad(res, 401, "unauthorized");
  next();
}

interface Counts {
  ownerEmail?: string;
  users: number;
  patients: number;
}

const view = (c: Clinic, n: Counts) => ({
  code: c.code,
  name: c.name,
  createdAt: c.createdAt,
  selfSignup: Boolean(c.selfSignup),
  ...n,
  ...subscriptionOf(c),
});

/** นับจากข้อมูลของคลินิกในบริบทปัจจุบัน */
function countsHere(c: Clinic): Counts {
  const db = getDb();
  return {
    ownerEmail: db.users.find((u) => u.role === "owner" && u.active !== false)?.email,
    users: db.users.filter((u) => u.active !== false).length,
    patients: db.patients.filter((p) => p.clinicId === c.id).length,
  };
}

/** YYYY-MM-DD (วันสุดท้ายที่ใช้ได้ เวลาไทย) → สิ้นวันนั้น */
const endOfThaiDay = (d: string) => new Date(`${d}T23:59:59.999+07:00`).toISOString();

export function registerAdminRoutes(app: Express) {
  // ทุกคลินิก: SQL ตรง (ไม่โหลดข้อมูลทุกคลินิกขึ้นหน่วยความจำ)
  app.get("/api/admin/clinics", requireAdmin, async (_req, res) => {
    const rows = await system()
      .select({
        clinic: clinicTable,
        ownerEmail: sql<string | null>`(select u.email from users u where u.clinic_id = "clinics"."id" and u.role = 'owner' and u.active is not false order by u.seq limit 1)`,
        users: sql<number>`(select count(*)::int from users u where u.clinic_id = "clinics"."id" and u.active is not false)`,
        patients: sql<number>`(select count(*)::int from patients p where p.clinic_id = "clinics"."id")`,
      })
      .from(clinicTable)
      .orderBy(clinicTable.seq);
    res.json(rows.map((r) => view(fromRow<Clinic>(r.clinic), { ownerEmail: r.ownerEmail ?? undefined, users: r.users, patients: r.patients })));
  });

  const byCode = clinicScope((req) => clinicIdByCode(String(req.params.code ?? "")));
  app.post("/api/admin/clinics/:code", requireAdmin, byCode, async (req, res) => {
    const c = getDb().clinics[0];
    if (!c) return bad(res, 404, "ไม่พบคลินิก");
    const action = String(req.body?.action ?? "");
    const before = subscriptionOf(c);
    if (action === "extend-trial") {
      const days = Number(req.body?.days);
      if (!Number.isInteger(days) || days < 1 || days > 365) return bad(res, 400, "จำนวนวัน 1–365");
      // ต่อจากวันหมดเดิม ถ้ายังไม่หมด · หมดแล้วต่อจากวันนี้
      const from = Math.max(Date.now(), c.trialEndsAt ? Date.parse(c.trialEndsAt) : 0);
      Object.assign(c, { status: "trial", trialEndsAt: new Date(from + days * DAY).toISOString() });
    } else if (action === "activate") {
      const until = req.body?.until;
      if (until !== undefined && (typeof until !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(until) || Number.isNaN(Date.parse(until)))) return bad(res, 400, "วันที่ใช้ YYYY-MM-DD");
      Object.assign(c, { status: "active", paidUntil: until ? endOfThaiDay(until) : undefined });
    } else if (action === "suspend") {
      c.status = "suspended";
    } else return bad(res, 400, "action: extend-trial | activate | suspend");
    await save();
    const after = subscriptionOf(c);
    audit({ userId: "dbd-admin", clinicId: c.id, action: "SUBSCRIPTION", target: `${action}:${before.status}→${after.status}${after.trialEndsAt && action === "extend-trial" ? `:${after.trialEndsAt}` : ""}${after.paidUntil ? `:until ${after.paidUntil}` : ""}`, ip: req.ip });
    res.json(view(c, countsHere(c)));
  });
}
