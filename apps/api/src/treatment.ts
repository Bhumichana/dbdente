/**
 * แผนการรักษา + ใบเสนอราคา
 *  - ทันตแพทย์จัดรายการเป็นครั้ง (visit) ราคาตั้งต้นจากรายการหัตถการของคลินิก · ดึงรายการตั้งต้นจากผังฟัน (ซี่ที่ "วางแผน") ได้
 *  - ผู้ป่วยเซ็นรับบนแท็บเล็ต (Kiosk) หรือเซ็นใบที่พิมพ์แล้วเจ้าหน้าที่ยืนยัน → ล็อกรายการและราคา (เก็บ hash)
 *  - "ทำเสร็จ" ทีละรายการ → ผังฟันซี่นั้นเปลี่ยนจากวางแผนเป็นทำเสร็จ + รายการเข้าบิลร่างของ visit วันนี้
 *    (สถานะการเงินของรายการดูจากบิลที่มี planItemId ตรงกัน — ไม่เก็บซ้ำในแผน)
 */
import crypto from "node:crypto";
import { branchOf, priceAt } from "./branches.js";
import type { Express, Response } from "express";
import { requireRole, type AuthedRequest } from "./auth.js";
import { invoiceTotal, matchProcedure, newInvoice, validTooth } from "./billing.js";
import { sha256 } from "./consent.js";
import type { Appointment, Db, Invoice, Patient, ToothRecord, TreatmentPlan, TreatmentPlanItem } from "./domain.js";
import { notify } from "./realtime.js";
import { audit, getDb, save } from "./store.js";

const TZ = "Asia/Bangkok";
const localDate = (iso: string | Date) => new Date(iso).toLocaleDateString("sv-SE", { timeZone: TZ });
const today = () => localDate(new Date());
const ctx = (req: AuthedRequest) => ({ userId: req.user!.id, clinicId: req.user!.clinicId, ip: req.ip });
const bad = (res: Response, status: number, error: string) => void res.status(status).json({ error });

const ALL = ["owner", "dentist", "receptionist", "assistant"] as const;
const DOCTOR = ["owner", "dentist"] as const;
const MONEY_MAX = 100_000_000;
const MAX_SIGNATURE = 400_000;
const MAX_ITEMS = 60;
const MAX_VISIT = 30;
/** อายุใบเสนอราคาตั้งต้น (วัน) */
export const QUOTE_DAYS = 30;

const userName = (id?: string) => (id ? getDb().users.find((u) => u.id === id)?.name : undefined);
const isDentist = (db: Db, clinicId: string, id: unknown) =>
  db.users.find((u) => u.id === id && u.clinicId === clinicId && (u.role === "dentist" || u.role === "owner") && u.active !== false);

export const addDays = (date: string, n: number) => {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
};
const isDay = (v: unknown): v is string => typeof v === "string" && /^\d{4}-\d{2}-\d{2}$/.test(v) && !Number.isNaN(Date.parse(v));

export const itemTotal = (i: Pick<TreatmentPlanItem, "qty" | "unitPrice" | "discount">) => i.qty * i.unitPrice - i.discount;
const planTotal = (items: TreatmentPlanItem[]) => items.reduce((s, i) => s + itemTotal(i), 0);

/**
 * hash ของสิ่งที่ผู้ป่วยตกลง: รายการ ราคา ครั้งที่ทำ (ไม่รวมสถานะ "ทำแล้ว" ซึ่งเปลี่ยนภายหลัง) + ลายเซ็น
 * เรียงคีย์เองทั้งหมด — jsonb ไม่รักษาลำดับคีย์
 */
export const planHash = (p: TreatmentPlan) =>
  sha256(
    JSON.stringify([
      p.id,
      p.patientId,
      p.quoteNo,
      p.title,
      p.dentistId,
      p.items.map((i) => [i.id, i.procedureId ?? null, i.name, i.teeth, i.visit, i.qty, i.unitPrice, i.discount]),
      p.total,
      p.validUntil,
      p.note ?? null,
      p.acceptedVia,
      p.acceptedAt,
      p.signerName ?? null,
      p.signerRelation ?? null,
      p.signature ?? null,
    ]),
  );

