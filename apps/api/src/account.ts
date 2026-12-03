/**
 * เข้าระบบด้วย รหัสคลินิก + ชื่อผู้ใช้ + รหัสผ่าน (+ MFA) และจัดการบัญชีของตัวเอง
 *
 * ขั้นตอนเข้าระบบ: POST /api/auth/login → ได้ token ทันที หรือได้ "ขั้นถัดไป" + challenge (อายุ 10 นาที)
 *   mfa              ใส่รหัส 6 หลักจากแอป หรือรหัสสำรอง
 *   change-password  รหัสชั่วคราวที่เจ้าของตั้งให้ ต้องเปลี่ยนก่อนใช้งาน
 *   mfa-setup        บัญชีที่ถูกบังคับ MFA แต่ยังไม่ได้ตั้ง (เจ้าของคลินิกทุกคน)
 * ผิด 5 ครั้งติดกัน (รหัสผ่านหรือ MFA) → ล็อก 15 นาที หรือให้เจ้าของปลดล็อก
 *
 * ลืมรหัสผ่าน: พนักงาน → เจ้าของตั้งรหัสชั่วคราวให้ (หน้าตั้งค่า) · เจ้าของ → ลิงก์ทางอีเมล (อายุ 30 นาที)
 */
import crypto from "node:crypto";
import type { Express, Request, Response } from "express";
import jwt from "jsonwebtoken";
import QRCode from "qrcode";
import { credentialOf, mfaRequiredFor, signToken, type AuthedRequest } from "./auth.js";
import { config } from "./config.js";
import type { Clinic, Credential, User } from "./domain.js";
import { sendMail } from "./mailer.js";
import {
  decryptSecret,
  encryptSecret,
  hashPassword,
  newRecoveryCodes,
  newTotpSecret,
  normalizeRecoveryCode,
  otpauthUrl,
  passwordProblem,
  rateLimit,
  sha256,
  verifyPassword,
  verifyTotp,
} from "./security.js";
import { eq } from "drizzle-orm";
import * as schema from "./db/schema.js";
import { allClinicIds, audit, clinicIdByCode, clinicIdOfUser, clinicScope, getDb, save, system, withClinic } from "./store.js";

const MAX_FAILS = 5;
const LOCK_MS = 15 * 60_000;
const RESET_MS = 30 * 60_000;

type Step = "password" | "mfa" | "change-password" | "mfa-setup";

const bad = (res: Response, status: number, error: string, extra: Record<string, unknown> = {}) =>
  void res.status(status).json({ error, ...extra });
const nowIso = () => new Date().toISOString();
const clinicOf = (u: User) => getDb().clinics.find((c) => c.id === u.clinicId)!;
const account = (u: User) => `${clinicOf(u).code}-${u.username ?? u.id}`;

function tooMany(req: Request, res: Response, kind: string, max: number, windowMs: number) {
  if (rateLimit(`${kind}:${req.ip}`, max, windowMs)) return false;
  bad(res, 429, "ลองหลายครั้งเกินไป กรุณารอสักครู่แล้วลองใหม่");
  return true;
}

const lockedMessage = (c: Credential) => {
  const min = Math.max(1, Math.ceil((Date.parse(c.lockedUntil!) - Date.now()) / 60_000));
  return `บัญชีถูกล็อกชั่วคราวเพราะใส่รหัสผิดหลายครั้ง ลองใหม่ใน ${min} นาที หรือให้เจ้าของคลินิกปลดล็อก`;
};
const isLocked = (c: Credential) => Boolean(c.lockedUntil && Date.parse(c.lockedUntil) > Date.now());

/** ใส่รหัสผิด: นับครั้ง · ครบ 5 → ล็อก */
async function recordFailure(user: User, c: Credential, req: Request, what: string) {
  c.failedLogins = (c.failedLogins ?? 0) + 1;
  const locked = c.failedLogins >= MAX_FAILS;
  if (locked) {
    c.lockedUntil = new Date(Date.now() + LOCK_MS).toISOString();
    c.failedLogins = 0;
  }
  await save();
  audit({ userId: user.id, clinicId: user.clinicId, action: locked ? "ACCOUNT_LOCKED" : "LOGIN_FAILED", target: what, ip: req.ip });
  return locked;
}

