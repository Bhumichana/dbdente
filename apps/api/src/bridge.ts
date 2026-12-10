/**
 * Local Bridge: โปรแกรมในคลินิก (apps/bridge) รับไฟล์จากเครื่อง X-ray แล้วส่งให้ API นี้ → API ส่งเข้า PACS เอง
 *
 * ฝั่งเครื่อง (/api/bridge/device/*) ยืนยันตัวด้วย token ประจำเครื่อง (เก็บเป็น SHA-256) ไม่ใช่ JWT ของผู้ใช้
 *   POST /api/bridge/pair            รหัส 6 หลักจากหน้าเว็บ → token (ใช้ได้ครั้งเดียว อายุ 15 นาที)
 *   POST /api/bridge/device/heartbeat ทุก 30 วินาที: รายงานสถานะ ← รับการตั้งค่า (โฟลเดอร์ / DICOM) ที่ตั้งจากหน้าเว็บ
 *   POST /api/bridge/device/check    มีไฟล์นี้แล้วหรือยัง (SHA-256) — ไม่ต้องส่งซ้ำ
 *   POST /api/bridge/device/upload   ส่งไฟล์ (stream) → API จับคู่ผู้ป่วย / แปลง / ส่งเข้า PACS
 * ฝั่งเจ้าหน้าที่: เพิ่มเครื่อง (ได้รหัสจับคู่) · ตั้งค่า · จับคู่ไฟล์กับผู้ป่วย · สั่งส่งซ้ำ · ดูภาพตัวอย่าง
 */
import crypto from "node:crypto";
import { branchOf } from "./branches.js";
import fs from "node:fs";
import path from "node:path";
import { Transform } from "node:stream";
import { pipeline } from "node:stream/promises";
import type { Express, NextFunction, Request, Response } from "express";
import { requireRole, type AuthedRequest } from "./auth.js";
import { previewOf, processFile, stagingDir, stagingPath } from "./bridgeIngest.js";
import { config } from "./config.js";
import type { Bridge, BridgeConfig, BridgeFile, BridgeInputStatus } from "./domain.js";
import { rateLimit } from "./security.js";
import { clinicReadOnly, READ_ONLY_MESSAGE } from "./subscription.js";
import { and, eq, ne, or, isNull } from "drizzle-orm";
import { bridges as bridgeTable } from "./db/schema.js";
import { audit, clinicScope, getDb, save, system } from "./store.js";

export const ONLINE_MS = 2 * 60_000;
const PAIRING_MS = 15 * 60_000;
const MAX_UPLOAD = 1024 ** 3; // 1 GB ต่อไฟล์
const MODALITIES = ["IO", "PX", "DX", "CR", "XC", "OT"];
const sha256 = (s: string) => crypto.createHash("sha256").update(s).digest("hex");
const bad = (res: Response, status: number, error: string, field?: string) => void res.status(status).json({ error, field });
const ctx = (req: AuthedRequest) => ({ userId: req.user!.id, clinicId: req.user!.clinicId, ip: req.ip });

export const DEFAULT_CONFIG: BridgeConfig = { watchFolders: [], dicom: { enabled: false, aeTitle: "DBDENTE", port: 11112 } };
const configOf = (b: Bridge): BridgeConfig => b.config ?? DEFAULT_CONFIG;

interface DeviceRequest extends Request {
  bridge?: Bridge;
}

/** คลินิกของเครื่อง Bridge จาก hash ของ token/รหัสจับคู่ (งานระบบ: ยังไม่รู้คลินิก) */
async function clinicOfBridge(column: "tokenHash" | "pairingCodeHash", hash: string) {
  const r = await system()
    .select({ clinicId: bridgeTable.clinicId })
    .from(bridgeTable)
    .where(and(eq(bridgeTable[column], hash), or(isNull(bridgeTable.active), ne(bridgeTable.active, false))))
    .limit(1);
  return r[0]?.clinicId;
}

const bridgeToken = (req: Request) => (req.headers.authorization ?? "").replace(/^Bridge /, "");
const byBridgeToken = clinicScope((req) => (bridgeToken(req) ? clinicOfBridge("tokenHash", sha256(bridgeToken(req))) : undefined));

function requireBridge(req: DeviceRequest, res: Response, next: NextFunction) {
  byBridgeToken(req, res, (err?: unknown) => {
    if (err) return next(err);
    const token = bridgeToken(req);
    const b = token && getDb().bridges.find((x) => x.tokenHash === sha256(token) && x.active !== false);
    if (!b) return bad(res, 401, "unknown bridge");
    req.bridge = b;
    next();
  });
}

