import crypto from "node:crypto";
import { allowedBranches, registerBranchRoutes } from "./branches.js";
import cors from "cors";
import express, { type NextFunction, type Response } from "express";
import multer from "multer";
import { requireAuth, requireRole, type AuthedRequest } from "./auth.js";
import { invoiceDetail, registerBillingRoutes } from "./billing.js";
import { registerLinePublicRoutes, registerLineRoutes, startLineScheduler } from "./line.js";
import { registerBridgeDeviceRoutes, registerBridgeRoutes } from "./bridge.js";
import { registerClinicRoutes } from "./clinic.js";
import { registerConsentRoutes } from "./consent.js";
import { config } from "./config.js";
import { registerDfRoutes } from "./df.js";
import { registerLabRoutes } from "./lab.js";
import { registerPlanRoutes } from "./plans.js";
import { registerReportRoutes } from "./reports.js";
import { registerSettingsRoutes } from "./settings.js";
import { registerStockRoutes } from "./stock.js";
import { registerScheduleRoutes } from "./schedule.js";
import { registerTreatmentRoutes } from "./treatment.js";
import {
  dicomPatientId,
  type FilmType,
  type Patient,
  type SoapNote,
  type Surface,
  type ToothRecord,
  type ToothStatus,
} from "./domain.js";
import { createImageSource, PacsUnavailableError, ReadOnlyError } from "./imaging/index.js";
import { assignPatient, parseMeta } from "./imaging/dicom.js";
import { ByteLru } from "./imaging/lru.js";
import { attachRealtime } from "./realtime.js";
import { registerAccountRoutes, registerSelfRoutes } from "./account.js";
import { initBridgeIngest } from "./bridgeIngest.js";
import { startBackupScheduler } from "./backup/index.js";
import { startPacsBackupScheduler } from "./backup/pacs.js";
import { registerBackupRoutes } from "./backupRoutes.js";
import { registerAdminRoutes } from "./admin.js";
import { registerSignupRoutes } from "./signup.js";
import { enforceSubscription, subscriptionOf } from "./subscription.js";
import { audit, closeStore, getDb, initStore, readAudit, save, StoreConflictError, StoreError } from "./store.js";

const images = createImageSource();
const fileCache = new ByteLru(256 * 1024 * 1024);
const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 50 * 1024 * 1024 } });

const app = express();
// อยู่หลัง reverse proxy (เช่น Caddy บน VPS) → TRUST_PROXY=1 ให้ req.ip เป็นไอพีจริงของผู้ใช้ (ใช้กับ rate limit ล็อกอิน + audit)
if (process.env.TRUST_PROXY) app.set("trust proxy", /^\d+$/.test(process.env.TRUST_PROXY) ? Number(process.env.TRUST_PROXY) : process.env.TRUST_PROXY);
const corsOrigin = config.webOrigin.includes("*") ? true : config.webOrigin;
app.use(cors({ origin: corsOrigin, exposedHeaders: ["Content-Length"] }));
app.use(
  express.json({
    limit: "1mb", // ลายเซ็น E-Consent เป็นภาพ PNG
    // webhook LINE ต้องตรวจลายเซ็นจาก body ดิบ
    verify: (req, _res, buf) => {
      if ((req as { url?: string }).url?.startsWith("/api/line/webhook/")) (req as unknown as { rawBody: Buffer }).rawBody = buf;
    },
  }),
);

const CLINICAL = ["owner", "dentist", "assistant"] as const;
const FILM_TYPES: FilmType[] = ["PA", "BW", "PANO", "CEPH", "OTHER"];
const SURFACES: Surface[] = ["M", "O", "D", "B", "L"];
const STATUSES: ToothStatus[] = ["existing", "planned", "completed"];

const isValidTooth = (t: number) => {
  const q = Math.floor(t / 10);
  const n = t % 10;
  return (q >= 1 && q <= 4 && n >= 1 && n <= 8) || (q >= 5 && q <= 8 && n >= 1 && n <= 5);
};

// ---------- helpers ----------
type Handler = (req: AuthedRequest, res: Response) => Promise<unknown> | unknown;
const h = (fn: Handler) => (req: AuthedRequest, res: Response, next: NextFunction) =>
  Promise.resolve(fn(req, res)).catch(next);

/** ดึงผู้ป่วยโดยบังคับว่าต้องอยู่ในคลินิกเดียวกับผู้ใช้ (tenant isolation) */
function patientOf(req: AuthedRequest): Patient | null {
  const p = getDb().patients.find((x) => x.id === req.params.patientId);
  return p && p.clinicId === req.user!.clinicId ? p : null;
}

