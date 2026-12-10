/**
 * E-Consent: สร้างเอกสารจากเทมเพลต → ส่งไปแท็บเล็ต (Kiosk) → ผู้ป่วยติ๊กยินยอม + เซ็น → ล็อกเอกสาร
 * เอกสารที่เซ็นแล้วแก้ไม่ได้ และเก็บ hash ไว้ตรวจว่าไม่ถูกแก้ภายหลัง
 */
import crypto from "node:crypto";
import { branchOf } from "./branches.js";
import type { Express, Response } from "express";
import { requireRole, type AuthedRequest } from "./auth.js";
import { validTooth } from "./billing.js";
import type { Consent, ConsentCheck, ConsentTemplate, Patient } from "./domain.js";
import { notify } from "./realtime.js";
import { audit, getDb, save } from "./store.js";

const ctx = (req: AuthedRequest) => ({ userId: req.user!.id, clinicId: req.user!.clinicId, ip: req.ip });
const bad = (res: Response, status: number, error: string) => void res.status(status).json({ error });

export const sha256 = (s: string) => crypto.createHash("sha256").update(s).digest("hex");
const MAX_SIGNATURE = 400_000; // ความยาว data URL (~300 KB)

/** เนื้อหาที่นำไปคำนวณ hash — ต้องเรียงลำดับคงที่ */
export const consentHash = (c: Consent) =>
  sha256(
    JSON.stringify([c.id, c.patientId, c.title, c.procedure, c.teeth, c.body, c.checks, c.accepted, c.signerName, c.signerRelation, c.signature, c.signedAt]),
  );

const userName = (id?: string) => (id ? getDb().users.find((u) => u.id === id)?.name : undefined);

function view(c: Consent, withSignature = false) {
  const db = getDb();
  const p = db.patients.find((x) => x.id === c.patientId);
  const { signature, ...rest } = c;
  return {
    ...rest,
    ...(withSignature ? { signature } : {}),
    patient: p && { id: p.id, hn: p.hn, fullName: p.fullName, birthDate: p.birthDate },
    dentistName: userName(c.dentistId),
    createdByName: userName(c.createdBy),
    clinicName: db.clinics.find((x) => x.id === c.clinicId)?.name,
    verified: c.status === "signed" ? c.hash === consentHash(c) : undefined,
  };
}

const fill = (text: string, v: Record<string, string>) => text.replace(/\{(\w+)\}/g, (m, k) => v[k] ?? m);

/** ตัวแปรที่ใช้ในเทมเพลตได้ (แทนค่าตอนออกเอกสาร) */
export const TEMPLATE_VARS = ["patient", "procedure", "teeth", "dentist", "clinic"] as const;
const isActive = (t: { active?: boolean }) => t.active !== false;
const line = (v: unknown, max: number) => String(v ?? "").trim().replace(/\s+/g, " ").slice(0, max);

type Parsed = { ok: Pick<ConsentTemplate, "title" | "body" | "checks" | "active"> } | { error: string; field: string };