const str = (v: unknown, max: number) => String(v ?? "").slice(0, max);

/** ต้องลงทะเบียนก่อน middleware JWT ของ /api */
export function registerBridgeDeviceRoutes(app: Express) {
  /** จับคู่เครื่องด้วยรหัส 6 หลัก → token ประจำเครื่อง */
  const byPairingCode = clinicScope((req) => {
    const code = String(req.body?.code ?? "").replace(/\D/g, "");
    return code.length === 6 ? clinicOfBridge("pairingCodeHash", sha256(code)) : undefined;
  });
  app.post("/api/bridge/pair", byPairingCode, async (req, res) => {
    if (!rateLimit(`pair:${req.ip}`, 10, 10 * 60_000)) return bad(res, 429, "ลองหลายครั้งเกินไป กรุณารอ 10 นาที");
    const code = String(req.body?.code ?? "").replace(/\D/g, "");
    const db = getDb();
    const b = code.length === 6 ? db.bridges.find((x) => x.pairingCodeHash === sha256(code) && x.active !== false) : undefined;
    if (!b || !b.pairingExpiresAt || Date.parse(b.pairingExpiresAt) < Date.now()) return bad(res, 400, "รหัสไม่ถูกต้องหรือหมดอายุ — ขอรหัสใหม่ในหน้า Local Bridge ของเว็บ");
    const token = crypto.randomBytes(32).toString("base64url");
    Object.assign(b, {
      tokenHash: sha256(token),
      pairingCodeHash: undefined,
      pairingExpiresAt: undefined,
      pairedAt: new Date().toISOString(),
      lastSeenAt: new Date().toISOString(),
      hostname: str(req.body?.hostname, 100) || undefined,
      version: str(req.body?.version, 20) || undefined,
    });
    await save();
    audit({ userId: `bridge:${b.id}`, clinicId: b.clinicId, action: "BRIDGE_PAIR", target: `${b.id}:${b.hostname ?? "?"}`, ip: req.ip });
    const clinic = db.clinics.find((c) => c.id === b.clinicId)!;
    res.json({ token, bridgeId: b.id, name: b.name, clinicName: clinic.name, config: configOf(b) });
  });

  app.post("/api/bridge/device/heartbeat", requireBridge, async (req: DeviceRequest, res) => {
    const b = req.bridge!;
    const inputs = Array.isArray(req.body?.inputs) ? (req.body.inputs as Record<string, unknown>[]).slice(0, 20) : [];
    Object.assign(b, {
      lastSeenAt: new Date().toISOString(),
      version: str(req.body?.version, 20) || b.version,
      hostname: str(req.body?.hostname, 100) || b.hostname,
      queue: Math.max(0, Math.min(1_000_000, Number(req.body?.queue) || 0)),
      lastError: str(req.body?.lastError, 300) || undefined,
      inputs: inputs.map(
        (i): BridgeInputStatus => ({
          kind: i.kind === "dicom" ? "dicom" : "folder",
          target: str(i.target, 260),
          ok: i.ok === true,
          error: str(i.error, 200) || undefined,
          lastFileAt: typeof i.lastFileAt === "string" ? i.lastFileAt.slice(0, 30) : undefined,
        }),
      ),
    });
    await save();
    res.json({ config: configOf(b), name: b.name });
  });

  app.post("/api/bridge/device/check", requireBridge, (req: DeviceRequest, res) => {
    const sha = String(req.body?.sha256 ?? "").toLowerCase();
    const f = getDb().bridgeFiles.find((x) => x.clinicId === req.bridge!.clinicId && x.sha256 === sha);
    res.json({ exists: Boolean(f), id: f?.id, status: f?.status });
  });

  /**
   * ส่งไฟล์ (body = ไฟล์ดิบ, application/octet-stream)
   * headers: X-File-Name (encodeURIComponent) · X-Sha256 · X-Source (folder|dicom) · X-Modality
   * ตอบ 201 เมื่อรับไฟล์ไว้แล้ว (ส่งเข้า PACS ไม่สำเร็จก็ยังนับว่ารับแล้ว — API ส่งซ้ำเอง)
   */
  app.post("/api/bridge/device/upload", requireBridge, async (req: DeviceRequest, res) => {
    const b = req.bridge!;
    // คลินิกดูได้อย่างเดียว → ตอบ 503 (ชั่วคราว) ให้เครื่องเก็บไฟล์ไว้แล้วส่งซ้ำเอง — 4xx จะถูกทิ้งเป็น error ถาวร
    const sub = clinicReadOnly(b.clinicId);
    if (sub?.readOnly) {
      req.resume();
      return bad(res, 503, READ_ONLY_MESSAGE[sub.reason!]);
    }
    let fileName = "unknown";
    try {
      fileName = decodeURIComponent(String(req.headers["x-file-name"] ?? "unknown"));
    } catch {
      /* ชื่อไฟล์ผิดรูปแบบ */
    }
    fileName = path.basename(fileName).slice(0, 200) || "unknown";
    const claimed = String(req.headers["x-sha256"] ?? "").toLowerCase();
    const source = req.headers["x-source"] === "dicom" ? "dicom" : "folder";
    const modalityHeader = String(req.headers["x-modality"] ?? "").toUpperCase();
    const modality = MODALITIES.includes(modalityHeader) ? modalityHeader : "OT";

    const id = crypto.randomUUID();
    const dir = stagingDir(b.clinicId);
    await fs.promises.mkdir(dir, { recursive: true });
    const tmp = path.join(dir, `${id}.part`);
    const hash = crypto.createHash("sha256");
    let size = 0;
    try {
      await pipeline(
        req,
        new Transform({
          transform(chunk: Buffer, _enc, cb) {
            size += chunk.length;
            if (size > MAX_UPLOAD) return cb(new Error("ไฟล์ใหญ่เกิน 1 GB"));
            hash.update(chunk);
            cb(null, chunk);
          },
        }),
        fs.createWriteStream(tmp),
      );
    } catch (e) {
      await fs.promises.rm(tmp, { force: true });
      return bad(res, size > MAX_UPLOAD ? 413 : 400, (e as Error).message || "รับไฟล์ไม่สำเร็จ");
    }
    const sha = hash.digest("hex");
    if (claimed && claimed !== sha) {
      await fs.promises.rm(tmp, { force: true });
      return bad(res, 400, "ไฟล์เสียระหว่างส่ง (checksum ไม่ตรง) — เครื่องจะส่งใหม่เอง");
    }
    const db = getDb();
    const dup = db.bridgeFiles.find((x) => x.clinicId === b.clinicId && x.sha256 === sha);
    if (dup) {
      await fs.promises.rm(tmp, { force: true });
      return void res.json({ id: dup.id, status: dup.status, duplicate: true });
    }
    const now = new Date().toISOString();
    const f: BridgeFile = {
      id,
      clinicId: b.clinicId,
      bridgeId: b.id,
      fileName,
      modality,
      receivedAt: now,
      status: "matched", // ระหว่างประมวลผล (ถ้า API ดับกลางทาง worker จะทำต่อ)
      attempts: 0,
      updatedAt: now,
      source,
      sha256: sha,
      sizeBytes: size,
    };
    await fs.promises.rename(tmp, stagingPath(f));
    db.bridgeFiles.push(f);
    await save();
    await processFile(f);
    res.status(201).json({ id: f.id, status: f.status });
  });
}