function pidOf(p: Patient) {
  const clinic = getDb().clinics.find((c) => c.id === p.clinicId)!;
  return dicomPatientId(clinic, p);
}

const ctx = (req: AuthedRequest) => ({ userId: req.user!.id, clinicId: req.user!.clinicId, ip: req.ip });

function guessFilmType(m: { modality: string; rows: number; columns: number; seriesDescription: string }): FilmType {
  const d = m.seriesDescription.toUpperCase();
  if (/PANO/.test(d)) return "PANO";
  if (/CEPH/.test(d)) return "CEPH";
  if (/BW|BITEWING/.test(d)) return "BW";
  if (m.modality === "IO") return "PA";
  if (m.columns > m.rows * 1.6) return "PANO";
  return "OTHER";
}

// ---------- auth ----------
app.get("/api/health", (_req, res) => res.json({ ok: true, imageSource: images.name, readOnly: images.readOnly }));

// เดโม: เลือกผู้ใช้จากรายการแทนการกรอกรหัสผ่าน (ระยะ 1 จะใช้ระบบ login จริง)
// เข้าระบบ / ลืมรหัสผ่าน / โหมดเดโม (ไม่ต้องมี token)
registerAccountRoutes(app);
// คลินิกสมัครใช้งานเอง + งานของทีม DBD (ใช้ ADMIN_TOKEN ไม่ใช่ JWT ผู้ใช้)
registerSignupRoutes(app);
registerAdminRoutes(app);

// Local Bridge ใช้ token ประจำเครื่อง (ไม่ใช่ JWT ผู้ใช้) จึงลงทะเบียนก่อน requireAuth
registerBridgeDeviceRoutes(app);
// webhook LINE + ใบเสร็จผ่านลิงก์ (ตรวจด้วยลายเซ็น ไม่ใช่ JWT)
registerLinePublicRoutes(app, invoiceDetail);

app.use("/api", requireAuth);
// หมดช่วงทดลอง / หมดอายุ / ถูกระงับ → ดูได้อย่างเดียว (402 READ_ONLY)
app.use("/api", enforceSubscription);
registerSelfRoutes(app);

app.get("/api/me", (req: AuthedRequest, res) => {
  const c = getDb().clinics.find((x) => x.id === req.user!.clinicId)!;
  const { kioskPinHash: _pin, ...clinic } = c;
  const branches = allowedBranches(req.user!).map(({ id, name, code, main }) => ({ id, name, code, main }));
  res.json({ user: req.user, clinic, subscription: subscriptionOf(c), imageSource: images.name, branches, branchId: req.branchId });
});

// ---------- patients ----------
app.get("/api/patients", (req: AuthedRequest, res) => {
  const q = String(req.query.q ?? "").trim().toLowerCase();
  const digits = q.replace(/\D/g, "");
  const list = getDb().patients.filter(
    (p) =>
      p.clinicId === req.user!.clinicId &&
      (!q ||
        p.fullName.toLowerCase().includes(q) ||
        p.hn.toLowerCase().includes(q) ||
        // ค้นด้วยเบอร์โทร / เลขบัตร (อย่างน้อย 4 หลัก ไม่สนขีด)
        (digits.length >= 4 && [p.phone, p.citizenId].some((v) => v?.replace(/\D/g, "").includes(digits)))),
  );
  res.json(list);
});

app.get("/api/patients/:patientId", (req: AuthedRequest, res) => {
  const p = patientOf(req);
  if (!p) return void res.status(404).json({ error: "ไม่พบผู้ป่วย" });
  audit({ ...ctx(req), action: "VIEW_PATIENT", patientId: p.id });
  res.json({ ...p, dicomPatientId: pidOf(p) });
});

// ---------- tooth chart ----------
app.get("/api/patients/:patientId/chart", requireRole(...CLINICAL), (req: AuthedRequest, res) => {
  const p = patientOf(req);
  if (!p) return void res.status(404).json({ error: "ไม่พบผู้ป่วย" });
  res.json(Object.values(getDb().charts[p.id] ?? {}));
});

