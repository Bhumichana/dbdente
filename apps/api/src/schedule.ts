/**
 * ตารางเวรทันตแพทย์ — เวรเป็นรายวัน (วันเดียวมีได้หลายช่วง) · ทำซ้ำรายสัปดาห์ด้วย repeatWeeks / คัดลอกทั้งสัปดาห์
 * ทุกบทบาทดูได้ · เจ้าของ/เคาน์เตอร์จัดเวร
 * นัดหมาย: ถ้าวันนั้นคลินิกจัดเวรไว้แล้ว นัดที่อยู่นอกเวรของหมอจะถูกถามยืนยันก่อน (offShift)
 */
import crypto from "node:crypto";
import type { Express, Response } from "express";
import { requireRole, type AuthedRequest } from "./auth.js";
import type { DentistShift } from "./domain.js";
import { notify } from "./realtime.js";
import { audit, getDb, save } from "./store.js";
import { branchOf } from "./branches.js";

const bad = (res: Response, status: number, error: string, extra: object = {}) => void res.status(status).json({ error, ...extra });
const ctx = (req: AuthedRequest) => ({ userId: req.user!.id, clinicId: req.user!.clinicId, ip: req.ip });
const isDate = (v: unknown): v is string => typeof v === "string" && /^\d{4}-\d{2}-\d{2}$/.test(v) && !Number.isNaN(Date.parse(v));
const toMin = (t: string) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3, 5));
export const addDays = (d: string, n: number) => {
  const x = new Date(`${d}T00:00:00Z`);
  x.setUTCDate(x.getUTCDate() + n);
  return x.toISOString().slice(0, 10);
};
/** วันจันทร์ของสัปดาห์ */
export const weekStart = (d: string) => addDays(d, -((new Date(`${d}T00:00:00Z`).getUTCDay() + 6) % 7));

/** ช่วงเวลาที่ลงเวรได้ */
export const SHIFT_MIN = 7 * 60;
export const SHIFT_MAX = 22 * 60;

const userName = (id?: string) => (id ? getDb().users.find((u) => u.id === id)?.name : undefined);
const branchName = (id: string) => getDb().branches.find((b) => b.id === id)?.name ?? "สาขาอื่น";
const shiftView = (s: DentistShift) => ({ ...s, dentistName: userName(s.dentistId), chairName: getDb().chairs.find((c) => c.id === s.chairId)?.name });

export const shiftsOn = (clinicId: string, date: string) => getDb().shifts.filter((s) => s.clinicId === clinicId && s.date === date);

/**
 * นัดอยู่นอกเวรไหม: คิดเฉพาะวันที่คลินิกจัดเวรแล้ว (มีเวรของใครก็ได้ในวันนั้น)
 * คลินิกที่ไม่ใช้ตารางเวรเลย → ไม่เตือน
 */
export function offShift(clinicId: string, dentistId: string, start: string, durationMin: number, branchId: string) {
  const date = start.slice(0, 10);
  const all = shiftsOn(clinicId, date);
  const s = toMin(start.slice(11, 16));
  const e = s + durationMin;
  const name = userName(dentistId) ?? "ทันตแพทย์";
  // วันนั้นหมออยู่เวรที่สาขาอื่นในช่วงเวลานัด → เตือนเสมอ
  const elsewhere = all.find((x) => x.dentistId === dentistId && x.branchId !== branchId && toMin(x.start) < e && toMin(x.end) > s);
  if (elsewhere) return `${name} อยู่เวรที่${branchName(elsewhere.branchId)} ${elsewhere.start}–${elsewhere.end} — นัดนี้อยู่นอกเวรของสาขานี้`;
  const day = all.filter((x) => x.branchId === branchId);
  if (!day.length) return null;
  const mine = day.filter((x) => x.dentistId === dentistId).sort((a, b) => a.start.localeCompare(b.start));
  if (mine.some((x) => toMin(x.start) <= s && toMin(x.end) >= e)) return null;
  return mine.length ? `${name} เข้าเวรวันนี้ ${mine.map((x) => `${x.start}–${x.end}`).join(", ")} — นัดนี้อยู่นอกเวร` : `${name} ไม่มีเวรวันนี้`;
}