/** เลขใบเสนอราคา QT{ปี พ.ศ. 2 หลัก}{เดือน}-{ลำดับ} เช่น QT6912-0001 */
function nextQuoteNo(clinicId: string) {
  const [y, m] = today().split("-");
  const prefix = `QT${String(Number(y) + 543).slice(2)}${m}-`;
  const used = getDb()
    .treatmentPlans.filter((p) => p.clinicId === clinicId && p.quoteNo.startsWith(prefix))
    .map((p) => Number(p.quoteNo.slice(prefix.length)) || 0);
  return `${prefix}${String(Math.max(0, ...used) + 1).padStart(4, "0")}`;
}

/** บรรทัดในบิล (ที่ไม่ถูกยกเลิก) ที่มาจากรายการในแผน → สถานะการเงินของแต่ละรายการ */
function billing(plan: TreatmentPlan) {
  const ids = new Set(plan.items.map((i) => i.id));
  const out = new Map<string, { invoiceId: string; status: Invoice["status"]; receiptNo?: string }>();
  for (const inv of getDb().invoices) {
    if (inv.patientId !== plan.patientId || inv.status === "void") continue;
    for (const line of inv.items) {
      if (line.planItemId && ids.has(line.planItemId)) out.set(line.planItemId, { invoiceId: inv.id, status: inv.status, receiptNo: inv.receiptNo });
    }
  }
  return out;
}

/** แผนผ่อนที่ผูกกับแผนการรักษานี้ (ยังไม่ยกเลิก) */
export const installmentOf = (plan: TreatmentPlan) =>
  getDb().plans.find((x) => x.treatmentPlanId === plan.id && x.patientId === plan.patientId && x.status !== "cancelled");

function view(plan: TreatmentPlan, withSignature = false) {
  const db = getDb();
  const p = db.patients.find((x) => x.id === plan.patientId);
  const clinic = db.clinics.find((c) => c.id === plan.clinicId);
  const bill = billing(plan);
  const { signature, ...rest } = plan;
  const done = plan.items.filter((i) => i.status === "done");
  const inst = installmentOf(plan);
  return {
    ...rest,
    ...(withSignature ? { signature } : {}),
    hasSignature: !!signature,
    items: plan.items.map((i) => ({ ...i, total: itemTotal(i), doneByName: userName(i.doneBy), billing: bill.get(i.id) })),
    doneTotal: planTotal(done),
    doneCount: done.length,
    paidTotal: plan.items.filter((i) => bill.get(i.id)?.status === "paid").reduce((s, i) => s + itemTotal(i), 0),
    expired: plan.status === "draft" && plan.validUntil < today(),
    verified: plan.hash ? plan.hash === planHash(plan) : undefined,
    patient: p && { id: p.id, hn: p.hn, fullName: p.fullName, birthDate: p.birthDate, phone: p.phone },
    dentistName: userName(plan.dentistId),
    createdByName: userName(plan.createdBy),
    acceptedByName: userName(plan.acceptedBy),
    cancelledByName: userName(plan.cancelledBy),
    installment: inst && { id: inst.id, title: inst.title, total: inst.total, count: inst.count, status: inst.status },
    replacesQuoteNo: plan.replaces ? db.treatmentPlans.find((x) => x.id === plan.replaces)?.quoteNo : undefined,
    replacedBy: db.treatmentPlans.find((x) => x.replaces === plan.id && x.status !== "cancelled")?.quoteNo,
    clinic: clinic && { name: clinic.name, address: clinic.address, taxId: clinic.taxId, phone: clinic.phone },
  };
}

