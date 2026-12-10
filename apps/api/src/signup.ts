/**
 * คลินิกสมัครใช้งานเอง (DBDenté Cloud) — ทีม DBD ไม่ต้องสร้างให้
 *
 *   POST /api/signup         กรอกข้อมูลคลินิก + บัญชีเจ้าของ → ส่งลิงก์ยืนยันทางอีเมล (อายุ 24 ชม.)
 *   POST /api/signup/verify  เปิดลิงก์ → สร้างคลินิก (รหัสคลินิกสุ่ม) + เจ้าของ + ข้อมูลตั้งต้น → ทดลองใช้ TRIAL_DAYS วัน
 * เจ้าของเข้าระบบครั้งแรกด้วยรหัสผ่านที่ตั้งไว้ แล้วระบบบังคับตั้ง MFA (เหมือนเจ้าของคลินิกทุกคน)
 *
 * เปิดด้วย SIGNUP_ENABLED=true · ตอบเหมือนกันทุกกรณีตอนสมัคร (ไม่บอกว่าอีเมลนี้เคยสมัครหรือไม่)
 */
import crypto from "node:crypto";
import type { Express, Request, Response } from "express";
import { config } from "./config.js";
import type { Clinic, Signup, User } from "./domain.js";
import { sendMail } from "./mailer.js";
import { hashPassword, passwordProblem, rateLimit, sha256 } from "./security.js";
import { starterChairs, starterConsentTemplates, starterProcedures } from "./starter.js";
import { mainBranchId } from "./branches.js";
import { and, eq, gt, isNull, lt, sql } from "drizzle-orm";
import { signups } from "./db/schema.js";
import { audit, clinicIdByCode, fromRow, getDb, save, system, withClinic, withNewClinic } from "./store.js";

const DAY = 86_400_000;
const LINK_MS = DAY;
const PER_EMAIL_PER_DAY = 3;
const USERNAME = /^[a-z0-9][a-z0-9._-]{2,31}$/;
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
/** ไม่มี 0/O 1/I/L — อ่านออกเสียงทางโทรศัพท์ได้ไม่สับสน */
const CODE_CHARS = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";

const bad = (res: Response, status: number, error: string, field?: string, code?: string) => void res.status(status).json({ error, field, code });
const str = (v: unknown, max: number) => String(v ?? "").trim().replace(/\s+/g, " ").slice(0, max);
const short = () => crypto.randomUUID().slice(0, 8);

export async function newClinicCode(): Promise<string> {
  for (;;) {
    const bytes = crypto.randomBytes(6);
    const code = Array.from(bytes, (b) => CODE_CHARS[b % CODE_CHARS.length]).join("");
    if (!(await clinicIdByCode(code))) return code; // ชนกันพร้อมกันจริง ๆ → unique index ของ clinics.code กันไว้อีกชั้น
  }
}

const thaiDate = (iso: string) => new Date(iso).toLocaleDateString("th-TH", { timeZone: "Asia/Bangkok", day: "numeric", month: "long", year: "numeric" });

function parse(b: Record<string, unknown>): { ok: Omit<Signup, "id" | "passwordHash" | "tokenHash" | "createdAt" | "expiresAt" | "acceptedTermsAt" | "ip"> & { password: string } } | { error: string; field: string } {
  const clinicName = str(b.clinicName, 120);
  if (clinicName.length < 2) return { error: "กรอกชื่อคลินิก", field: "clinicName" };
  const ownerName = str(b.ownerName, 100);
  if (ownerName.length < 2) return { error: "กรอกชื่อเจ้าของคลินิก", field: "ownerName" };
  const email = str(b.email, 120).toLowerCase();
  if (!EMAIL.test(email)) return { error: "อีเมลไม่ถูกต้อง", field: "email" };
  const phone = String(b.phone ?? "").replace(/[\s-]/g, "");
  if (phone && !/^0\d{8,9}$/.test(phone)) return { error: "เบอร์โทรต้องเป็นตัวเลข 9–10 หลัก ขึ้นต้นด้วย 0", field: "phone" };
  const username = str(b.username, 32).toLowerCase();
  if (!USERNAME.test(username)) return { error: "ชื่อผู้ใช้ 3–32 ตัว ใช้ a-z 0-9 . _ - (ขึ้นต้นด้วยตัวอักษรหรือตัวเลข)", field: "username" };
  const problem = passwordProblem(b.password, username);
  if (problem) return { error: problem, field: "password" };
  if (b.acceptTerms !== true) return { error: "กรุณายอมรับเงื่อนไขการใช้งาน", field: "acceptTerms" };
  return { ok: { clinicName, ownerName, email, phone: phone || undefined, username, password: String(b.password) } };
}