// ---------- challenge ระหว่างขั้นตอนเข้าระบบ ----------

function challengeFor(user: User, c: Credential, done: Step[]) {
  return jwt.sign({ sub: user.id, cid: user.clinicId, tv: c.tokenVersion, typ: "challenge", done }, config.jwtSecret, { expiresIn: "10m" });
}

// ---------- หาคลินิกของคำขอ (ก่อนเข้าระบบ) ----------

/** จากรหัสคลินิกที่กรอก */
const byClinicCode = clinicScope((req) => clinicIdByCode(String(req.body?.clinicCode ?? "")));
/** จาก challenge ระหว่างขั้นตอนเข้าระบบ (ตรวจลายเซ็นแล้ว · ปลอม/หมดอายุ = บริบทว่าง → readChallenge ตอบ 401) */
const byChallenge = clinicScope((req) => {
  try {
    const p = jwt.verify(String(req.body?.challenge ?? ""), config.jwtSecret) as { sub: string; cid?: string; typ: string };
    if (p.typ !== "challenge") return undefined;
    return p.cid ?? clinicIdOfUser(p.sub);
  } catch {
    return undefined;
  }
});
/** จากลิงก์ตั้งรหัสผ่านใหม่ */
const byResetToken = clinicScope(async (req) => {
  const r = await system()
    .select({ clinicId: schema.passwordResets.clinicId })
    .from(schema.passwordResets)
    .where(eq(schema.passwordResets.tokenHash, sha256(String(req.body?.token ?? ""))))
    .limit(1);
  return r[0]?.clinicId;
});

function readChallenge(req: Request, res: Response): { user: User; cred: Credential; done: Step[] } | null {
  try {
    const p = jwt.verify(String(req.body?.challenge ?? ""), config.jwtSecret) as { sub: string; tv: number; typ: string; done: Step[] };
    const user = getDb().users.find((u) => u.id === p.sub);
    const cred = getDb().credentials.find((c) => c.userId === p.sub);
    if (p.typ !== "challenge" || !user || user.active === false || !cred || cred.tokenVersion !== p.tv || !p.done.includes("password")) throw new Error();
    if (isLocked(cred)) return bad(res, 429, lockedMessage(cred)), null;
    return { user, cred, done: p.done };
  } catch {
    bad(res, 401, "หมดเวลาหรือขั้นตอนไม่ถูกต้อง กรุณาเข้าสู่ระบบใหม่", { code: "CHALLENGE_EXPIRED" });
    return null;
  }
}

export const sessionUser = (u: User) => ({ ...u, clinicName: clinicOf(u).name });

/** ขั้นถัดไปของการเข้าระบบ หรือออก token เมื่อครบ */
async function nextStep(req: Request, res: Response, user: User, cred: Credential, done: Step[], extra: Record<string, unknown> = {}) {
  const need: Step | null =
    cred.mfaSecret && !done.includes("mfa")
      ? "mfa"
      : cred.mustChangePassword
        ? "change-password"
        : !cred.mfaSecret && mfaRequiredFor(user)
          ? "mfa-setup"
          : null;
  if (need) return void res.json({ step: need, challenge: challengeFor(user, cred, done), name: user.name, ...extra });
  cred.failedLogins = 0;
  cred.lockedUntil = undefined;
  cred.lastLoginAt = nowIso();
  await save();
  audit({ userId: user.id, clinicId: user.clinicId, action: "LOGIN", ip: req.ip });
  res.json({ token: signToken(user), user: sessionUser(user), ...extra });
}

// ---------- MFA ----------

