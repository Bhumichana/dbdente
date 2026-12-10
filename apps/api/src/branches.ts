/**
 * หลายสาขา
 *
 * - ทุกคลินิกมีสาขาหลัก (main) 1 สาขาเสมอ — คลินิกสาขาเดียวไม่เห็นอะไรเปลี่ยน
 * - ผู้ป่วย ผังฟัน แผนการรักษา เอกสารยินยอม ราคาหัตถการ ใช้ร่วมกันทุกสาขา
 * - แยกตามสาขา: เก้าอี้ นัด/คิว เวร บิล/ใบเสร็จ/ปิดยอด สต็อก เครื่อง EDC งานแล็บ Local Bridge
 * - สาขาที่ทำงานอยู่ = header X-Branch-Id (ตรวจกับสิทธิ์ผู้ใช้) · ไม่ส่ง/ไม่มีสิทธิ์ = สาขาแรกที่ใช้ได้
 * - เจ้าของคลินิกใช้ได้ทุกสาขา · พนักงานอื่นตาม user.branchIds (ว่าง = สาขาหลัก)
 */
import crypto from "node:crypto";
import type { Express, Response } from "express";
import { requireRole, type AuthedRequest } from "./auth.js";
import type { Branch, Clinic, User } from "./domain.js";
import { audit, getDb, save } from "./store.js";

const bad = (res: Response, status: number, error: string, field?: string) => void res.status(status).json({ error, field });

export const mainBranchId = (clinicId: string) => `${clinicId}-main`;

/** สาขาหลักใหม่ (ตอนสร้างคลินิก) */
export function newMainBranch(clinicId: string, now = new Date().toISOString()): Branch {
  return { id: mainBranchId(clinicId), clinicId, name: "สาขาหลัก", code: "", main: true, active: true, createdAt: now };
}

export const branchesOfClinic = (clinicId: string) => getDb().branches.filter((b) => b.clinicId === clinicId);

export function mainBranch(clinicId: string): Branch {
  const list = branchesOfClinic(clinicId);
  return list.find((b) => b.main) ?? list[0] ?? newMainBranch(clinicId);
}

/** สาขาที่ผู้ใช้ทำงานได้ (เฉพาะที่เปิดใช้งาน · สาขาหลักก่อน) */
export function allowedBranches(user: User): Branch[] {
  const all = branchesOfClinic(user.clinicId).filter((b) => b.active !== false);
  const ids = user.role === "owner" ? null : user.branchIds?.length ? new Set(user.branchIds) : new Set([mainBranch(user.clinicId).id]);
  const list = ids ? all.filter((b) => ids.has(b.id)) : all;
  return list.sort((a, b) => Number(!!b.main) - Number(!!a.main) || a.createdAt.localeCompare(b.createdAt));
}

/** สาขาของคำขอ: ตาม header ถ้ามีสิทธิ์ ไม่งั้นสาขาแรกที่ใช้ได้ */
export function resolveBranch(user: User, requested: string | undefined): string {
  const list = allowedBranches(user);
  return (requested && list.find((b) => b.id === requested)?.id) || list[0]?.id || mainBranch(user.clinicId).id;
}

export const canUseBranch = (user: User, branchId: string) => allowedBranches(user).some((b) => b.id === branchId);

/** สาขาของคำขอ (ตั้งใน requireAuth) */
export const branchOf = (req: AuthedRequest) => req.branchId ?? mainBranch(req.user!.clinicId).id;

/** ข้อมูลหัวเอกสารของสาขา: ช่องที่ว่างใช้ของคลินิก */
export function branchHeader(clinic: Clinic, branchId: string | undefined) {
  const b = getDb().branches.find((x) => x.id === branchId && x.clinicId === clinic.id);
  const multi = branchesOfClinic(clinic.id).filter((x) => x.active !== false).length > 1;
  return {
    branchName: b && (multi || !b.main) ? b.name : undefined,
    address: b?.address || clinic.address,
    phone: b?.phone || clinic.phone,
    // สาขาหลักที่ไม่ได้กรอกเลขสาขา = ใช้ของคลินิก · สาขาอื่นใช้ของตัวเอง
    branchNo: b && !b.main ? b.branchNo : (b?.branchNo ?? clinic.branchNo),
  };
}

/** เครื่อง EDC ของสาขา (เครื่องที่ไม่ได้ระบุสาขา = สาขาหลัก) */
export const terminalsAt = (clinic: Clinic, branchId: string) =>
  (clinic.edcTerminals ?? []).filter((t) => (t.branchId ?? mainBranch(clinic.id).id) === branchId);

/** prefix รหัสสาขาในเลขเอกสาร (สาขาหลัก = ว่าง) */
export const branchCodeOf = (branchId: string | undefined) => getDb().branches.find((b) => b.id === branchId)?.code ?? "";

