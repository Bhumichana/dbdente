/**
 * LINE OA ของคลินิก (Messaging API)
 *
 * - เจ้าของใส่ Channel secret + Channel access token ในหน้าตั้งค่า → ตรวจกับ LINE (bot info) แล้วเก็บ token แบบเข้ารหัส
 * - ผูกบัญชี: เคาน์เตอร์ขอรหัส 6 หลัก (อายุ 30 นาที) → QR เปิดแชท OA พร้อมข้อความ "ผูกบัญชี 123456"
 *   ผู้ป่วยกดส่ง → webhook จับคู่รหัส → บันทึก lineUserId ในแฟ้ม (การผูกนับเป็นความยินยอมรับข้อความ)
 *   พิมพ์ "ยกเลิก" หรือบล็อก OA → ยกเลิกการผูก
 * - ข้อความ: ยืนยันนัด · เลื่อน/ยกเลิกนัด · เตือนนัดวันพรุ่งนี้ (ตามเวลาที่ตั้ง) · ลิงก์ใบเสร็จหลังชำระ
 * - ส่งไม่สำเร็จไม่ทำให้งานหลักล้ม (บันทึกใน audit log เป็น LINE_SEND :fail)
 *
 * ข้อจำกัด: รหัสผูกบัญชีเก็บในหน่วยความจำ (รีสตาร์ท API แล้วต้องขอรหัสใหม่ · ใช้กับ API เครื่องเดียว)
 */
import crypto from "node:crypto";
import { branchHeader, branchesOfClinic } from "./branches.js";
import type { Express, Request, Response } from "express";
import QRCode from "qrcode";
import { requireRole, type AuthedRequest } from "./auth.js";
import { config } from "./config.js";
import type { Appointment, Clinic, Invoice, LineChannel, Patient } from "./domain.js";
import { notify } from "./realtime.js";
import { decryptSecret, encryptSecret, rateLimit } from "./security.js";
import { audit, clinicScope, getDb, lineChannelRows, save, withClinic } from "./store.js";

const TZ = "Asia/Bangkok";
const LINK_TTL_MS = 30 * 60_000;
/** ส่งเตือนนัดได้ถึงกี่โมง (เลยแล้วไม่ส่ง — ไม่รบกวนตอนกลางคืน) */
const REMINDER_UNTIL = "20:00";
const DEFAULT_NOTIFY: LineChannel["notify"] = { reminder: true, confirm: true, change: true, receipt: true };

const bad = (res: Response, status: number, error: string) => void res.status(status).json({ error });
const ctx = (req: AuthedRequest) => ({ userId: req.user!.id, clinicId: req.user!.clinicId, ip: req.ip });
const localNow = () => new Date().toLocaleString("sv-SE", { timeZone: TZ }).slice(0, 16).replace(" ", "T");
const addDays = (d: string, n: number) => {
  const x = new Date(`${d}T00:00:00Z`);
  x.setUTCDate(x.getUTCDate() + n);
  return x.toISOString().slice(0, 10);
};

// ---------- LINE API ----------

export const channelOf = (clinicId: string) => getDb().lineChannels.find((c) => c.clinicId === clinicId);

async function lineApi<T>(token: string, path: string, body?: unknown): Promise<T> {
  const r = await fetch(`${config.lineApiBase}${path}`, {
    method: body === undefined ? "GET" : "POST",
    headers: { Authorization: `Bearer ${token}`, ...(body === undefined ? {} : { "Content-Type": "application/json" }) },
    body: body === undefined ? undefined : JSON.stringify(body),
    signal: AbortSignal.timeout(10_000),
  });
  const text = await r.text();
  if (!r.ok) {
    let msg = text.slice(0, 200);
    try {
      msg = (JSON.parse(text) as { message?: string }).message ?? msg;
    } catch {
      /* ไม่ใช่ JSON */
    }
    throw new Error(`LINE ${r.status}: ${msg}`);
  }
  return (text ? JSON.parse(text) : {}) as T;
}

