/**
 * เครื่องมือความปลอดภัยของการเข้าระบบ (ใช้ node:crypto ล้วน ไม่มี dependency เพิ่ม)
 * - รหัสผ่าน: scrypt + salt สุ่ม · เทียบแบบ timing-safe
 * - MFA: TOTP ตาม RFC 6238 (SHA-1, 6 หลัก, 30 วินาที) ใช้กับ Google Authenticator / Microsoft Authenticator ได้
 * - secret ของ MFA เข้ารหัส AES-256-GCM ก่อนเก็บลง DB
 */
import crypto from "node:crypto";
import { promisify } from "node:util";
import { config } from "./config.js";

const scrypt = promisify(crypto.scrypt) as (pw: string, salt: Buffer, len: number, opt: crypto.ScryptOptions) => Promise<Buffer>;
const N = 1 << 15;
const R = 8;
const P = 1;
const KEYLEN = 32;
const MAXMEM = 64 * 1024 * 1024;

export async function hashPassword(password: string) {
  const salt = crypto.randomBytes(16);
  const hash = await scrypt(password.normalize("NFC"), salt, KEYLEN, { N, r: R, p: P, maxmem: MAXMEM });
  return `scrypt$${N}$${R}$${P}$${salt.toString("base64")}$${hash.toString("base64")}`;
}

/** hash จำลองไว้ใช้ตอนไม่พบผู้ใช้ — ให้เวลาตอบเท่ากัน (กันเดาว่ามีชื่อผู้ใช้นี้หรือไม่) */
let dummy: Promise<string> | undefined;

export async function verifyPassword(password: string, stored: string | undefined) {
  const target = stored ?? (await (dummy ??= hashPassword("dbdente-dummy-password")));
  const [alg, n, r, p, salt, hash] = target.split("$");
  if (alg !== "scrypt") return false;
  const expected = Buffer.from(hash, "base64");
  const actual = await scrypt(password.normalize("NFC"), Buffer.from(salt, "base64"), expected.length, {
    N: Number(n),
    r: Number(r),
    p: Number(p),
    maxmem: MAXMEM,
  });
  return crypto.timingSafeEqual(actual, expected) && stored !== undefined;
}

const COMMON = new Set(["12345678", "123456789", "1234567890", "password", "password1", "qwertyui", "qwerty123", "11111111", "00000000", "abcd1234", "iloveyou", "dbdente1", "admin123", "87654321"]);

/** นโยบายรหัสผ่าน: อย่างน้อย 8 ตัว ไม่ใช่รหัสยอดนิยม ไม่ใช่ชื่อผู้ใช้ — คืนข้อความ error หรือ null */
export function passwordProblem(password: unknown, username?: string): string | null {
  if (typeof password !== "string" || password.length < 8) return "รหัสผ่านต้องยาวอย่างน้อย 8 ตัวอักษร";
  if (password.length > 128) return "รหัสผ่านยาวเกินไป";
  const lower = password.toLowerCase();
  if (COMMON.has(lower) || /^(.)\1+$/.test(password)) return "รหัสผ่านนี้เดาง่ายเกินไป";
  if (username && lower.includes(username.toLowerCase())) return "รหัสผ่านต้องไม่มีชื่อผู้ใช้อยู่ในนั้น";
  return null;
}

/** อักษรที่อ่านง่าย ไม่สับสน (ไม่มี 0/o, 1/l/i) */
const EASY = "abcdefghjkmnpqrstuvwxyz23456789";
const randomEasy = (n: number) => Array.from(crypto.randomBytes(n), (b) => EASY[b % EASY.length]).join("");

/** รหัสผ่านชั่วคราวที่เจ้าของบอกพนักงาน เช่น k7mp-4xq9-t2ab */
export const tempPassword = () => `${randomEasy(4)}-${randomEasy(4)}-${randomEasy(4)}`;

/** รหัสสำรอง MFA 10 ชุด เช่น 4xq9-t2ab (ใช้ได้ชุดละครั้ง) */
export const newRecoveryCodes = () => Array.from({ length: 10 }, () => `${randomEasy(4)}-${randomEasy(4)}`);
export const sha256 = (s: string) => crypto.createHash("sha256").update(s).digest("hex");
export const normalizeRecoveryCode = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, "").replace(/^(.{4})(.{4})$/, "$1-$2");