/** รายการจากผังฟัน: ซี่ที่มีสถานะ "วางแผน" (ทั้งซี่หรือบางด้าน) และมีชื่อหัตถการ → จับคู่ราคา */
export function chartSuggestions(db: Db, patient: Patient, branchId?: string): TreatmentPlanItem[] {
  const procs = db.procedures.filter((p) => p.clinicId === patient.clinicId && p.active !== false);
  // ซี่ที่อยู่ในแผนที่ยังใช้อยู่แล้ว (ยังไม่ทำ) → ไม่เสนอซ้ำ
  const inPlans = new Set(
    db.treatmentPlans
      .filter((p) => p.patientId === patient.id && (p.status === "draft" || p.status === "accepted"))
      .flatMap((p) => p.items.filter((i) => i.status === "planned").flatMap((i) => i.teeth)),
  );
  return Object.values(db.charts[patient.id] ?? {})
    .filter((r) => r.whole === "planned" || Object.values(r.surfaces).includes("planned"))
    .filter((r) => !inPlans.has(r.tooth))
    .sort((a, b) => a.tooth - b.tooth)
    .map((r) => {
      const planned = (Object.entries(r.surfaces) as [string, string][]).filter(([, st]) => st === "planned").map(([s]) => s);
      const text = r.procedure?.trim() || (planned.length ? `อุดฟัน ${planned.length} ด้าน (${planned.join("")})` : "");
      const proc = text ? matchProcedure(procs, text) : undefined;
      return {
        id: crypto.randomUUID(),
        procedureId: proc?.id,
        name: proc ? (r.procedure?.trim() && r.procedure.trim() !== proc.name ? `${proc.name} (${r.procedure.trim()})` : proc.name) : text || `ซี่ ${r.tooth}`,
        teeth: [r.tooth],
        visit: 1,
        qty: 1,
        unitPrice: proc ? priceAt(proc, branchId) : 0,
        discount: 0,
        status: "planned" as const,
      };
    });
}

/** ตรวจรายการที่ส่งมา (เฉพาะแผนร่าง) · ราคา 0 ได้ (เช่น ตรวจฟรี) */
function parseItems(raw: unknown, clinicId: string): { ok: TreatmentPlanItem[] } | { error: string } {
  if (!Array.isArray(raw) || raw.length > MAX_ITEMS) return { error: `รายการต้องไม่เกิน ${MAX_ITEMS} รายการ` };
  const db = getDb();
  const items: TreatmentPlanItem[] = [];
  for (const [n, r] of (raw as Record<string, unknown>[]).entries()) {
    const at = `รายการที่ ${n + 1}: `;
    const name = String(r?.name ?? "").trim().replace(/\s+/g, " ").slice(0, 200);
    if (!name) return { error: `${at}ระบุชื่อรายการ` };
    const visit = Number(r.visit ?? 1);
    if (!Number.isInteger(visit) || visit < 1 || visit > MAX_VISIT) return { error: `${at}ครั้งที่ต้องเป็น 1–${MAX_VISIT}` };
    const qty = Number(r.qty ?? 1);
    if (!Number.isInteger(qty) || qty < 1 || qty > 99) return { error: `${at}จำนวนต้องเป็น 1–99` };
    const unitPrice = Number(r.unitPrice);
    if (!Number.isInteger(unitPrice) || unitPrice < 0 || unitPrice > MONEY_MAX) return { error: `${at}ราคาไม่ถูกต้อง` };
    const discount = Number(r.discount ?? 0);
    if (!Number.isInteger(discount) || discount < 0 || discount > qty * unitPrice) return { error: `${at}ส่วนลดต้องไม่เกินราคา` };
    const teeth = Array.isArray(r.teeth) ? [...new Set(r.teeth.map(Number))].sort((a, b) => a - b) : [];
    if (teeth.length > 32 || !teeth.every((t) => Number.isInteger(t) && validTooth(t))) return { error: `${at}เลขซี่ไม่ถูกต้อง` };
    const procedureId = r.procedureId ? String(r.procedureId) : undefined;
    if (procedureId && !db.procedures.some((p) => p.id === procedureId && p.clinicId === clinicId)) return { error: `${at}ไม่พบหัตถการ` };
    let id = typeof r.id === "string" && /^[\w-]{1,64}$/.test(r.id) ? r.id : crypto.randomUUID();
    if (items.some((x) => x.id === id)) id = crypto.randomUUID();
    items.push({ id, procedureId, name, teeth, visit, qty, unitPrice, discount, status: "planned" });
  }
  // เรียงตามครั้งที่ (คงลำดับเดิมภายในครั้งเดียวกัน)
  return { ok: items.map((x, i) => [x, i] as const).sort((a, b) => a[0].visit - b[0].visit || a[1] - b[1]).map(([x]) => x) };
}