type BotInfo = { userId: string; basicId: string; displayName: string; pictureUrl?: string };
const botInfo = (token: string) => lineApi<BotInfo>(token, "/v2/bot/info");

type Message = { type: "text"; text: string };
const text = (t: string): Message => ({ type: "text", text: t.slice(0, 5000) });

async function push(ch: LineChannel, to: string, messages: Message[]) {
  await lineApi(decryptSecret(ch.accessToken), "/v2/bot/message/push", { to, messages });
}
async function reply(ch: LineChannel, replyToken: string, messages: Message[]) {
  await lineApi(decryptSecret(ch.accessToken), "/v2/bot/message/reply", { replyToken, messages }).catch((e: Error) =>
    console.warn(`[line] ตอบกลับไม่สำเร็จ: ${e.message}`),
  );
}

export function verifySignature(secret: string, raw: Buffer, signature: string | undefined) {
  if (!signature) return false;
  const expected = crypto.createHmac("sha256", secret).update(raw).digest();
  const got = Buffer.from(signature, "base64");
  return got.length === expected.length && crypto.timingSafeEqual(got, expected);
}

// ---------- ข้อความ ----------

const TITLE = /^(ด\.ช\.|ด\.ญ\.|เด็กชาย|เด็กหญิง|นางสาว|น\.ส\.|นาง|นาย|ทพญ?\.|Mr\.?|Mrs\.?|Ms\.?|Miss)\s*/i;
const firstName = (full: string) => full.trim().replace(TITLE, "").split(/\s+/)[0] || full;
const thaiDay = (d: string) =>
  new Date(`${d}T00:00:00Z`).toLocaleDateString("th-TH", { weekday: "long", day: "numeric", month: "long", year: "numeric", timeZone: "UTC" });

/** ชื่อคลินิกในข้อความ: มีหลายสาขา → ต่อท้ายชื่อสาขา */
function titleOf(clinic: Clinic, branchId: string) {
  const multi = branchesOfClinic(clinic.id).filter((b) => b.active !== false).length > 1;
  return multi ? `${clinic.name} (${branchHeader(clinic, branchId).branchName})` : clinic.name;
}

function apptLines(a: Appointment, clinic: Clinic) {
  const dentist = getDb().users.find((u) => u.id === a.dentistId)?.name;
  const phone = branchHeader(clinic, a.branchId).phone;
  return [
    `📅 ${thaiDay(a.start.slice(0, 10))}`,
    `⏰ ${a.start.slice(11, 16)} น.`,
    `🦷 ${a.procedure}`,
    dentist ? `👨‍⚕️ ${dentist}` : "",
    "",
    phone ? `หากต้องการเลื่อนนัด โทร ${phone}` : "หากต้องการเลื่อนนัด กรุณาติดต่อคลินิก",
  ].filter((l, i, arr) => l || arr[i - 1]);
}

export type ApptEvent = "created" | "moved" | "cancelled" | "reminder";
const HEAD: Record<ApptEvent, string> = {
  created: "✅ ยืนยันนัดหมาย",
  moved: "🔄 เปลี่ยนแปลงนัดหมาย",
  cancelled: "❌ ยกเลิกนัดหมาย",
  reminder: "🔔 แจ้งเตือนนัดหมายพรุ่งนี้",
};