async function startMfaSetup(user: User, c: Credential) {
  const secret = newTotpSecret();
  c.mfaPendingSecret = encryptSecret(secret);
  await save();
  const url = otpauthUrl(secret, account(user));
  return { secret, otpauthUrl: url, qr: await QRCode.toDataURL(url, { margin: 1, width: 220 }) };
}

/** ยืนยันรหัสจากแอปแล้วเปิด MFA → คืนรหัสสำรอง (แสดงครั้งเดียว) */
async function confirmMfaSetup(req: Request, user: User, c: Credential, code: unknown): Promise<string[] | null> {
  if (!c.mfaPendingSecret) return null;
  const step = verifyTotp(decryptSecret(c.mfaPendingSecret), code);
  if (step === null) return null;
  const codes = newRecoveryCodes();
  Object.assign(c, { mfaSecret: c.mfaPendingSecret, mfaPendingSecret: undefined, mfaLastStep: step, recoveryCodes: codes.map(sha256) });
  await save();
  audit({ userId: user.id, clinicId: user.clinicId, action: "MFA_ENABLE", ip: req.ip });
  return codes;
}

/** ตรวจรหัส MFA (6 หลัก หรือรหัสสำรอง — รหัสสำรองใช้แล้วหมดไป) · ไม่ save */
function checkMfa(c: Credential, code: unknown): "totp" | "recovery" | null {
  if (!c.mfaSecret) return null;
  const s = String(code ?? "").trim();
  if (/^\d{3}\s?\d{3}$/.test(s)) {
    const step = verifyTotp(decryptSecret(c.mfaSecret), s, c.mfaLastStep ?? -1);
    if (step === null) return null;
    c.mfaLastStep = step;
    return "totp";
  }
  const h = sha256(normalizeRecoveryCode(s));
  const i = c.recoveryCodes?.indexOf(h) ?? -1;
  if (i < 0) return null;
  c.recoveryCodes!.splice(i, 1);
  return "recovery";
}

async function setPassword(c: Credential, password: string) {
  c.passwordHash = await hashPassword(password);
  c.passwordChangedAt = nowIso();
  c.mustChangePassword = undefined;
  c.tokenVersion++;
}