/** เครื่อง (ไม่ส่งค่าลับออกไป) */
function bridgeView(b: Bridge, files: BridgeFile[]) {
  const { tokenHash, pairingCodeHash, ...rest } = b;
  const now = Date.now();
  return {
    ...rest,
    config: configOf(b),
    paired: Boolean(tokenHash),
    pairingPending: Boolean(pairingCodeHash && b.pairingExpiresAt && Date.parse(b.pairingExpiresAt) > now),
    online: !!b.lastSeenAt && Boolean(tokenHash) && now - Date.parse(b.lastSeenAt) < ONLINE_MS,
    sentToday: files.filter((f) => f.bridgeId === b.id && f.status === "sent" && now - Date.parse(f.updatedAt) < 864e5).length,
  };
}

function parseConfig(v: unknown): { ok: BridgeConfig } | { error: string; field: string } {
  const c = (v ?? {}) as Partial<BridgeConfig>;
  const folders = Array.isArray(c.watchFolders) ? c.watchFolders : [];
  if (folders.length > 10) return { error: "เฝ้าได้ไม่เกิน 10 โฟลเดอร์", field: "watchFolders" };
  const watchFolders: BridgeConfig["watchFolders"] = [];
  for (const f of folders) {
    const p = String(f?.path ?? "").trim();
    if (!p) continue;
    if (p.length > 260) return { error: "ที่อยู่โฟลเดอร์ยาวเกินไป", field: "watchFolders" };
    const modality = String(f?.modality ?? "OT").toUpperCase();
    if (!MODALITIES.includes(modality)) return { error: "ชนิดภาพไม่ถูกต้อง", field: "watchFolders" };
    if (watchFolders.some((x) => x.path.toLowerCase() === p.toLowerCase())) return { error: `โฟลเดอร์ซ้ำ: ${p}`, field: "watchFolders" };
    watchFolders.push({ path: p, modality });
  }
  const d = c.dicom ?? DEFAULT_CONFIG.dicom;
  const aeTitle = String(d.aeTitle ?? "").trim().toUpperCase();
  if (!/^[A-Z0-9_\- ]{1,16}$/.test(aeTitle)) return { error: "AE Title ใช้ A-Z 0-9 _ - ไม่เกิน 16 ตัว", field: "aeTitle" };
  const port = Number(d.port);
  if (!Number.isInteger(port) || !(port === 104 || (port >= 1024 && port <= 65535))) return { error: "พอร์ตต้องเป็น 104 หรือ 1024–65535", field: "port" };
  return { ok: { watchFolders, dicom: { enabled: d.enabled === true, aeTitle, port } } };
}