app.put(
  "/api/patients/:patientId/chart/:tooth",
  requireRole("owner", "dentist"),
  async (req: AuthedRequest, res) => {
    const p = patientOf(req);
    const tooth = Number(req.params.tooth);
    if (!p) return void res.status(404).json({ error: "ไม่พบผู้ป่วย" });
    if (!isValidTooth(tooth)) return void res.status(400).json({ error: "เลขฟัน FDI ไม่ถูกต้อง" });

    const body = req.body as Partial<ToothRecord>;
    const surfaces: ToothRecord["surfaces"] = {};
    for (const [s, st] of Object.entries(body.surfaces ?? {})) {
      if (SURFACES.includes(s as Surface) && STATUSES.includes(st as ToothStatus)) surfaces[s as Surface] = st;
    }
    const whole =
      body.whole && ([...STATUSES, "missing"] as string[]).includes(body.whole) ? body.whole : undefined;

    const db = getDb();
    db.charts[p.id] ??= {};
    if (!Object.keys(surfaces).length && !whole && !body.procedure && !body.note) {
      delete db.charts[p.id][tooth];
    } else {
      db.charts[p.id][tooth] = {
        tooth,
        surfaces,
        whole,
        procedure: body.procedure?.slice(0, 200),
        note: body.note?.slice(0, 2000),
        updatedAt: new Date().toISOString(),
        updatedBy: req.user!.id,
      };
    }
    await save();
    audit({ ...ctx(req), action: "UPDATE_CHART", patientId: p.id, target: String(tooth) });
    res.json(db.charts[p.id][tooth] ?? null);
  },
);

// ---------- SOAP notes ----------
const todayTH = () => new Date().toLocaleDateString("sv-SE", { timeZone: "Asia/Bangkok" }); // YYYY-MM-DD
const text = (v: unknown, max = 4000) => (typeof v === "string" ? v.slice(0, max) : "");

function noteView(n: SoapNote) {
  return { ...n, authorName: getDb().users.find((u) => u.id === n.authorId)?.name };
}

function noteOf(req: AuthedRequest, res: Response, p: Patient): SoapNote | null {
  const n = getDb().notes.find((x) => x.id === req.params.noteId && x.patientId === p.id);
  if (!n) return void res.status(404).json({ error: "ไม่พบบันทึก" }), null;
  if (n.authorId !== req.user!.id) return void res.status(403).json({ error: "แก้ไขได้เฉพาะผู้เขียนบันทึก" }), null;
  if (n.signedAt) return void res.status(409).json({ error: "บันทึกนี้ลงนามแล้ว แก้ไขไม่ได้" }), null;
  return n;
}

function applyNoteBody(n: SoapNote, body: Record<string, unknown>) {
  n.subjective = text(body.subjective);
  n.objective = text(body.objective);
  n.assessment = text(body.assessment);
  n.plan = text(body.plan);
  n.teeth = Array.isArray(body.teeth) ? [...new Set(body.teeth.map(Number).filter(isValidTooth))].sort() : [];
  n.updatedAt = new Date().toISOString();
}

app.get("/api/patients/:patientId/notes", requireRole(...CLINICAL), (req: AuthedRequest, res) => {
  const p = patientOf(req);
  if (!p) return void res.status(404).json({ error: "ไม่พบผู้ป่วย" });
  const list = getDb()
    .notes.filter((n) => n.patientId === p.id)
    .sort((a, b) => b.visitDate.localeCompare(a.visitDate) || b.createdAt.localeCompare(a.createdAt));
  res.json(list.map(noteView));
});

app.post("/api/patients/:patientId/notes", requireRole("owner", "dentist"), async (req: AuthedRequest, res) => {
  const p = patientOf(req);
  if (!p) return void res.status(404).json({ error: "ไม่พบผู้ป่วย" });
  const now = new Date().toISOString();
  const n: SoapNote = {
    id: crypto.randomUUID(),
    clinicId: p.clinicId,
    patientId: p.id,
    visitDate: todayTH(),
    subjective: "",
    objective: "",
    assessment: "",
    plan: "",
    teeth: [],
    authorId: req.user!.id,
    createdAt: now,
    updatedAt: now,
  };
  applyNoteBody(n, req.body ?? {});
  getDb().notes.push(n);
  await save();
  audit({ ...ctx(req), action: "CREATE_NOTE", patientId: p.id, target: n.id });
  res.status(201).json(noteView(n));
});

app.put("/api/patients/:patientId/notes/:noteId", requireRole("owner", "dentist"), async (req: AuthedRequest, res) => {
  const p = patientOf(req);
  if (!p) return void res.status(404).json({ error: "ไม่พบผู้ป่วย" });
  const n = noteOf(req, res, p);
  if (!n) return;
  applyNoteBody(n, req.body ?? {});
  await save();
  audit({ ...ctx(req), action: "UPDATE_NOTE", patientId: p.id, target: n.id });
  res.json(noteView(n));
});