export function registerAccountRoutes(app: Express) {
  // ---------- สาธารณะ (ก่อน requireAuth) ----------

  app.get("/api/auth/config", (_req, res) => {
    res.json({ demoMode: config.demoMode, signupEnabled: config.signup.enabled, trialDays: config.signup.trialDays });
  });

  app.post("/api/auth/login", byClinicCode, async (req, res) => {
    if (tooMany(req, res, "login", 30, 10 * 60_000)) return;
    const code = String(req.body?.clinicCode ?? "").trim().toUpperCase();
    const username = String(req.body?.username ?? "").trim().toLowerCase();
    const password = String(req.body?.password ?? "");
    const db = getDb();
    const clinic: Clinic | undefined = db.clinics.find((c) => c.code.toUpperCase() === code);
    const user = clinic && username ? db.users.find((u) => u.clinicId === clinic.id && u.username === username && u.active !== false) : undefined;
    const cred = user && db.credentials.find((c) => c.userId === user.id);
    if (cred && isLocked(cred)) return bad(res, 429, lockedMessage(cred), { code: "LOCKED" });
    const ok = await verifyPassword(password, cred?.passwordHash);
    if (!ok || !user || !cred) {
      if (user && cred?.passwordHash && (await recordFailure(user, cred, req, "password"))) return bad(res, 429, lockedMessage(cred), { code: "LOCKED" });
      return bad(res, 401, "รหัสคลินิก ชื่อผู้ใช้ หรือรหัสผ่านไม่ถูกต้อง");
    }
    cred.failedLogins = 0;
    await nextStep(req, res, user, cred, ["password"]);
  });

  app.post("/api/auth/mfa", byChallenge, async (req, res) => {
    if (tooMany(req, res, "mfa", 30, 10 * 60_000)) return;
    const ch = readChallenge(req, res);
    if (!ch) return;
    const how = checkMfa(ch.cred, req.body?.code);
    if (!how) {
      if (await recordFailure(ch.user, ch.cred, req, "mfa")) return bad(res, 429, lockedMessage(ch.cred), { code: "LOCKED" });
      return bad(res, 400, "รหัสไม่ถูกต้องหรือหมดอายุ ลองใช้รหัสล่าสุดในแอป");
    }
    if (how === "recovery") audit({ userId: ch.user.id, clinicId: ch.user.clinicId, action: "MFA_RECOVERY_USED", target: `left:${ch.cred.recoveryCodes?.length ?? 0}`, ip: req.ip });
    await nextStep(req, res, ch.user, ch.cred, [...ch.done, "mfa"], how === "recovery" ? { recoveryCodesLeft: ch.cred.recoveryCodes?.length ?? 0 } : {});
  });

  app.post("/api/auth/change-password", byChallenge, async (req, res) => {
    const ch = readChallenge(req, res);
    if (!ch) return;
    if (ch.cred.mfaSecret && !ch.done.includes("mfa")) return bad(res, 400, "ยืนยัน MFA ก่อน");
    const problem = passwordProblem(req.body?.newPassword, ch.user.username);
    if (problem) return bad(res, 400, problem, { field: "newPassword" });
    if (await verifyPassword(req.body.newPassword, ch.cred.passwordHash)) return bad(res, 400, "ต้องไม่ซ้ำกับรหัสชั่วคราว", { field: "newPassword" });
    await setPassword(ch.cred, req.body.newPassword);
    await save();
    audit({ userId: ch.user.id, clinicId: ch.user.clinicId, action: "PASSWORD_CHANGE", target: "first-login", ip: req.ip });
    await nextStep(req, res, ch.user, ch.cred, ch.done);
  });

  app.post("/api/auth/mfa-setup", byChallenge, async (req, res) => {
    const ch = readChallenge(req, res);
    if (!ch) return;
    if (ch.cred.mfaSecret) return bad(res, 409, "ตั้ง MFA ไว้แล้ว");
    res.json(await startMfaSetup(ch.user, ch.cred));
  });

  app.post("/api/auth/mfa-setup/confirm", byChallenge, async (req, res) => {
    if (tooMany(req, res, "mfa", 30, 10 * 60_000)) return;
    const ch = readChallenge(req, res);
    if (!ch) return;
    const codes = await confirmMfaSetup(req, ch.user, ch.cred, req.body?.code);
    if (!codes) return bad(res, 400, "รหัสไม่ถูกต้อง ตรวจว่าเวลาในโทรศัพท์ตรง แล้วใส่รหัสล่าสุด");
    await nextStep(req, res, ch.user, ch.cred, [...ch.done, "mfa"], { recoveryCodes: codes });
  });

  /** เจ้าของลืมรหัส → ส่งลิงก์ทางอีเมล · ตอบเหมือนกันทุกกรณี (ไม่บอกว่ามีบัญชีนี้หรือไม่) */
  app.post("/api/auth/forgot", byClinicCode, async (req, res) => {
    if (tooMany(req, res, "forgot", 5, 60 * 60_000)) return;
    const code = String(req.body?.clinicCode ?? "").trim().toUpperCase();
    const username = String(req.body?.username ?? "").trim().toLowerCase();
    const db = getDb();
    const clinic = db.clinics.find((c) => c.code.toUpperCase() === code);
    const user = clinic && db.users.find((u) => u.clinicId === clinic.id && u.username === username && u.active !== false);
    if (user && user.role === "owner" && user.email) {
      const token = crypto.randomBytes(32).toString("base64url");
      const now = Date.now();
      for (const r of db.passwordResets) if (r.userId === user.id && !r.usedAt) r.usedAt = nowIso(); // ลิงก์เก่าใช้ไม่ได้
      db.passwordResets.push({
        id: crypto.randomUUID(),
        clinicId: user.clinicId,
        userId: user.id,
        tokenHash: sha256(token),
        createdAt: new Date(now).toISOString(),
        expiresAt: new Date(now + RESET_MS).toISOString(),
      });
      await save();
      audit({ userId: user.id, clinicId: user.clinicId, action: "PASSWORD_RESET_REQUEST", ip: req.ip });
      const link = `${config.appUrl}/reset-password#token=${token}`;
      await sendMail(
        user.email,
        "ตั้งรหัสผ่านใหม่ — DBDenté",
        `เรียน ${user.name}\n\nมีคำขอตั้งรหัสผ่านใหม่สำหรับบัญชี ${username} ของ ${clinic!.name}\nเปิดลิงก์นี้ภายใน 30 นาที:\n${link}\n\nถ้าคุณไม่ได้ขอ ไม่ต้องทำอะไร รหัสผ่านเดิมยังใช้ได้ตามปกติ`,
      ).catch((e) => console.error("[mail] ส่งไม่สำเร็จ:", (e as Error).message));
    }
    res.json({ ok: true });
  });

  app.post("/api/auth/reset-password", byResetToken, async (req, res) => {
    if (tooMany(req, res, "reset", 20, 60 * 60_000)) return;
    const db = getDb();
    const r = db.passwordResets.find((x) => x.tokenHash === sha256(String(req.body?.token ?? "")));
    const user = r && db.users.find((u) => u.id === r.userId && u.active !== false);
    if (!r || !user || r.usedAt || Date.parse(r.expiresAt) < Date.now()) return bad(res, 400, "ลิงก์หมดอายุหรือใช้ไปแล้ว ขอลิงก์ใหม่อีกครั้ง", { code: "RESET_INVALID" });
    const problem = passwordProblem(req.body?.newPassword, user.username);
    if (problem) return bad(res, 400, problem, { field: "newPassword" });
    const c = credentialOf(user);
    await setPassword(c, req.body.newPassword);
    c.failedLogins = 0;
    c.lockedUntil = undefined;
    r.usedAt = nowIso();
    await save();
    audit({ userId: user.id, clinicId: user.clinicId, action: "PASSWORD_RESET", target: "email", ip: req.ip });
    res.json({ ok: true, clinicCode: clinicOf(user).code, username: user.username });
  });

  // ---------- โหมดเดโม: เลือกผู้ใช้โดยไม่ต้องใช้รหัสผ่าน ----------
  if (config.demoMode) {
    app.get("/api/auth/demo-users", async (_req, res, next) => {
      try {
        const all = [];
        for (const id of await allClinicIds()) all.push(...(await withClinic(id, () => getDb().users.filter((u) => u.active !== false).map(sessionUser))));
        res.json(all);
      } catch (e) {
        next(e);
      }
    });

    app.post("/api/auth/demo-login", clinicScope((req) => clinicIdOfUser(String(req.body?.userId ?? ""))), (req, res) => {
      const user = getDb().users.find((u) => u.id === req.body?.userId && u.active !== false);
      if (!user) return void res.status(404).json({ error: "ไม่พบผู้ใช้" });
      audit({ userId: user.id, clinicId: user.clinicId, action: "LOGIN", target: "demo", ip: req.ip });
      res.json({ token: signToken(user), user: sessionUser(user) });
    });
  }
}