export function appointmentMessage(kind: ApptEvent, a: Appointment, p: Patient, clinic: Clinic) {
  const hi = `คุณ${firstName(p.fullName)}`;
  const title = titleOf(clinic, a.branchId);
  const phone = branchHeader(clinic, a.branchId).phone;
  if (kind === "cancelled") {
    return [
      `${HEAD.cancelled}\n${title}`,
      "",
      `${hi} นัดวัน${thaiDay(a.start.slice(0, 10))} เวลา ${a.start.slice(11, 16)} น. (${a.procedure}) ถูกยกเลิกแล้ว`,
      "",
      phone ? `ต้องการนัดใหม่ โทร ${phone}` : "ต้องการนัดใหม่ กรุณาติดต่อคลินิก",
    ].join("\n");
  }
  const lead = { created: `${hi} มีนัดที่คลินิกตามนี้`, moved: `${hi} นัดของคุณเปลี่ยนเป็น`, reminder: `${hi} มีนัดพรุ่งนี้` }[kind];
  return [`${HEAD[kind]}\n${title}`, "", lead, ...apptLines(a, clinic)].join("\n");
}

// ---------- ส่งตามเหตุการณ์ ----------

function logSend(clinicId: string, patientId: string, target: string, ok: boolean, userId = "system") {
  audit({ userId, clinicId, patientId, action: "LINE_SEND", target: `${target}${ok ? "" : ":fail"}` });
}

/**
 * เรียกหลังสร้าง/แก้/ยกเลิกนัด (ก่อน save) — ตัดสินใจและจองสถานะ "เตือนแล้ว" ทันที แล้วส่งเบื้องหลัง
 * นัดที่อยู่ภายในวันพรุ่งนี้: ข้อความยืนยัน/เลื่อนนับเป็นการเตือนแล้ว (ไม่ส่งซ้ำตอนรอบเตือน)
 */
export function lineAfterAppointment(a: Appointment, kind: Exclude<ApptEvent, "reminder">, userId: string) {
  const ch = channelOf(a.clinicId);
  if (!ch) return;
  if (kind === "created" ? !ch.notify.confirm : !ch.notify.change) return;
  const db = getDb();
  const p = db.patients.find((x) => x.id === a.patientId);
  const clinic = db.clinics.find((c) => c.id === a.clinicId);
  if (!p?.lineUserId || !clinic) return;
  const now = localNow();
  if (a.start < now) return; // นัดที่ผ่านไปแล้ว ไม่แจ้ง
  const tomorrow = addDays(now.slice(0, 10), 1);
  const prev = a.lineRemindedAt;
  if (kind === "moved") a.lineRemindedAt = undefined; // ย้ายวัน → เตือนใหม่ตามวันใหม่
  if (kind !== "cancelled" && a.start.slice(0, 10) <= tomorrow) a.lineRemindedAt = new Date().toISOString();
  const msg = appointmentMessage(kind, a, p, clinic);
  const to = p.lineUserId;
  void push(ch, to, [text(msg)])
    .then(() => logSend(a.clinicId, p.id, `${kind}:${a.id}`, true, userId))
    .catch((e: Error) => {
      console.warn(`[line] ส่ง${HEAD[kind]}ไม่สำเร็จ: ${e.message}`);
      logSend(a.clinicId, p.id, `${kind}:${a.id}`, false, userId);
      if (a.lineRemindedAt !== prev && kind !== "cancelled") {
        a.lineRemindedAt = prev;
        void save().catch(() => undefined);
      }
    });
}

/** ลิงก์ใบเสร็จสาธารณะ: เดาไม่ได้ (HMAC) · ไม่ต้องเข้าระบบ */
export const receiptSig = (clinicId: string, invoiceId: string) =>
  crypto.createHmac("sha256", config.authSecretKey).update(`receipt:${clinicId}:${invoiceId}`).digest("base64url").slice(0, 32);
export const receiptUrl = (inv: Invoice) => `${config.appUrl}/r/${inv.clinicId}/${inv.id}/${receiptSig(inv.clinicId, inv.id)}`;