export function registerBridgeRoutes(app: Express) {
  const ROLES = ["owner", "assistant"] as const;
  const staff = requireRole(...ROLES);

  app.get("/api/bridge", staff, (req: AuthedRequest, res) => {
    const db = getDb();
    const files = db.bridgeFiles.filter((f) => f.clinicId === req.user!.clinicId).sort((a, b) => b.receivedAt.localeCompare(a.receivedAt));
    res.json({
      bridges: db.bridges.filter((b) => b.clinicId === req.user!.clinicId && b.branchId === branchOf(req)).map((b) => bridgeView(b, files)),
      files: files.slice(0, 200).map((f) => {
        const p = db.patients.find((x) => x.id === f.patientId);
        return { ...f, bridgeName: db.bridges.find((b) => b.id === f.bridgeId)?.name, patient: p && { id: p.id, hn: p.hn, fullName: p.fullName } };
      }),
      installer: fs.existsSync(installerPath()),
      /** PACS อ่านอย่างเดียว → จับคู่ได้ แต่ส่งเข้า PACS ไม่ได้จนกว่าจะเปิดสิทธิ์เขียน */
      pacsReadOnly: config.imageSource === "dcm4chee" && config.dcm4chee.readOnly,
    });
  });

  const bridgeOf = (req: AuthedRequest) => getDb().bridges.find((b) => b.id === req.params.id && b.clinicId === req.user!.clinicId);

  /** รหัสจับคู่ใหม่ (แสดงครั้งเดียว) */
  function newPairingCode(b: Bridge) {
    const code = String(crypto.randomInt(0, 1_000_000)).padStart(6, "0");
    b.pairingCodeHash = sha256(code);
    b.pairingExpiresAt = new Date(Date.now() + PAIRING_MS).toISOString();
    return code;
  }

  app.post("/api/bridge/devices", staff, async (req: AuthedRequest, res) => {
    const name = str(req.body?.name, 60).trim();
    if (name.length < 2) return bad(res, 400, "ตั้งชื่อเครื่อง เช่น ห้อง X-ray 1", "name");
    const b: Bridge = { id: `br-${crypto.randomUUID().slice(0, 8)}`, clinicId: req.user!.clinicId, branchId: branchOf(req), name, device: str(req.body?.device, 80).trim(), config: DEFAULT_CONFIG };
    const code = newPairingCode(b);
    getDb().bridges.push(b);
    await save();
    audit({ ...ctx(req), action: "BRIDGE_CONFIG", target: `${b.id}:create` });
    res.status(201).json({ bridge: bridgeView(b, []), pairingCode: code, expiresAt: b.pairingExpiresAt });
  });

  /** ย้าย/ติดตั้งใหม่บนเครื่องอื่น → รหัสใหม่ (token เดิมใช้ได้จนกว่าเครื่องใหม่จะจับคู่สำเร็จ) */
  app.post("/api/bridge/devices/:id/pairing-code", staff, async (req: AuthedRequest, res) => {
    const b = bridgeOf(req);
    if (!b) return bad(res, 404, "ไม่พบเครื่อง");
    if (b.active === false) return bad(res, 409, "เปิดใช้งานเครื่องก่อน");
    const code = newPairingCode(b);
    await save();
    audit({ ...ctx(req), action: "BRIDGE_CONFIG", target: `${b.id}:pairing-code` });
    res.json({ pairingCode: code, expiresAt: b.pairingExpiresAt });
  });

  app.put("/api/bridge/devices/:id", staff, async (req: AuthedRequest, res) => {
    const b = bridgeOf(req);
    if (!b) return bad(res, 404, "ไม่พบเครื่อง");
    const name = str(req.body?.name, 60).trim();
    if (name.length < 2) return bad(res, 400, "ตั้งชื่อเครื่อง", "name");
    const c = parseConfig(req.body?.config);
    if ("error" in c) return bad(res, 400, c.error, c.field);
    const active = req.body?.active === false ? false : undefined;
    Object.assign(b, { name, device: str(req.body?.device, 80).trim(), config: c.ok, active });
    if (active === false) Object.assign(b, { tokenHash: undefined, pairingCodeHash: undefined, pairingExpiresAt: undefined }); // ปิดแล้วต้องจับคู่ใหม่
    await save();
    audit({ ...ctx(req), action: "BRIDGE_CONFIG", target: `${b.id}${active === false ? ":disable" : ""}` });
    res.json(bridgeView(b, getDb().bridgeFiles.filter((f) => f.clinicId === b.clinicId)));
  });

  const fileOf = (req: AuthedRequest) => getDb().bridgeFiles.find((f) => f.id === req.params.id && f.clinicId === req.user!.clinicId);
  const fileView = (f: BridgeFile) => {
    const p = getDb().patients.find((x) => x.id === f.patientId);
    return { ...f, patient: p && { id: p.id, hn: p.hn, fullName: p.fullName } };
  };

  /** จับคู่ไฟล์ที่อ่าน HN ไม่ได้กับผู้ป่วย → ส่งเข้า PACS ทันที */
  app.post("/api/bridge/files/:id/match", staff, async (req: AuthedRequest, res) => {
    const f = fileOf(req);
    if (!f) return bad(res, 404, "ไม่พบไฟล์");
    if (f.status !== "unmatched") return bad(res, 409, "ไฟล์นี้จับคู่แล้ว");
    const p = getDb().patients.find((x) => x.id === req.body?.patientId && x.clinicId === f.clinicId);
    if (!p) return bad(res, 400, "เลือกผู้ป่วย");
    Object.assign(f, { patientId: p.id, status: "matched", matchedBy: req.user!.id, updatedAt: new Date().toISOString() });
    await save();
    audit({ ...ctx(req), action: "BRIDGE_MATCH", patientId: p.id, target: f.id });
    await processFile(f, req.user!.id);
    res.json(fileView(f));
  });

  app.post("/api/bridge/files/:id/retry", staff, async (req: AuthedRequest, res) => {
    const f = fileOf(req);
    if (!f) return bad(res, 404, "ไม่พบไฟล์");
    if (f.status !== "failed" && f.status !== "retry") return bad(res, 409, "ส่งซ้ำได้เฉพาะไฟล์ที่ส่งไม่สำเร็จ");
    Object.assign(f, { status: "retry", nextAttemptAt: undefined, updatedAt: new Date().toISOString() });
    await save();
    audit({ ...ctx(req), action: "BRIDGE_RETRY", target: f.id });
    await processFile(f, req.user!.id);
    res.json(fileView(f));
  });

  app.get("/api/bridge/files/:id/preview", staff, async (req: AuthedRequest, res) => {
    const f = fileOf(req);
    if (!f) return bad(res, 404, "ไม่พบไฟล์");
    const pv = await previewOf(f);
    if (!pv) return bad(res, 404, "ไม่มีภาพตัวอย่าง");
    audit({ ...ctx(req), action: "VIEW_IMAGE", patientId: f.patientId, target: `bridge:${f.id}` });
    res.set({ "Content-Type": pv.type, "Cache-Control": "private, no-store" }).send(pv.body);
  });

  /** ไฟล์ติดตั้ง (build ด้วย npm run build:exe ใน apps/bridge แล้ววางไว้ที่ data/bridge/dbdente-bridge.exe) */
  app.get("/api/bridge/installer", staff, (_req, res) => {
    const p = installerPath();
    if (!fs.existsSync(p)) return bad(res, 404, "ยังไม่มีไฟล์ติดตั้งบนเซิร์ฟเวอร์ — ติดต่อทีม DBD");
    res.download(p, "dbdente-bridge.exe");
  });
}

const installerPath = () => path.join(config.dataDir, "bridge", "dbdente-bridge.exe");