/** เวรชนกัน: หมอคนเดียวกันเวลาทับ หรือเก้าอี้เดียวกันเวลาทับ */
function clash(s: Pick<DentistShift, "id" | "clinicId" | "branchId" | "dentistId" | "date" | "start" | "end" | "chairId">, extra: DentistShift[] = []) {
  const a = toMin(s.start);
  const b = toMin(s.end);
  for (const o of [...shiftsOn(s.clinicId, s.date), ...extra.filter((x) => x.date === s.date)]) {
    if (o.id === s.id || toMin(o.start) >= b || toMin(o.end) <= a) continue;
    const when = `${o.date} ${o.start}–${o.end}${o.branchId !== s.branchId ? ` (${branchName(o.branchId)})` : ""}`;
    if (o.dentistId === s.dentistId) return `${userName(s.dentistId)} มีเวรแล้ว ${when}`;
    if (s.chairId && o.chairId === s.chairId) return `${getDb().chairs.find((c) => c.id === s.chairId)?.name} มีเวรของ ${userName(o.dentistId)} แล้ว ${when}`;
  }
  return null;
}

function parseShift(req: AuthedRequest, base?: DentistShift): { ok: Pick<DentistShift, "branchId" | "dentistId" | "date" | "start" | "end" | "chairId" | "note"> } | { error: string } {
  const b = (req.body ?? {}) as Record<string, unknown>;
  const db = getDb();
  const clinicId = req.user!.clinicId;
  const branchId = base?.branchId ?? branchOf(req);
  const dentistId = String(b.dentistId ?? base?.dentistId ?? "");
  if (!db.users.some((u) => u.id === dentistId && u.clinicId === clinicId && (u.role === "dentist" || u.role === "owner") && (u.active !== false || dentistId === base?.dentistId)))
    return { error: "เลือกทันตแพทย์" };
  const date = b.date ?? base?.date;
  if (!isDate(date)) return { error: "วันที่ไม่ถูกต้อง" };
  const start = String(b.start ?? base?.start ?? "");
  const end = String(b.end ?? base?.end ?? "");
  const t = /^([01]\d|2[0-3]):[0-5]\d$/;
  if (!t.test(start) || !t.test(end) || toMin(start) % 15 || toMin(end) % 15) return { error: "เวลาเวรต้องเป็นช่วงละ 15 นาที" };
  if (toMin(end) <= toMin(start)) return { error: "เวลาเลิกต้องหลังเวลาเริ่ม" };
  if (toMin(start) < SHIFT_MIN || toMin(end) > SHIFT_MAX) return { error: "เวรต้องอยู่ระหว่าง 07:00–22:00" };
  const chairId = b.chairId === undefined ? base?.chairId : String(b.chairId || "") || undefined;
  if (chairId && !db.chairs.some((c) => c.id === chairId && c.clinicId === clinicId && c.branchId === branchId && (c.active !== false || chairId === base?.chairId)))
    return { error: "ไม่พบเก้าอี้ในสาขานี้" };
  const note = b.note === undefined ? base?.note : String(b.note).trim().slice(0, 200) || undefined;
  return { ok: { branchId, dentistId, date, start, end, chairId, note } };
}

const MANAGE = ["owner", "receptionist"] as const;