export function lineAfterPayment(inv: Invoice, userId: string) {
  const ch = channelOf(inv.clinicId);
  if (!ch?.notify.receipt || !inv.receiptNo) return;
  const db = getDb();
  const p = db.patients.find((x) => x.id === inv.patientId);
  const clinic = db.clinics.find((c) => c.id === inv.clinicId);
  if (!p?.lineUserId || !clinic) return;
  const amount = (inv.total / 100).toLocaleString("th-TH", { minimumFractionDigits: 2 });
  const msg = [
    `🧾 ใบเสร็จรับเงิน\n${titleOf(clinic, inv.branchId)}`,
    "",
    `คุณ${firstName(p.fullName)} ชำระเงินเรียบร้อยแล้ว ขอบคุณค่ะ`,
    `เลขที่ ${inv.receiptNo}`,
    `ยอดชำระ ${amount} บาท`,
    "",
    `ดู/บันทึกใบเสร็จ: ${receiptUrl(inv)}`,
  ].join("\n");
  void push(ch, p.lineUserId, [text(msg)])
    .then(() => logSend(inv.clinicId, p.id, `receipt:${inv.receiptNo}`, true, userId))
    .catch((e: Error) => {
      console.warn(`[line] ส่งใบเสร็จไม่สำเร็จ: ${e.message}`);
      logSend(inv.clinicId, p.id, `receipt:${inv.receiptNo}`, false, userId);
    });
}

// ---------- เตือนนัดวันพรุ่งนี้ ----------

/** ส่งเตือนนัดของวันพรุ่งนี้ที่ยังไม่ได้เตือน (เรียกภายใน withClinic) → จำนวนที่ส่ง/ล้มเหลว */
export async function sendDueReminders(clinicId: string) {
  const ch = channelOf(clinicId);
  const db = getDb();
  const clinic = db.clinics.find((c) => c.id === clinicId);
  if (!ch?.notify.reminder || !clinic) return { sent: 0, failed: 0 };
  const tomorrow = addDays(localNow().slice(0, 10), 1);
  const due = db.appointments.filter((a) => a.clinicId === clinicId && a.status === "booked" && !a.lineRemindedAt && a.start.startsWith(tomorrow));
  let sent = 0;
  let failed = 0;
  for (const a of due) {
    const p = db.patients.find((x) => x.id === a.patientId);
    if (!p?.lineUserId) continue;
    try {
      await push(ch, p.lineUserId, [text(appointmentMessage("reminder", a, p, clinic))]);
      a.lineRemindedAt = new Date().toISOString();
      logSend(clinicId, p.id, `reminder:${a.id}`, true);
      sent++;
    } catch (e) {
      console.warn(`[line] เตือนนัดไม่สำเร็จ: ${(e as Error).message}`);
      logSend(clinicId, p.id, `reminder:${a.id}`, false);
      failed++;
    }
  }
  if (sent) await save();
  return { sent, failed };
}

/** วนทุก 5 นาที: คลินิกที่เปิดเตือนนัด และอยู่ในช่วงเวลาส่ง (เวลาที่ตั้ง – 20:00) → ส่งเตือน · วันละครั้งต่อคลินิกถ้าส่งครบ */
export function startLineScheduler() {
  const done = new Set<string>();
  const tick = async () => {
    const now = localNow();
    const hm = now.slice(11, 16);
    let rows: Awaited<ReturnType<typeof lineChannelRows>>;
    try {
      rows = await lineChannelRows();
    } catch (e) {
      return console.warn(`[line] อ่านรายการ LINE OA ไม่ได้: ${(e as Error).message}`);
    }
    for (const r of rows) {
      const key = `${r.clinicId}:${now.slice(0, 10)}`;
      if (!r.notify?.reminder || done.has(key) || hm < r.reminderTime || hm >= REMINDER_UNTIL) continue;
      try {
        const res = await withClinic(r.clinicId, () => sendDueReminders(r.clinicId));
        if (res.sent) console.log(`[line] เตือนนัด ${r.clinicId}: ส่ง ${res.sent}${res.failed ? ` · ล้มเหลว ${res.failed}` : ""}`);
        if (!res.failed) done.add(key); // ล้มเหลวบางราย → ลองใหม่รอบถัดไป
      } catch (e) {
        console.warn(`[line] เตือนนัด ${r.clinicId} ไม่สำเร็จ: ${(e as Error).message}`);
      }
    }
  };
  setInterval(() => void tick(), 5 * 60_000).unref();
  setTimeout(() => void tick(), 30_000).unref();
}