/** สร้างคลินิกจากคำขอที่ยืนยันอีเมลแล้ว (ส่วนข้อมูลของคลินิกใหม่ ยังไม่ save) */
function clinicFor(su: Signup, now: Date, code: string): Clinic {
  return {
    id: `c-${crypto.randomUUID()}`,
    code,
    name: su.clinicName,
    phone: su.phone,
    status: "trial",
    trialEndsAt: new Date(now.getTime() + config.signup.trialDays * DAY).toISOString(),
    createdAt: now.toISOString(),
    selfSignup: true,
  };
}

/** ใส่เจ้าของ + ข้อมูลตั้งต้น ในบริบทของคลินิกใหม่ */
function fillClinic(clinic: Clinic, su: Signup, now: Date): User {
  const db = getDb();
  const iso = now.toISOString();
  const owner: User = { id: `u-${short()}`, clinicId: clinic.id, name: su.ownerName, role: "owner", username: su.username, email: su.email };
  db.users.push(owner);
  db.credentials.push({ userId: owner.id, clinicId: clinic.id, passwordHash: su.passwordHash, passwordChangedAt: iso, tokenVersion: 0 });
  db.procedures.push(...starterProcedures(clinic.id, () => `proc-${short()}`));
  db.consentTemplates.push(...starterConsentTemplates(clinic.id, () => `ct-${short()}`));
  db.chairs.push(...starterChairs(clinic.id, mainBranchId(clinic.id), () => `chair-${short()}`, iso));
  return owner;
}

// คำขอสมัครไม่อยู่ในคลินิกใด → SQL ตรง (งานระบบ)
const findSignup = async (tokenHash: string) => {
  const r = await system().select().from(signups).where(eq(signups.tokenHash, tokenHash)).limit(1);
  return r[0] ? fromRow<Signup>(r[0]) : undefined;
};