export function registerScheduleRoutes(app: Express) {
  /** เวรในช่วงวันที่ · ?from=YYYY-MM-DD&days=7 (ไม่เกิน 42) */
  app.get("/api/shifts", (req: AuthedRequest, res) => {
    const from = req.query.from;
    if (!isDate(from)) return bad(res, 400, "วันที่ไม่ถูกต้อง");
    const days = Math.min(Math.max(Number(req.query.days ?? 7) || 7, 1), 42);
    const to = addDays(from, days);
    res.json(
      getDb()
        .shifts.filter((s) => s.clinicId === req.user!.clinicId && s.branchId === branchOf(req) && s.date >= from && s.date < to)
        .sort((a, b) => a.date.localeCompare(b.date) || a.start.localeCompare(b.start))
        .map(shiftView),
    );
  });

  /** ลงเวร · repeatWeeks = ทำซ้ำวันเดียวกันของสัปดาห์ถัดไปอีกกี่สัปดาห์ (0–26) · ชนกันสักวัน = ไม่สร้างเลย */
  app.post("/api/shifts", requireRole(...MANAGE), async (req: AuthedRequest, res) => {
    const r = parseShift(req);
    if ("error" in r) return bad(res, 400, r.error);
    const repeat = Number(req.body?.repeatWeeks ?? 0);
    if (!Number.isInteger(repeat) || repeat < 0 || repeat > 26) return bad(res, 400, "ทำซ้ำได้ 0–26 สัปดาห์");
    const now = new Date().toISOString();
    const clinicId = req.user!.clinicId;
    const created: DentistShift[] = [];
    for (let i = 0; i <= repeat; i++) {
      const s: DentistShift = { id: crypto.randomUUID(), clinicId, ...r.ok, date: addDays(r.ok.date, i * 7), createdBy: req.user!.id, createdAt: now, updatedAt: now };
      const c = clash(s, created);
      if (c) return bad(res, 409, c);
      created.push(s);
    }
    getDb().shifts.push(...created);
    await save();
    audit({ ...ctx(req), action: "SHIFT", target: `add:${r.ok.dentistId}:${r.ok.date}:${r.ok.start}-${r.ok.end}${repeat ? `:x${repeat + 1}` : ""}` });
    notify(clinicId, { type: "schedule:changed" });
    res.status(201).json(created.map(shiftView));
  });

  const find = (req: AuthedRequest) => getDb().shifts.find((s) => s.id === req.params.id && s.clinicId === req.user!.clinicId);

  app.put("/api/shifts/:id", requireRole(...MANAGE), async (req: AuthedRequest, res) => {
    const s = find(req);
    if (!s) return bad(res, 404, "ไม่พบเวร");
    const r = parseShift(req, s);
    if ("error" in r) return bad(res, 400, r.error);
    const c = clash({ ...s, ...r.ok });
    if (c) return bad(res, 409, c);
    Object.assign(s, r.ok, { updatedAt: new Date().toISOString() });
    await save();
    audit({ ...ctx(req), action: "SHIFT", target: `edit:${s.dentistId}:${s.date}:${s.start}-${s.end}` });
    notify(s.clinicId, { type: "schedule:changed" });
    res.json(shiftView(s));
  });

  app.delete("/api/shifts/:id", requireRole(...MANAGE), async (req: AuthedRequest, res) => {
    const s = find(req);
    if (!s) return bad(res, 404, "ไม่พบเวร");
    const db = getDb();
    db.shifts = db.shifts.filter((x) => x.id !== s.id);
    await save();
    // นัดที่ค้างอยู่ในช่วงเวรนี้ → แจ้งให้เคาน์เตอร์ตามเลื่อน
    const affected = db.appointments.filter(
      (a) =>
        a.clinicId === s.clinicId &&
        a.branchId === s.branchId &&
        a.dentistId === s.dentistId &&
        a.status === "booked" &&
        a.start.slice(0, 10) === s.date &&
        toMin(a.start.slice(11, 16)) < toMin(s.end) &&
        toMin(a.start.slice(11, 16)) + a.durationMin > toMin(s.start),
    ).length;
    audit({ ...ctx(req), action: "SHIFT", target: `remove:${s.dentistId}:${s.date}:${s.start}-${s.end}` });
    notify(s.clinicId, { type: "schedule:changed" });
    res.json({ ok: true, affectedAppointments: affected });
  });

  /** คัดลอกเวรทั้งสัปดาห์ (from/to = วันใดก็ได้ในสัปดาห์ → ใช้วันจันทร์) · เวรที่ชนของเดิมจะข้าม */
  app.post("/api/shifts/copy-week", requireRole(...MANAGE), async (req: AuthedRequest, res) => {
    const { from, to } = req.body ?? {};
    if (!isDate(from) || !isDate(to)) return bad(res, 400, "วันที่ไม่ถูกต้อง");
    const src = weekStart(from);
    const dst = weekStart(to);
    if (src === dst) return bad(res, 400, "เลือกสัปดาห์ปลายทางที่ต่างจากต้นทาง");
    const clinicId = req.user!.clinicId;
    const db = getDb();
    const offset = Math.round((Date.parse(dst) - Date.parse(src)) / 864e5);
    const branchId = branchOf(req);
    const source = db.shifts.filter((s) => s.clinicId === clinicId && s.branchId === branchId && s.date >= src && s.date < addDays(src, 7));
    if (!source.length) return bad(res, 409, "สัปดาห์ต้นทางไม่มีเวร");
    const now = new Date().toISOString();
    const created: DentistShift[] = [];
    let skipped = 0;
    for (const s of source) {
      // หมอ/เก้าอี้ที่ปิดใช้งานแล้วไม่คัดลอก
      if (db.users.find((u) => u.id === s.dentistId)?.active === false) {
        skipped++;
        continue;
      }
      const chairOk = !s.chairId || db.chairs.find((c) => c.id === s.chairId)?.active !== false;
      const n: DentistShift = { ...s, id: crypto.randomUUID(), date: addDays(s.date, offset), chairId: chairOk ? s.chairId : undefined, createdBy: req.user!.id, createdAt: now, updatedAt: now };
      if (clash(n, created)) {
        skipped++;
        continue;
      }
      created.push(n);
    }
    db.shifts.push(...created);
    if (created.length) await save();
    audit({ ...ctx(req), action: "SHIFT", target: `copy:${src}>${dst}:${created.length}` });
    notify(clinicId, { type: "schedule:changed" });
    res.json({ created: created.length, skipped });
  });
}