// ---------- ผูกบัญชี ----------

const links = new Map<string, { clinicId: string; patientId: string; expires: number }>();
function newLinkCode(clinicId: string, patientId: string) {
  const now = Date.now();
  for (const [k, v] of links) if (v.expires < now || (v.clinicId === clinicId && v.patientId === patientId)) links.delete(k);
  let code: string;
  do code = String(crypto.randomInt(0, 1_000_000)).padStart(6, "0");
  while (links.has(code));
  links.set(code, { clinicId, patientId, expires: now + LINK_TTL_MS });
  return { code, expiresAt: new Date(now + LINK_TTL_MS).toISOString() };
}

const STOP = /^(ยกเลิก|เลิกรับ|หยุด|stop|unsubscribe)$/i;

interface LineEvent {
  type: string;
  replyToken?: string;
  source?: { type: string; userId?: string };
  message?: { type: string; text?: string };
}

async function handleEvent(ch: LineChannel, ev: LineEvent) {
  const userId = ev.source?.type === "user" ? ev.source.userId : undefined;
  if (!userId) return;
  const db = getDb();
  const clinic = db.clinics.find((c) => c.id === ch.clinicId)!;
  const linked = () => db.patients.filter((p) => p.clinicId === ch.clinicId && p.lineUserId === userId);
  const unlinkAll = () => {
    const list = linked();
    for (const p of list) {
      p.lineUserId = undefined;
      p.lineLinkedAt = undefined;
      audit({ userId: "system", clinicId: ch.clinicId, patientId: p.id, action: "LINE_UNLINK", target: ev.type === "unfollow" ? "blocked" : "patient" });
      notify(ch.clinicId, { type: "line:changed", patientId: p.id });
    }
    return list;
  };

  if (ev.type === "unfollow") {
    if (unlinkAll().length) await save();
    return;
  }
  if (ev.type !== "message" || ev.message?.type !== "text") return;
  const msg = (ev.message.text ?? "").trim();

  if (STOP.test(msg)) {
    const list = unlinkAll();
    if (list.length) await save();
    if (ev.replyToken)
      await reply(ch, ev.replyToken, [
        text(list.length ? `ยกเลิกการรับแจ้งเตือนจาก ${clinic.name} แล้ว\nต้องการรับอีกครั้ง ขอ QR ใหม่ที่เคาน์เตอร์ได้เลย` : "บัญชี LINE นี้ยังไม่ได้ผูกกับแฟ้มผู้ป่วยของคลินิก"),
      ]);
    return;
  }

  const code = msg.match(/(?:^|\D)(\d{6})(?:\D|$)/)?.[1];
  if (!code) return; // ข้อความทั่วไป — ให้เจ้าหน้าที่ตอบเองใน LINE OA Manager
  if (!rateLimit(`line-link:${ch.clinicId}:${userId}`, 10, 10 * 60_000)) return;
  const l = links.get(code);
  const p = l && l.clinicId === ch.clinicId && l.expires > Date.now() ? db.patients.find((x) => x.id === l.patientId && x.clinicId === ch.clinicId) : undefined;
  if (!p) {
    if (ev.replyToken) await reply(ch, ev.replyToken, [text("รหัสไม่ถูกต้องหรือหมดอายุแล้ว กรุณาขอ QR ใหม่ที่เคาน์เตอร์")]);
    return;
  }
  links.delete(code);
  p.lineUserId = userId;
  p.lineLinkedAt = new Date().toISOString();
  await save();
  audit({ userId: "system", clinicId: ch.clinicId, patientId: p.id, action: "LINE_LINK", target: p.hn });
  notify(ch.clinicId, { type: "line:changed", patientId: p.id });
  const on = [ch.notify.confirm && "ยืนยันนัด", ch.notify.reminder && "เตือนก่อนวันนัด", ch.notify.change && "แจ้งเลื่อน/ยกเลิกนัด", ch.notify.receipt && "ใบเสร็จ"].filter(Boolean);
  if (ev.replyToken)
    await reply(ch, ev.replyToken, [
      text(
        [
          `ผูกบัญชีสำเร็จ ✅`,
          `คุณ${firstName(p.fullName)} (${p.hn}) จะได้รับข้อความจาก ${clinic.name} ทาง LINE นี้`,
          on.length ? `• ${on.join("\n• ")}` : "",
          "",
          `พิมพ์ "ยกเลิก" เมื่อต้องการหยุดรับข้อความ`,
        ]
          .filter((x, i) => x || i > 2)
          .join("\n"),
      ),
    ]);
}