/** หัวแผน: ชื่อ หมอ ยืนราคาถึง หมายเหตุ */
function parseHead(b: Record<string, unknown>, clinicId: string, current?: TreatmentPlan) {
  const db = getDb();
  const title = String(b.title ?? current?.title ?? "").trim().replace(/\s+/g, " ").slice(0, 120) || "แผนการรักษา";
  const dentist = isDentist(db, clinicId, b.dentistId ?? current?.dentistId);
  if (!dentist) return { error: "เลือกทันตแพทย์เจ้าของแผน" };
  const validUntil = b.validUntil ?? current?.validUntil ?? addDays(today(), QUOTE_DAYS);
  if (!isDay(validUntil)) return { error: "วันยืนราคาไม่ถูกต้อง" };
  if (validUntil < today()) return { error: "วันยืนราคาต้องไม่ก่อนวันนี้" };
  if (validUntil > addDays(today(), 365)) return { error: "ยืนราคาได้ไม่เกิน 1 ปี" };
  const note = b.note === undefined ? current?.note : String(b.note ?? "").trim().slice(0, 1000) || undefined;
  return { ok: { title, dentistId: dentist.id, validUntil, note } };
}

/** นัดของวันนี้ที่ผู้ป่วยมาแล้ว (ใช้ผูกบิล) — ห้องตรวจก่อน แล้วค่อยสถานะอื่น */
function todaysVisit(db: Db, patientId: string, branchId: string): Appointment | undefined {
  const order = ["in_room", "arrived", "awaiting_payment", "done", "booked"];
  return db.appointments
    .filter((a) => a.patientId === patientId && a.branchId === branchId && a.start.slice(0, 10) === today() && order.includes(a.status))
    .sort((a, b) => order.indexOf(a.status) - order.indexOf(b.status))[0];
}

/** บิลร่างของ visit วันนี้ (เปิดใหม่ถ้ายังไม่มี — ไม่ดึงรายการจากผังฟัน เพราะจะซ้ำกับรายการจากแผน) */
/** บิลของสาขาที่กำลังทำงาน */
function todaysDraft(db: Db, patient: Patient, userId: string, branchId: string): Invoice {
  const a = todaysVisit(db, patient.id, branchId);
  const kindOk = (i: Invoice) => i.status === "draft" && (i.kind ?? "service") === "service";
  let inv = a
    ? db.invoices.find((i) => i.appointmentId === a.id && kindOk(i))
    : db.invoices.find((i) => i.patientId === patient.id && i.branchId === branchId && !i.appointmentId && kindOk(i) && localDate(i.createdAt) === today());
  if (inv) return inv;
  if (a) {
    inv = newInvoice(db, a, userId, []);
  } else {
    const now = new Date().toISOString();
    inv = { id: crypto.randomUUID(), clinicId: patient.clinicId, branchId, patientId: patient.id, status: "draft", items: [], payments: [], total: 0, createdBy: userId, createdAt: now, updatedAt: now };
  }
  db.invoices.push(inv);
  return inv;
}

/** ผังฟัน: ซี่ที่ไม่มีรายการในแผนค้างอยู่แล้ว → planned เป็น completed */
function markChartDone(db: Db, plan: TreatmentPlan, item: TreatmentPlanItem, userId: string) {
  const stillPlanned = new Set(
    db.treatmentPlans
      .filter((p) => p.patientId === plan.patientId && p.status === "accepted")
      .flatMap((p) => p.items.filter((i) => i.status === "planned").flatMap((i) => i.teeth)),
  );
  const chart = db.charts[plan.patientId];
  const changed: number[] = [];
  for (const t of item.teeth) {
    const r: ToothRecord | undefined = chart?.[t];
    if (!r || stillPlanned.has(t)) continue;
    const surfaces = Object.fromEntries(Object.entries(r.surfaces).map(([s, st]) => [s, st === "planned" ? "completed" : st]));
    const whole = r.whole === "planned" ? "completed" : r.whole;
    if (JSON.stringify(surfaces) === JSON.stringify(r.surfaces) && whole === r.whole) continue;
    chart[t] = { ...r, surfaces: surfaces as ToothRecord["surfaces"], whole, updatedAt: new Date().toISOString(), updatedBy: userId };
    changed.push(t);
  }
  return changed;
}

