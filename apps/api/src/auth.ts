import type { NextFunction, Request, Response } from "express";
import jwt from "jsonwebtoken";
import { resolveBranch } from "./branches.js";
import { config } from "./config.js";
import type { Credential, Role, User } from "./domain.js";
import { clinicScope, getDb, withClinic } from "./store.js";

export interface AuthedRequest extends Request {
  user?: User;
  /** สาขาที่กำลังทำงาน (header X-Branch-Id ตรวจกับสิทธิ์แล้ว) */
  branchId?: string;
}

/** ข้อมูลลับของผู้ใช้ (สร้างใหม่ถ้ายังไม่มี — ยังไม่บันทึกจนกว่าจะ save) */
export function credentialOf(user: User): Credential {
  const db = getDb();
  let c = db.credentials.find((x) => x.userId === user.id);
  if (!c) db.credentials.push((c = { userId: user.id, clinicId: user.clinicId, tokenVersion: 0 }));
  return c;
}

const tokenVersion = (userId: string) => getDb().credentials.find((c) => c.userId === userId)?.tokenVersion ?? 0;

/** token เข้าใช้งาน 12 ชม. · ผูกกับ tokenVersion → เปลี่ยน/รีเซ็ตรหัสแล้ว token เก่าใช้ไม่ได้ทันที */
export function signToken(user: User) {
  return jwt.sign({ sub: user.id, clinicId: user.clinicId, role: user.role, tv: tokenVersion(user.id), typ: "access" }, config.jwtSecret, {
    expiresIn: "12h",
  });
}

interface AccessClaims {
  sub: string;
  clinicId: string;
  tv?: number;
  typ?: string;
}

/** ถอด token (ยังไม่ตรวจกับข้อมูลผู้ใช้) — null = ปลอม/หมดอายุ/ไม่ใช่ access token */
function decodeAccess(token: string): AccessClaims | null {
  try {
    const p = jwt.verify(token, config.jwtSecret) as AccessClaims;
    return p.typ === "access" && p.clinicId ? p : null;
  } catch {
    return null;
  }
}

/** ตรวจกับข้อมูลของคลินิกในบริบทปัจจุบัน */
function userOf(p: AccessClaims): User | null {
  const user = getDb().users.find((u) => u.id === p.sub);
  if (!user || user.active === false || user.clinicId !== p.clinicId || p.tv !== tokenVersion(user.id)) return null;
  return user;
}

/** ตรวจ access token → ผู้ใช้ (null = ใช้ไม่ได้) · ใช้กับ Socket.io (REST ใช้ requireAuth) */
export async function verifyAccessToken(token: string): Promise<User | null> {
  const p = decodeAccess(token);
  if (!p) return null;
  return withClinic(p.clinicId, () => userOf(p)).catch(() => null);
}

const bearer = (req: Request) => {
  const header = req.headers.authorization ?? "";
  return decodeAccess(header.startsWith("Bearer ") ? header.slice(7) : "");
};

/** โหลดข้อมูลของคลินิกตาม token แล้วทำงานทั้งคำขอในบริบทนั้น (ข้อมูลคลินิกอื่นไม่อยู่ในมือเลย) */
const scopeByToken = clinicScope((req) => bearer(req)?.clinicId);

export function requireAuth(req: AuthedRequest, res: Response, next: NextFunction) {
  const claims = bearer(req);
  if (!claims) return void res.status(401).json({ error: "unauthorized" });
  scopeByToken(req, res, (err?: unknown) => {
    if (err) return next(err);
    const user = userOf(claims);
    if (!user) return void res.status(401).json({ error: "unauthorized" });
    req.user = user;
    req.branchId = resolveBranch(user, req.get("x-branch-id") ?? undefined);
    next();
  });
}

export const requireRole =
  (...roles: Role[]) =>
  (req: AuthedRequest, res: Response, next: NextFunction) => {
    if (req.user && roles.includes(req.user.role)) return next();
    res.status(403).json({ error: "forbidden" });
  };

/** MFA บังคับ: เจ้าของคลินิกเสมอ + คนที่เจ้าของสั่งบังคับ */
export const mfaRequiredFor = (u: User) => u.role === "owner" || u.mfaRequired === true;