export function registerSignupRoutes(app: Express) {
  app.post("/api/signup", async (req: Request, res) => {
    if (!config.signup.enabled) return bad(res, 404, "ระบบนี้ไม่เปิดให้สมัครใช้งานเอง");
    const b = (req.body ?? {}) as Record<string, unknown>;
    const r = parse(b);
    if ("error" in r) return bad(res, 400, r.error, r.field);
    // นับเฉพาะคำขอที่กรอกครบ (พิมพ์ผิดแล้วแก้ ไม่ถูกล็อก)
    if (!rateLimit(`signup:${req.ip}`, 5, 60 * 60_000)) return bad(res, 429, "ลองหลายครั้งเกินไป กรุณารอสักครู่แล้วลองใหม่");
    const { password, ...info } = r.ok;
    // ช่องซ่อน (bot กรอก คนไม่เห็น) → ตอบเหมือนสำเร็จ แต่ไม่ทำอะไร
    if (str(b.website, 200)) return void res.json({ ok: true, email: info.email });

    const now = Date.now();
    const db = system();
    // ล้างคำขอที่หมดอายุและไม่ได้ใช้ (เกิน 7 วัน)
    await db.delete(signups).where(and(isNull(signups.usedAt), lt(signups.expiresAt, new Date(now - 7 * DAY).toISOString())));
    const [{ n: recent }] = await db
      .select({ n: sql<number>`count(*)::int` })
      .from(signups)
      .where(and(eq(signups.email, info.email), gt(signups.createdAt, new Date(now - DAY).toISOString())));
    if (recent >= PER_EMAIL_PER_DAY) return void res.json({ ok: true, email: info.email }); // กันการยิงอีเมลใส่คนอื่น

    const token = crypto.randomBytes(32).toString("base64url");
    const su: Signup = {
      id: crypto.randomUUID(),
      ...info,
      passwordHash: await hashPassword(password),
      tokenHash: sha256(token),
      createdAt: new Date(now).toISOString(),
      expiresAt: new Date(now + LINK_MS).toISOString(),
      acceptedTermsAt: new Date(now).toISOString(),
      ip: req.ip,
    };
    await db.insert(signups).values(su);
    const link = `${config.appUrl}/signup/verify#token=${token}`;
    await sendMail(
      su.email,
      "ยืนยันอีเมลเพื่อเปิดใช้งาน DBDenté",
      `เรียน ${su.ownerName}\n\nขอบคุณที่สมัครใช้งาน DBDenté สำหรับ ${su.clinicName}\nเปิดลิงก์นี้ภายใน 24 ชั่วโมง เพื่อยืนยันอีเมลและเปิดใช้งานคลินิก:\n${link}\n\nทดลองใช้ฟรี ${config.signup.trialDays} วัน\nถ้าคุณไม่ได้สมัคร ไม่ต้องทำอะไร ระบบจะลบคำขอนี้เอง`,
    ).catch((e) => console.error("[mail] ส่งไม่สำเร็จ:", (e as Error).message));
    res.json({ ok: true, email: su.email });
  });

  app.post("/api/signup/verify", async (req: Request, res) => {
    if (!config.signup.enabled) return bad(res, 404, "ระบบนี้ไม่เปิดให้สมัครใช้งานเอง");
    if (!rateLimit(`signup-verify:${req.ip}`, 30, 60 * 60_000)) return bad(res, 429, "ลองหลายครั้งเกินไป กรุณารอสักครู่แล้วลองใหม่");
    const su = await findSignup(sha256(String(req.body?.token ?? "")));
    if (!su) return bad(res, 400, "ลิงก์ไม่ถูกต้อง — เปิดลิงก์จากอีเมลอีกครั้ง หรือสมัครใหม่", undefined, "SIGNUP_INVALID");

    // เปิดลิงก์ซ้ำ (เช่น กดสองครั้ง) → แสดงรหัสคลินิกเดิม
    if (su.usedAt) {
      const clinic = su.clinicId ? await withClinic(su.clinicId, () => getDb().clinics[0]).catch(() => undefined) : undefined;
      if (!clinic) return bad(res, 400, "ลิงก์นี้ใช้ไปแล้ว", undefined, "SIGNUP_INVALID");
      return void res.json({ clinicCode: clinic.code, clinicName: clinic.name, username: su.username, trialEndsAt: clinic.trialEndsAt, already: true });
    }
    if (Date.parse(su.expiresAt) < Date.now()) return bad(res, 400, "ลิงก์หมดอายุแล้ว (24 ชั่วโมง) — กรุณาสมัครใหม่", undefined, "SIGNUP_EXPIRED");

    const now = new Date();
    // จองคำขอนี้ก่อน (กดยืนยันสองครั้งพร้อมกัน → สร้างคลินิกได้ครั้งเดียว)
    const claimed = await system()
      .update(signups)
      .set({ usedAt: now.toISOString() })
      .where(and(eq(signups.id, su.id), isNull(signups.usedAt)))
      .returning({ id: signups.id });
    if (!claimed.length) return bad(res, 409, "กำลังเปิดใช้งาน — รอสักครู่แล้วเปิดลิงก์อีกครั้ง", undefined, "SIGNUP_BUSY");
    const clinic = clinicFor(su, now, await newClinicCode());
    let owner: User;
    try {
      owner = await withNewClinic(clinic, async () => {
        const o = fillClinic(clinic, su, now);
        await save();
        return o;
      });
    } catch (e) {
      await system().update(signups).set({ usedAt: null }).where(eq(signups.id, su.id)); // ไม่สำเร็จ = ยังไม่ได้ใช้ลิงก์
      throw e;
    }
    // ไม่เก็บ hash ซ้ำไว้สองที่
    await system().update(signups).set({ clinicId: clinic.id, passwordHash: "" }).where(eq(signups.id, su.id));
    audit({ userId: owner.id, clinicId: clinic.id, action: "SIGNUP", target: `trial:${config.signup.trialDays}d`, ip: req.ip });

    const until = thaiDate(clinic.trialEndsAt!);
    void sendMail(
      su.email,
      `รหัสคลินิกของคุณ: ${clinic.code} — DBDenté`,
      `เรียน ${su.ownerName}\n\nเปิดใช้งาน ${clinic.name} เรียบร้อยแล้ว\n\nรหัสคลินิก: ${clinic.code}\nชื่อผู้ใช้: ${su.username}\nเข้าสู่ระบบ: ${config.appUrl}\n\nทดลองใช้ฟรีถึง ${until}\nเข้าระบบครั้งแรก ระบบจะให้ตั้งการยืนยันตัวตน 2 ขั้น (MFA) ด้วยแอป Authenticator ในโทรศัพท์\nพนักงานในคลินิกใช้รหัสคลินิกเดียวกันนี้ เพิ่มบัญชีพนักงานได้ที่เมนู ตั้งค่าคลินิก → ผู้ใช้และบทบาท`,
    ).catch((e) => console.error("[mail] ส่งไม่สำเร็จ:", (e as Error).message));
    if (config.signup.notifyEmail)
      void sendMail(
        config.signup.notifyEmail,
        `[DBDenté] คลินิกสมัครใหม่: ${clinic.name} (${clinic.code})`,
        `คลินิก: ${clinic.name}\nรหัส: ${clinic.code}\nเจ้าของ: ${su.ownerName} <${su.email}>${su.phone ? `\nโทร: ${su.phone}` : ""}\nทดลองใช้ถึง: ${until}`,
      ).catch((e) => console.error("[mail] ส่งไม่สำเร็จ:", (e as Error).message));

    res.json({ clinicCode: clinic.code, clinicName: clinic.name, username: su.username, trialEndsAt: clinic.trialEndsAt });
  });
}