// ---------- routes ----------

type RawRequest = Request & { rawBody?: Buffer };

/** webhook + ใบเสร็จสาธารณะ — ลงทะเบียนก่อน requireAuth */
export function registerLinePublicRoutes(app: Express, invoiceDetail: (inv: Invoice) => unknown) {
  // คลินิกที่ตั้ง LINE ไว้ (กันคนยิง URL สุ่มให้โหลดคลินิกขึ้นหน่วยความจำ) · cache 1 นาที
  let known = { at: 0, ids: new Set<string>() };
  const hasLine = async (id: string) => {
    if (Date.now() - known.at > 60_000 || !known.ids.has(id)) known = { at: Date.now(), ids: new Set((await lineChannelRows()).map((r) => r.clinicId)) };
    return known.ids.has(id);
  };
  const byLineClinic = clinicScope(async (req) => ((await hasLine(String(req.params.clinicId))) ? String(req.params.clinicId) : undefined));

  app.post("/api/line/webhook/:clinicId", byLineClinic, async (req: RawRequest, res) => {
    const ch = getDb().lineChannels.find((c) => c.clinicId === req.params.clinicId);
    if (!ch) return bad(res, 404, "not found");
    if (!req.rawBody || !verifySignature(ch.channelSecret, req.rawBody, req.get("x-line-signature"))) return bad(res, 401, "bad signature");
    const events = (req.body?.events ?? []) as LineEvent[];
    res.json({ ok: true }); // LINE ต้องการคำตอบเร็ว — ประมวลผลต่อหลังตอบ
    for (const ev of events) await handleEvent(ch, ev).catch((e: Error) => console.warn(`[line] webhook: ${e.message}`));
  });

  const byReceipt = clinicScope((req) => {
    const { clinicId, invoiceId, sig } = req.params as Record<string, string>;
    const expected = receiptSig(clinicId, invoiceId);
    return sig.length === expected.length && crypto.timingSafeEqual(Buffer.from(sig), Buffer.from(expected)) ? clinicId : undefined;
  });
  app.get("/api/public/receipts/:clinicId/:invoiceId/:sig", byReceipt, (req, res) => {
    if (!rateLimit(`receipt:${req.ip}`, 60, 10 * 60_000)) return bad(res, 429, "เรียกดูบ่อยเกินไป กรุณารอสักครู่");
    const inv = getDb().invoices.find((i) => i.id === req.params.invoiceId && i.clinicId === req.params.clinicId);
    if (!inv?.receiptNo) return bad(res, 404, "ไม่พบใบเสร็จ หรือลิงก์ไม่ถูกต้อง");
    audit({ userId: "line", clinicId: inv.clinicId, patientId: inv.patientId, action: "VIEW_RECEIPT", target: `${inv.receiptNo}:line`, ip: req.ip });
    res.json(invoiceDetail(inv));
  });
}