app.post("/api/patients/:patientId/notes/:noteId/sign", requireRole("owner", "dentist"), async (req: AuthedRequest, res) => {
  const p = patientOf(req);
  if (!p) return void res.status(404).json({ error: "ไม่พบผู้ป่วย" });
  const n = noteOf(req, res, p);
  if (!n) return;
  if (!n.assessment.trim() && !n.plan.trim()) return void res.status(400).json({ error: "ต้องมี Assessment หรือ Plan ก่อนลงนาม" });
  n.signedAt = new Date().toISOString();
  await save();
  audit({ ...ctx(req), action: "SIGN_NOTE", patientId: p.id, target: n.id });
  res.json(noteView(n));
});

// ---------- images ----------
app.get(
  "/api/patients/:patientId/images",
  requireRole(...CLINICAL),
  h(async (req, res) => {
    const p = patientOf(req);
    if (!p) return res.status(404).json({ error: "ไม่พบผู้ป่วย" });
    const links = getDb().imageLinks;
    const list = (await images.listByPatient(pidOf(p))).map((m) => ({
      ...m,
      filmType: links[m.sopInstanceUid]?.filmType ?? guessFilmType(m),
      teeth: links[m.sopInstanceUid]?.teeth ?? [],
    }));
    list.sort((a, b) => b.studyDate.localeCompare(a.studyDate));
    res.json(list);
  }),
);

/** ตรวจว่า instance เป็นของผู้ป่วยรายนี้จริง ก่อนส่งไฟล์ออก (กันการเดา UID ข้ามคลินิก) */
async function instanceOf(req: AuthedRequest, res: Response) {
  const p = patientOf(req);
  if (!p) return void res.status(404).json({ error: "ไม่พบผู้ป่วย" });
  const meta = await images.find(String(req.params.sop));
  if (!meta || meta.patientId !== pidOf(p)) return void res.status(404).json({ error: "ไม่พบภาพ" });
  return { p, meta };
}

app.get(
  "/api/patients/:patientId/images/:sop/file",
  requireRole(...CLINICAL),
  h(async (req, res) => {
    const found = await instanceOf(req, res);
    if (!found) return;
    let buf = fileCache.get(found.meta.sopInstanceUid);
    if (!buf) {
      buf = await images.retrieve(found.meta);
      fileCache.set(found.meta.sopInstanceUid, buf);
    }
    audit({ ...ctx(req), action: "VIEW_IMAGE", patientId: found.p.id, target: found.meta.sopInstanceUid });
    res.set({ "Content-Type": "application/dicom", "Cache-Control": "private, no-store" }).send(buf);
  }),
);

app.get(
  "/api/patients/:patientId/images/:sop/thumbnail",
  requireRole(...CLINICAL),
  h(async (req, res) => {
    const found = await instanceOf(req, res);
    if (!found) return;
    const t = await images.thumbnail(found.meta);
    if (!t) return res.status(415).json({ error: "สร้าง thumbnail ไม่ได้" });
    res.set({ "Content-Type": t.contentType, "Cache-Control": "private, max-age=3600" }).send(t.body);
  }),
);

app.put(
  "/api/patients/:patientId/images/:sop/link",
  requireRole("owner", "dentist", "assistant"),
  h(async (req, res) => {
    const found = await instanceOf(req, res);
    if (!found) return;
    const teeth = Array.isArray(req.body?.teeth)
      ? [...new Set((req.body.teeth as unknown[]).map(Number).filter(isValidTooth))].sort()
      : [];
    const filmType = FILM_TYPES.includes(req.body?.filmType) ? (req.body.filmType as FilmType) : guessFilmType(found.meta);
    const link = { sopInstanceUid: found.meta.sopInstanceUid, patientId: found.p.id, filmType, teeth };
    getDb().imageLinks[link.sopInstanceUid] = link;
    await save();
    audit({ ...ctx(req), action: "LINK_IMAGE", patientId: found.p.id, target: `${link.sopInstanceUid}:${teeth.join(",")}` });
    res.json(link);
  }),
);