// ---------- เข้ารหัส secret ----------
const key = () => crypto.createHash("sha256").update(`dbdente-mfa:${config.authSecretKey}`).digest();

export function encryptSecret(plain: string) {
  const iv = crypto.randomBytes(12);
  const c = crypto.createCipheriv("aes-256-gcm", key(), iv);
  const ct = Buffer.concat([c.update(plain, "utf8"), c.final()]);
  return `v1:${iv.toString("base64")}:${c.getAuthTag().toString("base64")}:${ct.toString("base64")}`;
}

export function decryptSecret(stored: string) {
  const [v, iv, tag, ct] = stored.split(":");
  if (v !== "v1") throw new Error("unknown secret format");
  const d = crypto.createDecipheriv("aes-256-gcm", key(), Buffer.from(iv, "base64"));
  d.setAuthTag(Buffer.from(tag, "base64"));
  return Buffer.concat([d.update(Buffer.from(ct, "base64")), d.final()]).toString("utf8");
}

// ---------- TOTP (RFC 6238) ----------
const B32 = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";

function base32Encode(buf: Buffer) {
  let bits = 0;
  let value = 0;
  let out = "";
  for (const byte of buf) {
    value = (value << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      out += B32[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  if (bits > 0) out += B32[(value << (5 - bits)) & 31];
  return out;
}

function base32Decode(s: string) {
  let bits = 0;
  let value = 0;
  const out: number[] = [];
  for (const ch of s.replace(/=+$/, "").toUpperCase()) {
    const i = B32.indexOf(ch);
    if (i < 0) continue;
    value = (value << 5) | i;
    bits += 5;
    if (bits >= 8) {
      out.push((value >>> (bits - 8)) & 255);
      bits -= 8;
    }
  }
  return Buffer.from(out);
}

export const newTotpSecret = () => base32Encode(crypto.randomBytes(20));

const STEP = 30;
export const currentStep = (now = Date.now()) => Math.floor(now / 1000 / STEP);

export function totpAt(secret: string, step: number) {
  const msg = Buffer.alloc(8);
  msg.writeBigUInt64BE(BigInt(step));
  const h = crypto.createHmac("sha1", base32Decode(secret)).update(msg).digest();
  const o = h[h.length - 1] & 15;
  const code = (h.readUInt32BE(o) & 0x7fffffff) % 1_000_000;
  return code.toString().padStart(6, "0");
}

/**
 * ตรวจรหัส 6 หลัก (ยอมเวลาคลาดเคลื่อน ±1 ช่วง = ±30 วินาที)
 * คืนเลขช่วงเวลาที่ตรง (ต้องมากกว่า lastStep — กันใช้รหัสเดิมซ้ำ) หรือ null
 */
export function verifyTotp(secret: string, code: unknown, lastStep = -1): number | null {
  const c = String(code ?? "").replace(/\s/g, "");
  if (!/^\d{6}$/.test(c)) return null;
  const now = currentStep();
  for (const step of [now - 1, now, now + 1]) {
    if (step <= lastStep) continue;
    const expected = totpAt(secret, step);
    if (crypto.timingSafeEqual(Buffer.from(expected), Buffer.from(c))) return step;
  }
  return null;
}

export function otpauthUrl(secret: string, account: string) {
  const issuer = "DBDenté";
  return `otpauth://totp/${encodeURIComponent(`${issuer}:${account}`)}?secret=${secret}&issuer=${encodeURIComponent(issuer)}&algorithm=SHA1&digits=6&period=${STEP}`;
}

// ---------- จำกัดจำนวนครั้งต่อ IP ----------
const hits = new Map<string, { n: number; reset: number }>();

/** true = ยังไม่เกินกำหนด · ใช้กับ login / MFA / ลืมรหัสผ่าน */
export function rateLimit(key: string, max: number, windowMs: number) {
  const now = Date.now();
  const h = hits.get(key);
  if (!h || h.reset < now) {
    hits.set(key, { n: 1, reset: now + windowMs });
    if (hits.size > 10_000) for (const [k, v] of hits) if (v.reset < now) hits.delete(k);
    return true;
  }
  h.n++;
  return h.n <= max;
}