const settingsView = (clinicId: string) => {
  const ch = channelOf(clinicId);
  const db = getDb();
  return {
    connected: !!ch,
    webhookUrl: `${config.appUrl}/api/line/webhook/${clinicId}`,
    basicId: ch?.basicId,
    displayName: ch?.displayName,
    pictureUrl: ch?.pictureUrl,
    reminderTime: ch?.reminderTime ?? "10:00",
    notify: ch?.notify ?? DEFAULT_NOTIFY,
    linkedPatients: db.patients.filter((p) => p.clinicId === clinicId && p.lineUserId).length,
    updatedAt: ch?.updatedAt,
  };
};

export function registerLineRoutes(app: Express) {
  const owner = requireRole("owner");
  const front = requireRole("owner", "receptionist", "assistant", "dentist");

  app.get("/api/settings/line", owner, (req: AuthedRequest, res) => res.json(settingsView(req.user!.clinicId)));

  app.put("/api/settings/line", owner, async (req: AuthedRequest, res) => {
    const cid = req.user!.clinicId;
    const db = getDb();
    const cur = channelOf(cid);
    const b = (req.body ?? {}) as Record<string, unknown>;
    const secret = typeof b.channelSecret === "string" ? b.channelSecret.trim() : "";
    const token = typeof b.accessToken === "string" ? b.accessToken.trim() : "";
    if (!cur && (!secret || !token)) return bad(res, 400, "ใส่ Channel secret และ Channel access token");
    if (secret && !/^[0-9a-f]{32}$/i.test(secret)) return bad(res, 400, "Channel secret ต้องเป็นตัวอักษร 0-9 a-f 32 ตัว");
    const reminderTime = typeof b.reminderTime === "string" ? b.reminderTime : (cur?.reminderTime ?? "10:00");
    if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(reminderTime) || reminderTime < "06:00" || reminderTime >= REMINDER_UNTIL)
      return bad(res, 400, `เวลาเตือนนัดต้องอยู่ระหว่าง 06:00–${REMINDER_UNTIL}`);
    const n = (b.notify ?? {}) as Record<string, unknown>;
    const base = cur?.notify ?? DEFAULT_NOTIFY;
    const notifyOpts = Object.fromEntries((Object.keys(DEFAULT_NOTIFY) as (keyof typeof DEFAULT_NOTIFY)[]).map((k) => [k, typeof n[k] === "boolean" ? n[k] : base[k]])) as LineChannel["notify"];

    let info: BotInfo | undefined;
    if (token) {
      try {
        info = await botInfo(token);
      } catch (e) {
        return bad(res, 400, `ตรวจ Channel access token ไม่ผ่าน — ${(e as Error).message}`);
      }
    }
    const next: LineChannel = {
      clinicId: cid,
      channelSecret: secret || cur!.channelSecret,
      accessToken: token ? encryptSecret(token) : cur!.accessToken,
      botUserId: info?.userId ?? cur?.botUserId,
      basicId: info?.basicId ?? cur?.basicId,
      displayName: info?.displayName ?? cur?.displayName,
      pictureUrl: info ? info.pictureUrl : cur?.pictureUrl,
      reminderTime,
      notify: notifyOpts,
      updatedAt: new Date().toISOString(),
      updatedBy: req.user!.id,
    };
    db.lineChannels = [...db.lineChannels.filter((c) => c.clinicId !== cid), next];
    await save();
    audit({ ...ctx(req), action: "LINE_CONFIG", target: token || secret ? `connect:${next.basicId ?? ""}` : "options" });
    res.json(settingsView(cid));
  });

  app.delete("/api/settings/line", owner, async (req: AuthedRequest, res) => {
    const db = getDb();
    db.lineChannels = db.lineChannels.filter((c) => c.clinicId !== req.user!.clinicId);
    await save();
    audit({ ...ctx(req), action: "LINE_CONFIG", target: "disconnect" });
    res.json(settingsView(req.user!.clinicId));
  });

  /** ส่งเตือนนัดของวันพรุ่งนี้ที่ยังไม่ได้เตือนทันที (ไม่ต้องรอเวลาที่ตั้ง) */
  app.post("/api/settings/line/remind-now", owner, async (req: AuthedRequest, res) => {
    const ch = channelOf(req.user!.clinicId);
    if (!ch) return bad(res, 409, "ยังไม่ได้เชื่อม LINE OA");
    if (!ch.notify.reminder) return bad(res, 409, "ปิดการเตือนนัดอยู่");
    const r = await sendDueReminders(req.user!.clinicId);
    audit({ ...ctx(req), action: "LINE_CONFIG", target: `remind-now:${r.sent}:${r.failed}` });
    res.json(r);
  });

  /** รหัส + QR ผูกบัญชี (อายุ 30 นาที) */
  app.post("/api/patients/:patientId/line/link", requireRole("owner", "receptionist", "assistant"), async (req: AuthedRequest, res) => {
    const cid = req.user!.clinicId;
    const p = getDb().patients.find((x) => x.id === req.params.patientId && x.clinicId === cid);
    if (!p) return bad(res, 404, "ไม่พบผู้ป่วย");
    const ch = channelOf(cid);
    if (!ch?.basicId) return bad(res, 409, "คลินิกยังไม่ได้เชื่อม LINE OA — เจ้าของตั้งค่าได้ที่ ตั้งค่า → LINE OA");
    const { code, expiresAt } = newLinkCode(cid, p.id);
    const url = `https://line.me/R/oaMessage/${encodeURIComponent(ch.basicId)}/?${encodeURIComponent(`ผูกบัญชี ${code}`)}`;
    const qrSvg = await QRCode.toString(url, { type: "svg", errorCorrectionLevel: "M", margin: 2 });
    res.json({ code, expiresAt, url, qrSvg, basicId: ch.basicId, displayName: ch.displayName });
  });

  app.delete("/api/patients/:patientId/line", requireRole("owner", "receptionist", "assistant"), async (req: AuthedRequest, res) => {
    const p = getDb().patients.find((x) => x.id === req.params.patientId && x.clinicId === req.user!.clinicId);
    if (!p) return bad(res, 404, "ไม่พบผู้ป่วย");
    if (!p.lineUserId) return bad(res, 409, "ผู้ป่วยยังไม่ได้ผูก LINE");
    p.lineUserId = undefined;
    p.lineLinkedAt = undefined;
    await save();
    audit({ ...ctx(req), action: "LINE_UNLINK", patientId: p.id, target: "staff" });
    notify(p.clinicId, { type: "line:changed", patientId: p.id });
    res.json({ ok: true });
  });

  /** ส่งข้อความทดสอบหาผู้ป่วยที่ผูกแล้ว (ตรวจว่าการเชื่อมใช้งานได้จริง) */
  app.post("/api/patients/:patientId/line/test", requireRole("owner", "receptionist"), async (req: AuthedRequest, res) => {
    const cid = req.user!.clinicId;
    const db = getDb();
    const p = db.patients.find((x) => x.id === req.params.patientId && x.clinicId === cid);
    const ch = channelOf(cid);
    if (!p?.lineUserId || !ch) return bad(res, 409, "ผู้ป่วยยังไม่ได้ผูก LINE หรือคลินิกยังไม่ได้เชื่อม LINE OA");
    const clinic = db.clinics.find((c) => c.id === cid)!;
    try {
      await push(ch, p.lineUserId, [text(`ทดสอบการแจ้งเตือนจาก ${clinic.name} ✅\nคุณ${firstName(p.fullName)} จะได้รับข้อความนัดหมายทาง LINE นี้`)]);
    } catch (e) {
      logSend(cid, p.id, "test", false, req.user!.id);
      return bad(res, 502, `ส่งไม่สำเร็จ — ${(e as Error).message}`);
    }
    logSend(cid, p.id, "test", true, req.user!.id);
    res.json({ ok: true });
  });
}