app.post(
  "/api/patients/:patientId/images",
  requireRole(...CLINICAL),
  upload.single("file"),
  h(async (req, res) => {
    const p = patientOf(req);
    if (!p) return res.status(404).json({ error: "ไม่พบผู้ป่วย" });
    if (images.readOnly) return res.status(403).json({ error: new ReadOnlyError().message });
    if (!req.file) return res.status(400).json({ error: "ไม่พบไฟล์" });
    const clinic = getDb().clinics.find((c) => c.id === p.clinicId)!;
    let buf: Buffer;
    try {
      buf = assignPatient(req.file.buffer, {
        patientId: pidOf(p),
        name: p.fullName,
        issuer: clinic.code,
        birthDate: p.birthDate,
        sex: p.sex,
      });
    } catch {
      return res.status(400).json({ error: "อ่านไฟล์ DICOM ไม่ได้ (ระยะ 0 รองรับเฉพาะ .dcm)" });
    }
    // ภาพเดียวกัน (SOP UID เดิม) ห้ามย้ายไปเป็นของผู้ป่วยอื่น — กันการเขียนทับฟิล์มของผู้ป่วยคนอื่น
    const existing = await images.find(parseMeta(buf).sopInstanceUid);
    if (existing && existing.patientId !== pidOf(p)) {
      return res.status(409).json({ error: "ภาพนี้เป็นของผู้ป่วยรายอื่นอยู่แล้ว (SOP Instance UID ซ้ำ)" });
    }
    const meta = await images.store(buf);
    const teeth = String(req.body?.teeth ?? "")
      .split(",")
      .map(Number)
      .filter(isValidTooth);
    const filmType = FILM_TYPES.includes(req.body?.filmType) ? (req.body.filmType as FilmType) : guessFilmType(meta);
    getDb().imageLinks[meta.sopInstanceUid] = { sopInstanceUid: meta.sopInstanceUid, patientId: p.id, filmType, teeth };
    await save();
    audit({ ...ctx(req), action: "UPLOAD_IMAGE", patientId: p.id, target: meta.sopInstanceUid });
    res.status(201).json({ ...meta, filmType, teeth });
  }),
);

// ---------- หน้าร้าน: ทะเบียน / นัดหมาย / คิว / เก้าอี้ ----------
registerClinicRoutes(app);
registerBillingRoutes(app);
registerLineRoutes(app);
registerConsentRoutes(app);
registerPlanRoutes(app);
registerTreatmentRoutes(app);
registerScheduleRoutes(app);
registerDfRoutes(app);
registerLabRoutes(app);
registerStockRoutes(app);
registerSettingsRoutes(app);
registerBranchRoutes(app);
registerBackupRoutes(app);
registerBridgeRoutes(app);
registerReportRoutes(app);

// ---------- audit ----------
app.get("/api/audit", requireRole("owner"), async (req: AuthedRequest, res) => {
  const entries = await readAudit(req.user!.clinicId);
  const { users, patients } = getDb();
  res.json(
    entries.map((e) => ({
      ...e,
      userName: users.find((u) => u.id === e.userId)?.name,
      patientName: patients.find((p) => p.id === e.patientId)?.fullName,
    })),
  );
});

app.use((err: Error, req: AuthedRequest, res: Response, _next: NextFunction) => {
  if (err instanceof PacsUnavailableError) {
    // PACS ล่มเป็นเรื่องที่คาดไว้ได้ — log บรรทัดเดียว ไม่ต้องพ่น stack ทุกคำขอ
    const cause = err.cause as { cause?: { code?: string }; name?: string } | undefined;
    console.warn(`[pacs] unavailable: ${req.method} ${req.path} (${cause?.cause?.code ?? cause?.name ?? "error"})`);
    return void res.status(503).json({ error: err.message, code: "PACS_UNAVAILABLE" });
  }
  if (err instanceof StoreConflictError) {
    return void res.status(409).json({ error: err.message, code: "CONFLICT" });
  }
  if (err instanceof StoreError) {
    return void res.status(503).json({ error: err.message, code: "DB_UNAVAILABLE" });
  }
  console.error(err);
  res.status(502).json({ error: err.message });
});

await initStore({ serve: true });
initBridgeIngest(images);
startBackupScheduler();
startPacsBackupScheduler();
startLineScheduler();
if (["dev-secret", "change-me-in-production"].includes(config.jwtSecret) && !config.demoMode) console.warn("[auth] ⚠ ยังใช้ JWT_SECRET ค่าเริ่มต้น — ตั้งค่าใหม่ใน .env ก่อนใช้งานจริง");
const server = app.listen(config.port, () => {
  console.log(`DBDenté API http://localhost:${config.port}  (image source: ${images.name}${config.demoMode ? ", DEMO_MODE" : ""})`);
});
attachRealtime(server, corsOrigin);

// ปิดระบบ: รอบันทึกที่ค้างให้เสร็จก่อน
for (const sig of ["SIGINT", "SIGTERM"] as const) {
  process.once(sig, () => {
    server.close();
    closeStore().finally(() => process.exit(0));
  });
}