/** บัญชีของตัวเอง (ต้องเข้าระบบแล้ว — ลงทะเบียนหลัง requireAuth) */
export function registerSelfRoutes(app: Express) {
  const me = (req: AuthedRequest) => req.user!;
  const needPassword = async (req: AuthedRequest, res: Response, c: Credential) => {
    if (await verifyPassword(String(req.body?.password ?? ""), c.passwordHash)) return true;
    bad(res, 400, "รหัสผ่านไม่ถูกต้อง", { field: "password" });
    return false;
  };

  app.get("/api/account", (req: AuthedRequest, res) => {
    const u = me(req);
    const c = getDb().credentials.find((x) => x.userId === u.id);
    res.json({
      user: sessionUser(u),
      clinicCode: clinicOf(u).code,
      hasPassword: Boolean(c?.passwordHash),
      passwordChangedAt: c?.passwordChangedAt,
      lastLoginAt: c?.lastLoginAt,
      mfaEnabled: Boolean(c?.mfaSecret),
      mfaRequired: mfaRequiredFor(u),
      recoveryCodesLeft: c?.recoveryCodes?.length ?? 0,
    });
  });

  app.post("/api/account/password", async (req: AuthedRequest, res) => {
    const u = me(req);
    const c = credentialOf(u);
    if (c.passwordHash && !(await verifyPassword(String(req.body?.currentPassword ?? ""), c.passwordHash)))
      return bad(res, 400, "รหัสผ่านปัจจุบันไม่ถูกต้อง", { field: "currentPassword" });
    const problem = passwordProblem(req.body?.newPassword, u.username);
    if (problem) return bad(res, 400, problem, { field: "newPassword" });
    await setPassword(c, req.body.newPassword);
    await save();
    audit({ userId: u.id, clinicId: u.clinicId, action: "PASSWORD_CHANGE", ip: req.ip });
    res.json({ token: signToken(u) }); // เครื่องนี้ใช้ต่อได้ เครื่องอื่นต้องเข้าระบบใหม่
  });

  app.post("/api/account/mfa/setup", async (req: AuthedRequest, res) => {
    const c = credentialOf(me(req));
    if (c.mfaSecret) return bad(res, 409, "เปิด MFA ไว้แล้ว");
    res.json(await startMfaSetup(me(req), c));
  });

  app.post("/api/account/mfa/confirm", async (req: AuthedRequest, res) => {
    const codes = await confirmMfaSetup(req, me(req), credentialOf(me(req)), req.body?.code);
    if (!codes) return bad(res, 400, "รหัสไม่ถูกต้อง ตรวจว่าเวลาในโทรศัพท์ตรง แล้วใส่รหัสล่าสุด", { field: "code" });
    res.json({ recoveryCodes: codes });
  });

  app.post("/api/account/mfa/disable", async (req: AuthedRequest, res) => {
    const u = me(req);
    if (mfaRequiredFor(u)) return bad(res, 409, u.role === "owner" ? "เจ้าของคลินิกต้องใช้ MFA เสมอ" : "เจ้าของคลินิกกำหนดให้บัญชีนี้ต้องใช้ MFA");
    const c = credentialOf(u);
    if (!(await needPassword(req, res, c))) return;
    Object.assign(c, { mfaSecret: undefined, mfaPendingSecret: undefined, recoveryCodes: undefined, mfaLastStep: undefined });
    await save();
    audit({ userId: u.id, clinicId: u.clinicId, action: "MFA_DISABLE", target: "self", ip: req.ip });
    res.json({ ok: true });
  });

  app.post("/api/account/recovery-codes", async (req: AuthedRequest, res) => {
    const u = me(req);
    const c = credentialOf(u);
    if (!c.mfaSecret) return bad(res, 409, "ยังไม่ได้เปิด MFA");
    if (!(await needPassword(req, res, c))) return;
    const codes = newRecoveryCodes();
    c.recoveryCodes = codes.map(sha256);
    await save();
    audit({ userId: u.id, clinicId: u.clinicId, action: "MFA_ENABLE", target: "new-recovery-codes", ip: req.ip });
    res.json({ recoveryCodes: codes });
  });

  /** ออกจากระบบทุกเครื่อง (เครื่องนี้ได้ token ใหม่) */
  app.post("/api/account/logout-all", async (req: AuthedRequest, res) => {
    const u = me(req);
    credentialOf(u).tokenVersion++;
    await save();
    audit({ userId: u.id, clinicId: u.clinicId, action: "LOGOUT_ALL", ip: req.ip });
    res.json({ token: signToken(u) });
  });
}