export function registerTreatmentRoutes(app: Express) {
  const patientOf = (req: AuthedRequest) => getDb().patients.find((p) => p.id === req.params.patientId && p.clinicId === req.user!.clinicId);
  const find = (req: AuthedRequest) => getDb().treatmentPlans.find((p) => p.id === req.params.id && p.clinicId === req.user!.clinicId);
  const changed = (plan: TreatmentPlan, extra: Record<string, unknown> = {}) =>
    notify(plan.clinicId, { type: "treatment:changed", patientId: plan.patientId, planId: plan.id, ...extra });

  app.get("/api/patients/:patientId/treatment-plans", requireRole(...ALL), (req: AuthedRequest, res) => {
    const p = patientOf(req);
    if (!p) return bad(res, 404, "ไม่พบผู้ป่วย");
    res.json(
      getDb()
        .treatmentPlans.filter((x) => x.patientId === p.id)
        .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
        .map((x) => view(x)),
    );
  });

  /** รายการตั้งต้นจากผังฟัน (ซี่ที่วางแผนไว้ และยังไม่อยู่ในแผนที่ใช้อยู่) */
  app.get("/api/patients/:patientId/treatment-plans/suggestions", requireRole(...DOCTOR), (req: AuthedRequest, res) => {
    const p = patientOf(req);
    if (!p) return bad(res, 404, "ไม่พบผู้ป่วย");
    res.json(chartSuggestions(getDb(), p, branchOf(req)));
  });

  app.post("/api/patients/:patientId/treatment-plans", requireRole(...DOCTOR), async (req: AuthedRequest, res) => {
    const db = getDb();
    const p = patientOf(req);
    if (!p) return bad(res, 404, "ไม่พบผู้ป่วย");
    const b = (req.body ?? {}) as Record<string, unknown>;
    const head = parseHead({ ...b, dentistId: b.dentistId ?? req.user!.id }, p.clinicId); // ไม่ระบุ = ผู้สร้าง (หมอ/เจ้าของ)
    if ("error" in head) return bad(res, 400, head.error!);
    const r = b.fromChart === true && b.items === undefined ? { ok: chartSuggestions(db, p, branchOf(req)) } : parseItems(b.items ?? [], p.clinicId);
    if ("error" in r) return bad(res, 400, r.error);
    const now = new Date().toISOString();
    const plan: TreatmentPlan = {
      id: crypto.randomUUID(),
      clinicId: p.clinicId,
      patientId: p.id,
      quoteNo: nextQuoteNo(p.clinicId),
      status: "draft",
      ...head.ok,
      items: r.ok,
      total: planTotal(r.ok),
      createdBy: req.user!.id,
      createdAt: now,
      updatedAt: now,
    };
    db.treatmentPlans.push(plan);
    await save();
    audit({ ...ctx(req), action: "CREATE_TREATMENT_PLAN", patientId: p.id, target: `${plan.id}:${plan.quoteNo}` });
    changed(plan);
    res.status(201).json(view(plan));
  });

  app.get("/api/treatment-plans/:id", requireRole(...ALL), (req: AuthedRequest, res) => {
    const plan = find(req);
    if (!plan) return bad(res, 404, "ไม่พบแผนการรักษา");
    res.json(view(plan, true));
  });

  /** แก้แผนร่าง (หัว + รายการทั้งชุด) */
  app.put("/api/treatment-plans/:id", requireRole(...DOCTOR), async (req: AuthedRequest, res) => {
    const plan = find(req);
    if (!plan) return bad(res, 404, "ไม่พบแผนการรักษา");
    if (plan.status !== "draft") return bad(res, 409, "แผนนี้เซ็นรับแล้ว แก้ไขไม่ได้ — ใช้ “สร้างฉบับแก้ไข”");
    const b = (req.body ?? {}) as Record<string, unknown>;
    const head = parseHead(b, plan.clinicId, plan);
    if ("error" in head) return bad(res, 400, head.error!);
    let items = plan.items;
    if (b.items !== undefined) {
      const r = parseItems(b.items, plan.clinicId);
      if ("error" in r) return bad(res, 400, r.error);
      items = r.ok;
    }
    Object.assign(plan, head.ok, { items, total: planTotal(items), updatedAt: new Date().toISOString() });
    await save();
    audit({ ...ctx(req), action: "UPDATE_TREATMENT_PLAN", patientId: plan.patientId, target: plan.id });
    changed(plan);
    res.json(view(plan));
  });

  /** ส่งไปให้ผู้ป่วยเซ็นบนแท็บเล็ต */
  app.post("/api/treatment-plans/:id/push", requireRole(...ALL), (req: AuthedRequest, res) => {
    const plan = find(req);
    if (!plan) return bad(res, 404, "ไม่พบแผนการรักษา");
    if (plan.status !== "draft") return bad(res, 409, "แผนนี้ไม่ได้รอเซ็น");
    if (!plan.items.length) return bad(res, 400, "แผนยังไม่มีรายการ");
    if (plan.validUntil < today()) return bad(res, 409, "ใบเสนอราคาหมดอายุแล้ว — แก้วันยืนราคาก่อน");
    notify(plan.clinicId, { type: "kiosk:open", branchId: branchOf(req), planId: plan.id });
    res.json({ ok: true });
  });

  /**
   * ยอมรับแผน: via=kiosk (ผู้ป่วยเซ็นบนแท็บเล็ต — บัญชีที่เปิด Kiosk อยู่) หรือ via=paper (เจ้าหน้าที่ยืนยันว่าเซ็นใบที่พิมพ์แล้ว)
   * ฉบับแก้ไขที่ถูกยอมรับ → ฉบับเดิมถูกยกเลิก
   */
  app.post("/api/treatment-plans/:id/accept", requireRole(...ALL), async (req: AuthedRequest, res) => {
    const db = getDb();
    const plan = find(req);
    if (!plan) return bad(res, 404, "ไม่พบแผนการรักษา");
    if (plan.status !== "draft") return bad(res, 409, plan.status === "cancelled" ? "แผนนี้ถูกยกเลิกแล้ว" : "แผนนี้เซ็นรับแล้ว");
    if (!plan.items.length) return bad(res, 400, "แผนยังไม่มีรายการ");
    if (plan.validUntil < today()) return bad(res, 409, "ใบเสนอราคาหมดอายุแล้ว — แก้วันยืนราคาก่อน");
    if (req.body?.agree !== true) return bad(res, 400, "ต้องยืนยันว่ารับทราบแผนและค่าใช้จ่าย");
    const via = req.body?.via === "paper" ? "paper" : "kiosk";
    const patient = db.patients.find((p) => p.id === plan.patientId)!;
    const relation = req.body?.signerRelation ?? "self";
    if (!["self", "parent", "guardian"].includes(relation)) return bad(res, 400, "ระบุผู้ลงนาม");
    const signerName = relation === "self" ? patient.fullName : String(req.body?.signerName ?? "").trim().slice(0, 100);
    if (!signerName) return bad(res, 400, "กรอกชื่อผู้ลงนามแทน");
    let signature: string | undefined;
    if (via === "kiosk") {
      signature = String(req.body?.signature ?? "");
      if (!/^data:image\/png;base64,[A-Za-z0-9+/=]+$/.test(signature) || signature.length > MAX_SIGNATURE) return bad(res, 400, "กรุณาเซ็นชื่อ");
    } else if (req.user!.role === "assistant") {
      return bad(res, 403, "ผู้ช่วยทันตแพทย์ยืนยันเอกสารกระดาษไม่ได้");
    }
    const now = new Date().toISOString();
    Object.assign(plan, { status: "accepted", acceptedVia: via, acceptedAt: now, acceptedBy: req.user!.id, signerName, signerRelation: relation, signature, updatedAt: now });
    plan.hash = planHash(plan);
    const old = plan.replaces ? db.treatmentPlans.find((x) => x.id === plan.replaces && x.clinicId === plan.clinicId) : undefined;
    if (old && (old.status === "draft" || old.status === "accepted")) {
      Object.assign(old, { status: "cancelled", cancelReason: `แทนที่ด้วยฉบับแก้ไข ${plan.quoteNo}`, cancelledAt: now, cancelledBy: req.user!.id, updatedAt: now });
    }
    // แผนผ่อนของฉบับเดิม → ย้ายมาผูกกับฉบับแก้ไข (ยอดผ่อนไม่เปลี่ยน — ปรับเองที่หน้าการเงินถ้าจำเป็น)
    const inst = old && installmentOf(old);
    if (inst) inst.treatmentPlanId = plan.id;
    await save();
    audit({ ...ctx(req), action: "ACCEPT_TREATMENT_PLAN", patientId: plan.patientId, target: `${plan.id}:${via}:${plan.hash.slice(0, 12)}` });
    changed(plan);
    res.json(view(plan));
  });

  /** สร้างฉบับแก้ไข: คัดลอกรายการที่ยังไม่ได้ทำเป็นแผนร่างใหม่ (ฉบับเดิมยังใช้ได้จนกว่าจะเซ็นฉบับใหม่) */
  app.post("/api/treatment-plans/:id/revise", requireRole(...DOCTOR), async (req: AuthedRequest, res) => {
    const db = getDb();
    const plan = find(req);
    if (!plan) return bad(res, 404, "ไม่พบแผนการรักษา");
    if (plan.status !== "accepted") return bad(res, 409, "สร้างฉบับแก้ไขได้เฉพาะแผนที่เซ็นรับแล้วและยังทำไม่ครบ");
    const pending = db.treatmentPlans.find((x) => x.replaces === plan.id && x.status === "draft");
    if (pending) return res.json(view(pending)); // มีฉบับแก้ไขค้างอยู่แล้ว → ใช้ฉบับนั้น
    const now = new Date().toISOString();
    const items = plan.items.filter((i) => i.status === "planned").map((i) => ({ ...i, id: crypto.randomUUID() }));
    const draft: TreatmentPlan = {
      id: crypto.randomUUID(),
      clinicId: plan.clinicId,
      patientId: plan.patientId,
      dentistId: isDentist(db, plan.clinicId, plan.dentistId) ? plan.dentistId : req.user!.id,
      quoteNo: nextQuoteNo(plan.clinicId),
      title: plan.title,
      status: "draft",
      items,
      total: planTotal(items),
      validUntil: addDays(today(), QUOTE_DAYS),
      note: plan.note,
      replaces: plan.id,
      createdBy: req.user!.id,
      createdAt: now,
      updatedAt: now,
    };
    db.treatmentPlans.push(draft);
    await save();
    audit({ ...ctx(req), action: "CREATE_TREATMENT_PLAN", patientId: plan.patientId, target: `${draft.id}:${draft.quoteNo}:revise:${plan.quoteNo}` });
    changed(draft);
    res.status(201).json(view(draft));
  });

  app.post("/api/treatment-plans/:id/cancel", requireRole(...DOCTOR), async (req: AuthedRequest, res) => {
    const plan = find(req);
    if (!plan) return bad(res, 404, "ไม่พบแผนการรักษา");
    if (plan.status !== "draft" && plan.status !== "accepted") return bad(res, 409, "แผนนี้ปิดแล้ว");
    const reason = String(req.body?.reason ?? "").trim().slice(0, 200);
    if (plan.status === "accepted" && reason.length < 3) return bad(res, 400, "ระบุเหตุผลที่ยกเลิกแผนที่เซ็นรับแล้ว");
    const now = new Date().toISOString();
    Object.assign(plan, { status: "cancelled", cancelReason: reason || undefined, cancelledAt: now, cancelledBy: req.user!.id, updatedAt: now });
    await save();
    audit({ ...ctx(req), action: "CANCEL_TREATMENT_PLAN", patientId: plan.patientId, target: `${plan.id}:${reason}` });
    changed(plan);
    res.json(view(plan));
  });

  /**
   * บันทึกว่าทำรายการเสร็จ (วันนี้) → ผังฟัน planned → completed · ใส่รายการลงบิลร่างของ visit วันนี้
   * bill: false = ไม่ออกบิล · ไม่ส่งมา = ออกบิล ยกเว้นแผนนี้มีแผนผ่อนผูกอยู่ (เก็บเงินผ่านงวดผ่อนแทน)
   */
  app.post("/api/treatment-plans/:id/done", requireRole(...DOCTOR), async (req: AuthedRequest, res) => {
    const db = getDb();
    const plan = find(req);
    if (!plan) return bad(res, 404, "ไม่พบแผนการรักษา");
    if (plan.status !== "accepted") return bad(res, 409, plan.status === "draft" ? "ให้ผู้ป่วยเซ็นรับแผนก่อน" : "แผนนี้ปิดแล้ว");
    const ids = Array.isArray(req.body?.itemIds) ? (req.body.itemIds as unknown[]).map(String) : [];
    const items = plan.items.filter((i) => ids.includes(i.id));
    if (!items.length || items.length !== new Set(ids).size) return bad(res, 400, "เลือกรายการที่ทำเสร็จ");
    if (items.some((i) => i.status === "done")) return bad(res, 409, "มีรายการที่บันทึกว่าทำแล้ว");
    const patient = db.patients.find((p) => p.id === plan.patientId)!;
    const now = new Date().toISOString();
    const teeth: number[] = [];
    for (const i of items) Object.assign(i, { status: "done", doneAt: now, doneBy: req.user!.id });
    for (const i of items) teeth.push(...markChartDone(db, plan, i, req.user!.id));

    let invoiceId: string | undefined;
    const bill = typeof req.body?.bill === "boolean" ? req.body.bill : !installmentOf(plan);
    if (bill) {
      const already = billing(plan);
      const toBill = items.filter((i) => !already.has(i.id));
      if (toBill.length) {
        const inv = todaysDraft(db, patient, req.user!.id, branchOf(req));
        for (const i of toBill) {
          // บรรทัดที่บิลดึงจากผังฟัน/นัดเอง (หัตถการเดียวกัน ซี่ซ้อนกัน) → แทนด้วยบรรทัดจากแผน ไม่ให้คิดเงินซ้ำ
          inv.items = inv.items.filter(
            (l) => l.planItemId || !(l.procedureId && l.procedureId === i.procedureId && (l.teeth.length === 0 || l.teeth.some((t) => i.teeth.includes(t)))),
          );
          inv.items.push({
            id: crypto.randomUUID(),
            procedureId: i.procedureId,
            name: i.name,
            teeth: i.teeth,
            qty: i.qty,
            unitPrice: i.unitPrice,
            discount: i.discount,
            dentistId: plan.dentistId,
            planItemId: i.id,
          });
        }
        Object.assign(inv, { total: invoiceTotal(inv.items), updatedAt: now });
        invoiceId = inv.id;
      }
    }
    if (plan.items.every((i) => i.status === "done")) plan.status = "completed";
    plan.updatedAt = now;
    await save();
    audit({ ...ctx(req), action: "TREATMENT_DONE", patientId: plan.patientId, target: `${plan.id}:${items.map((i) => i.id.slice(0, 8)).join(",")}` });
    if (teeth.length) audit({ ...ctx(req), action: "UPDATE_CHART", patientId: plan.patientId, target: teeth.join(",") });
    changed(plan, { chart: teeth.length > 0 });
    if (invoiceId) notify(plan.clinicId, { type: "billing:changed" });
    res.json({ plan: view(plan), invoiceId, chartTeeth: teeth });
  });

  /** ย้อน "ทำเสร็จ" (บันทึกผิด) — ได้เมื่อบิลของรายการนั้นยังไม่ชำระ · ผังฟันไม่ย้อนให้ (แก้ในผังฟันเอง) */
  app.post("/api/treatment-plans/:id/undo", requireRole(...DOCTOR), async (req: AuthedRequest, res) => {
    const db = getDb();
    const plan = find(req);
    if (!plan) return bad(res, 404, "ไม่พบแผนการรักษา");
    if (plan.status !== "accepted" && plan.status !== "completed") return bad(res, 409, "แผนนี้ปิดแล้ว");
    const item = plan.items.find((i) => i.id === req.body?.itemId);
    if (!item || item.status !== "done") return bad(res, 400, "รายการนี้ยังไม่ได้บันทึกว่าทำ");
    const bill = billing(plan).get(item.id);
    if (bill?.status === "paid") return bad(res, 409, `รายการนี้ชำระเงินแล้ว (${bill.receiptNo}) ย้อนไม่ได้`);
    if (bill) {
      const inv = db.invoices.find((i) => i.id === bill.invoiceId)!;
      inv.items = inv.items.filter((l) => l.planItemId !== item.id);
      Object.assign(inv, { total: invoiceTotal(inv.items), updatedAt: new Date().toISOString() });
    }
    Object.assign(item, { status: "planned", doneAt: undefined, doneBy: undefined });
    if (plan.status === "completed") plan.status = "accepted";
    plan.updatedAt = new Date().toISOString();
    await save();
    audit({ ...ctx(req), action: "TREATMENT_UNDONE", patientId: plan.patientId, target: `${plan.id}:${item.id.slice(0, 8)}` });
    changed(plan);
    if (bill) notify(plan.clinicId, { type: "billing:changed" });
    res.json(view(plan));
  });
}