/** ตรวจเทมเพลตที่เจ้าของแก้ — ตัวแปรสะกดผิดจะถูกปฏิเสธ (ไม่อย่างนั้นผู้ป่วยจะเห็น {patinet} ในเอกสาร) */
export function parseTemplate(b: Record<string, unknown>): Parsed {
  const title = line(b.title, 200);
  if (title.length < 3) return { error: "กรอกชื่อเอกสาร", field: "title" };
  if (!Array.isArray(b.body)) return { error: "ต้องมีเนื้อหาอย่างน้อย 1 ย่อหน้า", field: "body" };
  const body = b.body.map((x) => line(x, 3000)).filter(Boolean);
  if (!body.length) return { error: "ต้องมีเนื้อหาอย่างน้อย 1 ย่อหน้า", field: "body" };
  if (body.length > 40) return { error: "เนื้อหาได้ไม่เกิน 40 ย่อหน้า", field: "body" };
  const unknownVar = [title, ...body].flatMap((t) => [...t.matchAll(/\{([^{}]*)\}/g)].map((m) => m[1])).find((v) => !(TEMPLATE_VARS as readonly string[]).includes(v));
  if (unknownVar !== undefined) return { error: `ไม่รู้จักตัวแปร {${unknownVar}} — ใช้ได้: ${TEMPLATE_VARS.map((v) => `{${v}}`).join(" ")}`, field: "body" };
  if (!Array.isArray(b.checks)) return { error: "ต้องมีข้อยินยอมอย่างน้อย 1 ข้อ", field: "checks" };
  if (b.checks.length > 10) return { error: "ข้อยินยอมได้ไม่เกิน 10 ข้อ", field: "checks" };
  const checks: ConsentCheck[] = [];
  for (const raw of b.checks as Record<string, unknown>[]) {
    const label = line(raw?.label, 300);
    if (label.length < 3) return { error: "กรอกข้อความของข้อยินยอมทุกข้อ", field: "checks" };
    // คง id เดิมไว้ (เอกสารที่ออกไปแล้วอ้าง id นี้ใน accepted) · ข้อใหม่ได้ id ใหม่
    let id = typeof raw?.id === "string" && /^[a-z0-9_-]{1,40}$/.test(raw.id) ? raw.id : "";
    if (!id || checks.some((c) => c.id === id)) {
      let n = checks.length + 1;
      while (checks.some((c) => c.id === `c${n}`) || (b.checks as Record<string, unknown>[]).some((c) => c?.id === `c${n}`)) n++;
      id = `c${n}`;
    }
    checks.push({ id, label, required: raw?.required === true });
  }
  if (!checks.some((c) => c.required)) return { error: "ต้องมีข้อยินยอมที่บังคับติ๊กอย่างน้อย 1 ข้อ", field: "checks" };
  return { ok: { title, body, checks, active: b.active === false ? false : undefined } };
}

// กัน brute-force PIN ออกจาก Kiosk: ผิด 5 ครั้งใน 5 นาที → ล็อก
const pinFails = new Map<string, number[]>();

