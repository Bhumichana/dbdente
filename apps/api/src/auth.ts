import type { NextFunction, Request, Response } from "express";
import jwt from "jsonwebtoken";
import { config } from "./config.js";
import type { Credential, Role, User } from "./domain.js";
import { getDb } from "./store.js";

export interface AuthedRequest extends Request {
  user?: User;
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

/** ตรวจ access token → ผู้ใช้ (null = ใช้ไม่ได้) · ใช้ทั้ง REST และ Socket.io */
export function verifyAccessToken(token: string): User | null {
  try {
    const p = jwt.verify(token, config.jwtSecret) as { sub: string; tv?: number; typ?: string };
    if (p.typ !== "access") return null;
    const user = getDb().users.find((u) => u.id === p.sub);
    if (!user || user.active === false || p.tv !== tokenVersion(user.id)) return null;
    return user;
  } catch {
    return null;
  }
}

export function requireAuth(req: AuthedRequest, res: Response, next: NextFunction) {
  const header = req.headers.authorization ?? "";
  const user = verifyAccessToken(header.startsWith("Bearer ") ? header.slice(7) : "");
  if (!user) return void res.status(401).json({ error: "unauthorized" });
  req.user = user;
  next();
}

export const requireRole =
  (...roles: Role[]) =>
  (req: AuthedRequest, res: Response, next: NextFunction) => {
    if (req.user && roles.includes(req.user.role)) return next();
    res.status(403).json({ error: "forbidden" });
  };

/** MFA บังคับ: เจ้าของคลินิกเสมอ + คนที่เจ้าของสั่งบังคับ */
export const mfaRequiredFor = (u: User) => u.role === "owner" || u.mfaRequired === true;