/** ราคาหัตถการของสาขา */
export const priceAt = (p: { price: number; branchPrices?: Record<string, number> }, branchId: string | undefined) =>
  (branchId ? p.branchPrices?.[branchId] : undefined) ?? p.price;

const CODE = /^[A-Z0-9]{1,4}$/;

function parseBranch(b: Record<string, unknown>, cur: Branch | undefined, clinicId: string): { ok: Partial<Branch> } | { error: string; field?: string } {
  const str = (k: string, max: number) => (typeof b[k] === "string" ? (b[k] as string).trim().slice(0, max) : undefined);
  const name = str("name", 60) ?? cur?.name ?? "";
  if (name.length < 2) return { error: "ใส่ชื่อสาขา", field: "name" };
  let code = (str("code", 4) ?? cur?.code ?? "").toUpperCase();
  if (cur?.main) code = ""; // สาขาหลักไม่มีรหัส (เลขเอกสารคงรูปแบบเดิม)
  else if (!CODE.test(code)) return { error: "รหัสสาขา 1–4 ตัว (A–Z, 0–9) เช่น B2", field: "code" };
  const others = branchesOfClinic(clinicId).filter((x) => x.id !== cur?.id);
  if (others.some((x) => x.name.trim() === name)) return { error: "ชื่อสาขาซ้ำ", field: "name" };
  if (code && others.some((x) => x.code === code)) return { error: "รหัสสาขาซ้ำ", field: "code" };
  const branchNo = str("branchNo", 5) ?? cur?.branchNo ?? "";
  if (branchNo && !/^\d{5}$/.test(branchNo)) return { error: "เลขสาขาต้องเป็นตัวเลข 5 หลัก เช่น 00001 (เว้นว่าง = สำนักงานใหญ่)", field: "branchNo" };
  const phone = str("phone", 30) ?? cur?.phone ?? "";
  const address = str("address", 300) ?? cur?.address ?? "";
  const active = typeof b.active === "boolean" ? b.active : (cur?.active ?? true);
  if (cur?.main && !active) return { error: "ปิดใช้งานสาขาหลักไม่ได้" };
  return { ok: { name, code, branchNo: branchNo || undefined, phone: phone || undefined, address: address || undefined, active } };
}

export function registerBranchRoutes(app: Express) {
  const owner = requireRole("owner");

  /** สาขาที่ฉันใช้ได้ + สาขาที่กำลังทำงาน (ทุกบทบาท) */
  app.get("/api/branches", (req: AuthedRequest, res) => {
    const list = allowedBranches(req.user!).map(({ id, name, code, main }) => ({ id, name, code, main }));
    res.json({ branches: list, current: branchOf(req) });
  });

  /** ทุกสาขา (ตั้งค่า) */
  app.get("/api/settings/branches", owner, (req: AuthedRequest, res) => {
    const db = getDb();
    const cid = req.user!.clinicId;
    res.json(
      branchesOfClinic(cid)
        .sort((a, b) => Number(!!b.main) - Number(!!a.main) || a.createdAt.localeCompare(b.createdAt))
        .map((b) => ({
          ...b,
          chairs: db.chairs.filter((c) => c.branchId === b.id && c.active !== false).length,
          staff: db.users.filter((u) => u.clinicId === cid && u.active !== false && u.role !== "owner" && (u.branchIds?.length ? u.branchIds.includes(b.id) : b.main)).length,
        })),
    );
  });

  app.post("/api/settings/branches", owner, async (req: AuthedRequest, res) => {
    const cid = req.user!.clinicId;
    const r = parseBranch(req.body ?? {}, undefined, cid);
    if ("error" in r) return bad(res, 400, r.error, r.field);
    const b: Branch = { id: `br-${crypto.randomUUID().slice(0, 8)}`, clinicId: cid, ...r.ok, name: r.ok.name!, code: r.ok.code!, createdAt: new Date().toISOString() };
    getDb().branches.push(b);
    await save();
    audit({ userId: req.user!.id, clinicId: cid, action: "BRANCH", target: `create:${b.code}`, ip: req.ip });
    res.status(201).json(b);
  });

  app.put("/api/settings/branches/:id", owner, async (req: AuthedRequest, res) => {
    const cid = req.user!.clinicId;
    const b = branchesOfClinic(cid).find((x) => x.id === req.params.id);
    if (!b) return bad(res, 404, "ไม่พบสาขา");
    const r = parseBranch(req.body ?? {}, b, cid);
    if ("error" in r) return bad(res, 400, r.error, r.field);
    Object.assign(b, r.ok);
    for (const k of ["branchNo", "phone", "address"] as const) if (r.ok[k] === undefined) delete b[k];
    await save();
    audit({ userId: req.user!.id, clinicId: cid, action: "BRANCH", target: `update:${b.code || "main"}`, ip: req.ip });
    res.json(b);
  });
}