export function registerConsentRoutes(app: Express) {
  /** เทมเพลตที่ใช้งานอยู่ (ตัวเลือกตอนออกเอกสาร) */
  app.get("/api/consent-templates", (req: AuthedRequest, res) => {
    res.json(getDb().consentTemplates.filter((t) => t.clinicId === req.user!.clinicId && isActive(t)));
  });

  // ----- ตั้งค่า: แก้ไขเทมเพลต (เจ้าของ) — เอกสารที่ออกไปแล้วเก็บข้อความฉบับของตัวเอง แก้เทมเพลตไม่กระทบ -----
  const templateView = (t: ConsentTemplate) => ({
    ...t,
    used: getDb().consents.filter((c) => c.templateId === t.id).length,
    updatedByName: userName(t.updatedBy),
  });

  app.get("/api/settings/consent-templates", requireRole("owner"), (req: AuthedRequest, res) => {
    res.json({ vars: TEMPLATE_VARS, templates: getDb().consentTemplates.filter((t) => t.clinicId === req.user!.clinicId).map(templateView) });
  });

  app.post("/api/settings/consent-templates", requireRole("owner"), async (req: AuthedRequest, res) => {
    const r = parseTemplate(req.body ?? {});
    if ("error" in r) return void res.status(400).json({ error: r.error, field: r.field });
    const t: ConsentTemplate = { id: `ct-${crypto.randomUUID().slice(0, 8)}`, clinicId: req.user!.clinicId, ...r.ok, active: undefined, updatedAt: new Date().toISOString(), updatedBy: req.user!.id };
    getDb().consentTemplates.push(t);
    await save();
    audit({ ...ctx(req), action: "SETTINGS", target: `consent-template:${t.id}:create` });
    res.status(201).json(templateView(t));
  });

  app.put("/api/settings/consent-templates/:id", requireRole("owner"), async (req: AuthedRequest, res) => {
    const t = getDb().consentTemplates.find((x) => x.id === req.params.id && x.clinicId === req.user!.clinicId);
    if (!t) return bad(res, 404, "ไม่พบเทมเพลต");
    const r = parseTemplate(req.body ?? {});
    if ("error" in r) return void res.status(400).json({ error: r.error, field: r.field });
    const was = isActive(t);
    Object.assign(t, { active: undefined }, r.ok, { updatedAt: new Date().toISOString(), updatedBy: req.user!.id });
    await save();
    audit({ ...ctx(req), action: "SETTINGS", target: `consent-template:${t.id}${was !== isActive(t) ? (isActive(t) ? ":enable" : ":disable") : ""}` });
    res.json(templateView(t));
  });

  const patientOf = (req: AuthedRequest): Patient | undefined =>
    getDb().patients.find((p) => p.id === req.params.patientId && p.clinicId === req.user!.clinicId);

  app.get("/api/patients/:patientId/consents", (req: AuthedRequest, res) => {
    const p = patientOf(req);
    if (!p) return bad(res, 404, "ไม่พบผู้ป่วย");
    res.json(
      getDb()
        .consents.filter((c) => c.patientId === p.id)
        .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
        .map((c) => view(c)),
    );
  });

  app.post("/api/patients/:patientId/consents", requireRole("owner", "dentist", "receptionist", "assistant"), async (req: AuthedRequest, res) => {
    const db = getDb();
    const p = patientOf(req);
    if (!p) return bad(res, 404, "ไม่พบผู้ป่วย");
    const t = db.consentTemplates.find((x) => x.id === req.body?.templateId && x.clinicId === p.clinicId && isActive(x));
    if (!t) return bad(res, 400, "เลือกเอกสาร");
    const dentist = db.users.find((u) => u.id === req.body?.dentistId && u.clinicId === p.clinicId && (u.role === "dentist" || u.role === "owner"));
    if (!dentist) return bad(res, 400, "เลือกทันตแพทย์ผู้อธิบาย");
    const procedure = String(req.body?.procedure ?? "").trim().slice(0, 200);
    const teeth = Array.isArray(req.body?.teeth) ? [...new Set((req.body.teeth as unknown[]).map(Number))] : [];
    if (teeth.length > 32 || !teeth.every((x) => Number.isInteger(x) && validTooth(x))) return bad(res, 400, "เลขซี่ไม่ถูกต้อง");
    const clinic = db.clinics.find((c) => c.id === p.clinicId)!;
    const vars = {
      patient: p.fullName,
      procedure: procedure || "ตามที่ทันตแพทย์อธิบาย",
      teeth: teeth.length ? `ซี่ ${teeth.join(", ")}` : "",
      dentist: dentist.name,
      clinic: clinic.name,
    };
    const c: Consent = {
      id: crypto.randomUUID(),
      clinicId: p.clinicId,
      patientId: p.id,
      templateId: t.id,
      title: t.title,
      procedure,
      teeth,
      dentistId: dentist.id,
      body: t.body.map((b) => fill(b, vars).replace(/\s+/g, " ").trim()),
      checks: structuredClone(t.checks),
      status: "pending",
      createdBy: req.user!.id,
      createdAt: new Date().toISOString(),
    };
    db.consents.push(c);
    await save();
    audit({ ...ctx(req), action: "CREATE_CONSENT", patientId: p.id, target: c.id });
    notify(p.clinicId, { type: "consent:changed", patientId: p.id });
    res.status(201).json(view(c));
  });

  const find = (req: AuthedRequest) => getDb().consents.find((c) => c.id === req.params.id && c.clinicId === req.user!.clinicId);

  app.get("/api/consents/:id", (req: AuthedRequest, res) => {
    const c = find(req);
    if (!c) return bad(res, 404, "ไม่พบเอกสาร");
    if (c.status === "signed") audit({ ...ctx(req), action: "VIEW_CONSENT", patientId: c.patientId, target: c.id });
    res.json(view(c, true));
  });

  /** ส่งไปเปิดบนแท็บเล็ตของคลินิก */
  app.post("/api/consents/:id/push", (req: AuthedRequest, res) => {
    const c = find(req);
    if (!c) return bad(res, 404, "ไม่พบเอกสาร");
    if (c.status !== "pending") return bad(res, 409, "เอกสารนี้ไม่ได้รอเซ็น");
    notify(c.clinicId, { type: "kiosk:open", branchId: branchOf(req), consentId: c.id });
    res.json({ ok: true });
  });

  app.post("/api/consents/:id/cancel", requireRole("owner", "dentist", "receptionist", "assistant"), async (req: AuthedRequest, res) => {
    const c = find(req);
    if (!c) return bad(res, 404, "ไม่พบเอกสาร");
    if (c.status !== "pending") return bad(res, 409, "ยกเลิกได้เฉพาะเอกสารที่ยังไม่เซ็น");
    c.status = "cancelled";
    await save();
    audit({ ...ctx(req), action: "CANCEL_CONSENT", patientId: c.patientId, target: c.id });
    notify(c.clinicId, { type: "consent:changed", patientId: c.patientId });
    res.json(view(c));
  });

  /** ผู้ป่วยเซ็นบนแท็บเล็ต */
  app.post("/api/consents/:id/sign", async (req: AuthedRequest, res) => {
    const c = find(req);
    if (!c) return bad(res, 404, "ไม่พบเอกสาร");
    if (c.status !== "pending") return bad(res, 409, c.status === "signed" ? "เอกสารนี้เซ็นแล้ว" : "เอกสารนี้ถูกยกเลิกแล้ว");
    const raw = (req.body?.accepted ?? {}) as Record<string, unknown>;
    const accepted = Object.fromEntries(c.checks.map((k) => [k.id, raw[k.id] === true]));
    const missing = c.checks.find((k) => k.required && !accepted[k.id]);
    if (missing) return bad(res, 400, `ต้องยินยอม: ${missing.label}`);
    const signature = String(req.body?.signature ?? "");
    if (!/^data:image\/png;base64,[A-Za-z0-9+/=]+$/.test(signature) || signature.length > MAX_SIGNATURE) return bad(res, 400, "กรุณาเซ็นชื่อ");
    const relation = req.body?.signerRelation ?? "self";
    if (!["self", "parent", "guardian"].includes(relation)) return bad(res, 400, "ระบุผู้ลงนาม");
    const patient = getDb().patients.find((p) => p.id === c.patientId)!;
    const signerName = relation === "self" ? patient.fullName : String(req.body?.signerName ?? "").trim().slice(0, 100);
    if (!signerName) return bad(res, 400, "กรอกชื่อผู้ลงนามแทน");

    Object.assign(c, { accepted, signature, signerName, signerRelation: relation, signedAt: new Date().toISOString(), status: "signed" });
    c.hash = consentHash(c);
    await save();
    audit({ ...ctx(req), action: "SIGN_CONSENT", patientId: c.patientId, target: `${c.id}:${c.hash.slice(0, 12)}` });
    notify(c.clinicId, { type: "consent:changed", patientId: c.patientId });
    res.json({ ok: true, signedAt: c.signedAt });
  });

  /** ออกจากโหมด Kiosk ต้องใช้ PIN พนักงาน */
  app.post("/api/kiosk/unlock", (req: AuthedRequest, res) => {
    const key = `${req.user!.id}:${req.ip}`;
    const now = Date.now();
    const recent = (pinFails.get(key) ?? []).filter((t) => now - t < 5 * 60_000);
    if (recent.length >= 5) return bad(res, 429, "ใส่ PIN ผิดหลายครั้ง รอ 5 นาที");
    const clinic = getDb().clinics.find((c) => c.id === req.user!.clinicId);
    const pin = String(req.body?.pin ?? "");
    if (!clinic?.kioskPinHash || !/^\d{4,8}$/.test(pin) || sha256(pin) !== clinic.kioskPinHash) {
      pinFails.set(key, [...recent, now]);
      return bad(res, 403, "PIN ไม่ถูกต้อง"); // ไม่ใช้ 401 — เว็บถือว่า 401 คือ session หมดอายุแล้วจะ logout แท็บเล็ต
    }
    pinFails.delete(key);
    audit({ ...ctx(req), action: "KIOSK_UNLOCK" });
    res.json({ ok: true });
  });
}
