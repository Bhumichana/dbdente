/**
 * สำรองข้อมูลอัตโนมัติ
 *
 * ทุกวันเวลา BACKUP_TIME (ค่าเริ่มต้น 02:30 เวลาไทย) + สำรองชดเชยเมื่อเปิดระบบแล้วพบว่าไม่ได้สำรองเกิน 26 ชม. (เช่น NAS ปิดตอนกลางคืน)
 * 1. อ่านทุกตารางใน PostgreSQL ภายใน transaction เดียว (REPEATABLE READ) → ข้อมูลทุกตารางเป็นจุดเวลาเดียวกัน
 *    ใช้ row_to_json / json_populate_recordset ของ PostgreSQL เอง (ไม่ต้องลง pg_dump — ใช้บน NAS ได้)
 * 2. รวมไฟล์พักของ Local Bridge (data/bridge-staging — ไฟล์รอจับคู่มีอยู่ที่นี่ที่เดียว)
 * 3. บีบอัด + เข้ารหัส AES-256-GCM → ไฟล์ .dbk ในเครื่อง (BACKUP_DIR) → อัปโหลดขึ้น Cloud Storage แบบ S3
 * 4. เก็บย้อนหลัง: รายวัน 7 · รายสัปดาห์ 4 · รายเดือน 12 (ทั้งในเครื่องและบน Cloud)
 * ล้มเหลว → บันทึกสถานะ + อีเมลแจ้ง BACKUP_ALERT_EMAIL
 *
 * ไม่รวม: ภาพใน PACS — สำรองแยกแบบเพิ่มทีละภาพทุกชั่วโมง (ดู pacs.ts)
 */
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { drizzle } from "drizzle-orm/node-postgres";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import pg from "pg";
import { config } from "../config.js";
import { sendMail } from "../mailer.js";
import { flushed, getPool } from "../store.js";
import { checkIntegrity, decryptTo, keyId, openArchive, untar, writeArchive, type Entry } from "./archive.js";
import { deleteObject, getFile, listObjects, putFile, s3Configured } from "./s3.js";

export { decryptTo, s3Configured };
export type Kind = "daily" | "manual" | "pre-restore";

const MIGRATIONS = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..", "drizzle");
const STAGING = () => path.join(config.dataDir, "bridge-staging");
const STATUS = () => path.join(config.backup.dir, "status.json");
const RE = /^(.+)-(\d{8})-(\d{6})-(daily|manual|pre-restore)\.dbk$/;

export interface Manifest {
  format: 1;
  name: string;
  kind: Kind;
  createdAt: string;
  keyId: string;
  migrations: string[];
  tables: Record<string, number>;
  files: { count: number; bytes: number };
}

export interface BackupStatus {
  lastAttemptAt?: string;
  lastSuccessAt?: string;
  lastError?: string;
  lastFile?: string;
  lastSize?: number;
  durationMs?: number;
  offsite: { configured: boolean; lastUploadAt?: string; lastError?: string };
  localCount?: number;
  remoteCount?: number;
  nextRunAt?: string;
}

// ---------- กุญแจ ----------

/** กุญแจ AES-256 · ไม่ตั้ง BACKUP_KEY = สร้างไฟล์ในเครื่อง (insecure: กุญแจอยู่ที่เดียวกับข้อมูล) */
export function loadKey(): { key: Buffer; insecure: boolean } {
  if (config.backup.key) {
    const key = Buffer.from(config.backup.key, "base64");
    if (key.length !== 32) throw new Error("BACKUP_KEY ต้องเป็น base64 ของ 32 ไบต์ (สร้างด้วย npm run backup -- keygen)");
    return { key, insecure: false };
  }
  const file = path.join(config.dataDir, "backup.key");
  if (!fs.existsSync(file)) {
    fs.mkdirSync(config.dataDir, { recursive: true });
    fs.writeFileSync(file, crypto.randomBytes(32).toString("base64"), { mode: 0o600 });
    console.warn(`[backup] ⚠ ไม่ได้ตั้ง BACKUP_KEY — สร้างกุญแจไว้ที่ ${file} (ใช้ตอนพัฒนาเท่านั้น: เครื่องเสีย = ไฟล์สำรองเปิดไม่ได้)`);
  }
  return { key: Buffer.from(fs.readFileSync(file, "utf8").trim(), "base64"), insecure: true };
}

// ---------- สถานะ ----------

export function readStatus(): BackupStatus {
  try {
    return { offsite: { configured: s3Configured() }, ...JSON.parse(fs.readFileSync(STATUS(), "utf8")) };
  } catch {
    return { offsite: { configured: s3Configured() } };
  }
}
function writeStatus(patch: Partial<BackupStatus>) {
  const next = { ...readStatus(), ...patch, offsite: { ...readStatus().offsite, ...patch.offsite, configured: s3Configured() } };
  fs.mkdirSync(config.backup.dir, { recursive: true });
  fs.writeFileSync(STATUS(), JSON.stringify(next, null, 2));
  return next;
}

// ---------- อ่านฐานข้อมูล ----------

/** ตารางใน schema public เรียงให้ตารางที่ถูกอ้างถึง (FK) มาก่อน */
async function tablesInOrder(c: pg.PoolClient | pg.Client) {
  const t = await c.query<{ name: string }>("select table_name as name from information_schema.tables where table_schema = 'public' and table_type = 'BASE TABLE' order by 1");
  const fk = await c.query<{ child: string; parent: string }>(
    "select cl.relname as child, pr.relname as parent from pg_constraint k join pg_class cl on cl.oid = k.conrelid join pg_class pr on pr.oid = k.confrelid where k.contype = 'f' and k.connamespace = 'public'::regnamespace",
  );
  const names = t.rows.map((r) => r.name);
  const deps = new Map(names.map((n) => [n, new Set(fk.rows.filter((r) => r.child === n && r.parent !== n).map((r) => r.parent))]));
  const out: string[] = [];
  const visit = (n: string, stack = new Set<string>()) => {
    if (out.includes(n) || stack.has(n)) return;
    stack.add(n);
    for (const p of deps.get(n) ?? []) visit(p, stack);
    out.push(n);
  };
  names.forEach((n) => visit(n));
  return out;
}

const q = (name: string) => `"${name.replace(/"/g, '""')}"`;

async function migrationHashes(c: pg.PoolClient | pg.Client) {
  const r = await c.query<{ hash: string }>("select hash from drizzle.__drizzle_migrations order by created_at, id");
  return r.rows.map((x) => x.hash);
}

async function snapshot() {
  const c = await getPool().connect();
  try {
    await c.query("begin isolation level repeatable read read only");
    const tables: Record<string, Buffer> = {};
    const counts: Record<string, number> = {};
    for (const t of await tablesInOrder(c)) {
      const r = await c.query<{ j: string }>(`select row_to_json(x)::text as j from ${q(t)} x`);
      counts[t] = r.rowCount ?? 0;
      tables[t] = Buffer.from(r.rows.map((x) => x.j).join("\n"), "utf8");
    }
    const migrations = await migrationHashes(c);
    await c.query("commit");
    return { tables, counts, migrations };
  } catch (e) {
    await c.query("rollback").catch(() => undefined);
    throw e;
  } finally {
    c.release();
  }
}

async function walk(dir: string, base = dir): Promise<{ rel: string; abs: string; size: number }[]> {
  const out: { rel: string; abs: string; size: number }[] = [];
  let entries: fs.Dirent[];
  try {
    entries = await fs.promises.readdir(dir, { withFileTypes: true });
  } catch {
    return out;
  }
  for (const e of entries) {
    const abs = path.join(dir, e.name);
    if (e.isDirectory()) out.push(...(await walk(abs, base)));
    else if (e.isFile() && !e.name.endsWith(".part")) out.push({ rel: path.relative(base, abs).split(path.sep).join("/"), abs, size: (await fs.promises.stat(abs)).size });
  }
  return out;
}

// ---------- สร้างไฟล์สำรอง ----------

const stamp = (d: Date) => {
  const th = new Date(d.getTime() + 7 * 3600_000).toISOString(); // เวลาไทยในชื่อไฟล์
  return `${th.slice(0, 10).replaceAll("-", "")}-${th.slice(11, 19).replaceAll(":", "")}`;
};

let running: Promise<string> | undefined;

/** สำรองทันที → path ของไฟล์ .dbk (ถ้ากำลังสำรองอยู่ จะรอรอบเดิม) */
export function runBackup(kind: Kind = "manual"): Promise<string> {
  return (running ??= doBackup(kind).finally(() => (running = undefined)));
}
export const backupRunning = () => Boolean(running);

async function doBackup(kind: Kind): Promise<string> {
  const started = Date.now();
  writeStatus({ lastAttemptAt: new Date(started).toISOString() });
  try {
    const { key } = loadKey();
    await flushed();
    const snap = await snapshot();
    const files = await walk(STAGING());
    const manifest: Manifest = {
      format: 1,
      name: config.backup.name,
      kind,
      createdAt: new Date(started).toISOString(),
      keyId: keyId(key).toString("hex"),
      migrations: snap.migrations,
      tables: snap.counts,
      files: { count: files.length, bytes: files.reduce((n, f) => n + f.size, 0) },
    };
    const m = Buffer.from(JSON.stringify(manifest, null, 2));
    const entries: Entry[] = [
      { name: "manifest.json", size: m.length, body: () => [m] },
      ...Object.entries(snap.tables).map(([t, b]) => ({ name: `db/${t}.jsonl`, size: b.length, body: () => [b] })),
      ...files.map((f) => ({ name: `files/bridge-staging/${f.rel}`, size: f.size, body: () => fs.createReadStream(f.abs) as AsyncIterable<Buffer> })),
    ];
    fs.mkdirSync(config.backup.dir, { recursive: true });
    const name = `${config.backup.name}-${stamp(new Date(started))}-${kind}.dbk`;
    const file = path.join(config.backup.dir, name);
    await writeArchive(`${file}.part`, key, entries);
    await fs.promises.rename(`${file}.part`, file);
    const size = (await fs.promises.stat(file)).size;

    let offsite: BackupStatus["offsite"] = { configured: s3Configured() };
    if (s3Configured()) {
      try {
        await putFile(file, name);
        offsite = { ...offsite, lastUploadAt: new Date().toISOString(), lastError: undefined };
      } catch (e) {
        offsite = { ...offsite, lastError: (e as Error).message };
        void alert(`อัปโหลดไฟล์สำรองขึ้น Cloud ไม่สำเร็จ: ${(e as Error).message}\nไฟล์ยังอยู่ในเครื่อง: ${file}`);
      }
    }
    const kept = await applyRetention();
    writeStatus({ lastSuccessAt: new Date().toISOString(), lastError: undefined, lastFile: name, lastSize: size, durationMs: Date.now() - started, offsite, ...kept });
    console.log(`[backup] ✓ ${name} (${(size / 1024 / 1024).toFixed(1)} MB, ${Date.now() - started} ms)${s3Configured() ? (offsite.lastError ? " · ✗ Cloud" : " · ✓ Cloud") : ""}`);
    return file;
  } catch (e) {
    const msg = (e as Error).message;
    writeStatus({ lastError: msg, durationMs: Date.now() - started });
    console.error(`[backup] ✗ สำรองไม่สำเร็จ: ${msg}`);
    void alert(`สำรองข้อมูลไม่สำเร็จ: ${msg}`);
    throw e;
  }
}

// ---------- เก็บย้อนหลัง (7 วัน / 4 สัปดาห์ / 12 เดือน) ----------

export function parseName(name: string) {
  const m = name.match(RE);
  if (!m) return null;
  const [, sys, d, t, kind] = m;
  return { sys, kind: kind as Kind, at: new Date(`${d.slice(0, 4)}-${d.slice(4, 6)}-${d.slice(6, 8)}T${t.slice(0, 2)}:${t.slice(2, 4)}:${t.slice(4, 6)}+07:00`) };
}

/** ชื่อไฟล์ที่ต้องเก็บ: ล่าสุดของแต่ละวัน (7) / สัปดาห์ (4) / เดือน (12) + pre-restore 30 วัน + ไฟล์ล่าสุดเสมอ */
export function selectKeep(names: string[], now = new Date()) {
  const items = names
    .map((n) => ({ n, p: parseName(n) }))
    .filter((x) => x.p && x.p.sys === config.backup.name)
    .sort((a, b) => b.p!.at.getTime() - a.p!.at.getTime());
  const keep = new Set<string>();
  // pre-restore = สำเนากันพลาดก่อนกู้คืน: เก็บแยก 30 วัน ไม่แย่งช่องรายวัน/สัปดาห์/เดือน (ไม่งั้นไฟล์ที่เพิ่งใช้กู้คืนจะถูกลบ)
  const regular = items.filter((x) => x.p!.kind !== "pre-restore");
  if (regular[0]) keep.add(regular[0].n);
  const th = (d: Date) => new Date(d.getTime() + 7 * 3600_000);
  const bucket = (fn: (d: Date) => string, limit: number) => {
    const seen = new Set<string>();
    for (const { n, p } of regular) {
      const k = fn(th(p!.at));
      if (seen.has(k)) continue;
      if (seen.size >= limit) break;
      seen.add(k);
      keep.add(n);
    }
  };
  bucket((d) => d.toISOString().slice(0, 10), 7);
  bucket((d) => {
    const t = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()));
    t.setUTCDate(t.getUTCDate() + 4 - (t.getUTCDay() || 7)); // ISO week
    const y = t.getUTCFullYear();
    return `${y}-W${Math.ceil(((t.getTime() - Date.UTC(y, 0, 1)) / 864e5 + 1) / 7)}`;
  }, 4);
  bucket((d) => d.toISOString().slice(0, 7), 12);
  for (const { n, p } of items) if (p!.kind === "pre-restore" && now.getTime() - p!.at.getTime() < 30 * 864e5) keep.add(n);
  return { keep, all: items.map((x) => x.n) };
}

async function applyRetention() {
  const local = (await fs.promises.readdir(config.backup.dir)).filter((n) => n.endsWith(".dbk"));
  const l = selectKeep(local);
  for (const n of l.all) if (!l.keep.has(n)) await fs.promises.rm(path.join(config.backup.dir, n), { force: true });
  let remoteCount: number | undefined;
  if (s3Configured()) {
    try {
      const objs = await listObjects("", true);
      const names = objs.map((o) => o.key.slice(config.backup.s3.prefix.length)).filter((n) => !n.includes("/"));
      const r = selectKeep(names);
      for (const n of r.all) if (!r.keep.has(n)) await deleteObject(n);
      remoteCount = r.keep.size;
    } catch (e) {
      console.error("[backup] จัดการไฟล์เก่าบน Cloud ไม่สำเร็จ:", (e as Error).message);
    }
  }
  return { localCount: l.keep.size, remoteCount };
}

export async function listBackups() {
  const local = fs.existsSync(config.backup.dir)
    ? (await fs.promises.readdir(config.backup.dir)).filter((n) => RE.test(n)).map((n) => ({ name: n, size: fs.statSync(path.join(config.backup.dir, n)).size }))
    : [];
  const remote = s3Configured()
    ? (await listObjects("", true)).map((o) => ({ name: o.key.slice(config.backup.s3.prefix.length), size: o.size })).filter((o) => RE.test(o.name))
    : [];
  return { local, remote };
}

/** หาไฟล์: path ตรง ๆ / ชื่อในโฟลเดอร์สำรอง / ดาวน์โหลดจาก Cloud */
export async function locate(nameOrPath: string) {
  if (fs.existsSync(nameOrPath)) return nameOrPath;
  const local = path.join(config.backup.dir, path.basename(nameOrPath));
  if (fs.existsSync(local)) return local;
  if (!s3Configured()) throw new Error(`ไม่พบไฟล์ ${nameOrPath}`);
  console.log(`ดาวน์โหลด ${nameOrPath} จาก Cloud…`);
  fs.mkdirSync(config.backup.dir, { recursive: true });
  await getFile(path.basename(nameOrPath), local);
  return local;
}

// ---------- อ่านไฟล์สำรอง ----------

interface Loaded {
  manifest: Manifest;
  tables: Map<string, Buffer>;
  files: { rel: string; body: Buffer }[];
}

/** ถอดรหัสและอ่านทั้งไฟล์ (ตรวจ auth tag ครบก่อนคืนค่า — ไฟล์เสีย/ถูกแก้จะ error ตรงนี้ ก่อนแตะฐานข้อมูล) */
export async function load(file: string, key: Buffer): Promise<Loaded> {
  return friendly(() => loadRaw(file, key));
}

/** error ระดับต่ำ (gzip/GCM) → ข้อความที่คนอ่านเข้าใจ */
async function friendly<T>(fn: () => Promise<T>): Promise<T> {
  try {
    return await fn();
  } catch (e) {
    const msg = (e as Error).message;
    if (/authenticate|Unsupported state|incorrect header|invalid (distance|block|stored|code)|unexpected end|header check|tar ขาด/i.test(msg))
      throw new Error("ไฟล์สำรองเสียหรือถูกแก้ไข — ตรวจความสมบูรณ์ไม่ผ่าน (ใช้ไฟล์ชุดอื่น)");
    throw e;
  }
}

async function loadRaw(file: string, key: Buffer): Promise<Loaded> {
  let manifest: Manifest | undefined;
  const tables = new Map<string, Buffer>();
  const files: Loaded["files"] = [];
  for await (const e of untar(await openArchive(file, key))) {
    if (e.name === "manifest.json") manifest = JSON.parse(e.body.toString("utf8"));
    else if (e.name.startsWith("db/") && e.name.endsWith(".jsonl")) tables.set(e.name.slice(3, -6), e.body);
    else if (e.name.startsWith("files/bridge-staging/")) files.push({ rel: e.name.slice("files/bridge-staging/".length), body: e.body });
  }
  if (!manifest || manifest.format !== 1) throw new Error("ไม่พบ manifest ในไฟล์สำรอง");
  for (const [t, n] of Object.entries(manifest.tables)) {
    const rows = tables.get(t)?.length ? tables.get(t)!.toString("utf8").split("\n").length : 0;
    if (rows !== n) throw new Error(`จำนวนแถวของ ${t} ไม่ตรงกับ manifest (${rows} ≠ ${n})`);
  }
  return { manifest, tables, files };
}

export async function verify(file: string) {
  const { key } = loadKey();
  await friendly(() => checkIntegrity(file, key));
  return (await load(file, key)).manifest;
}

// ---------- กู้คืน ----------

/** ใส่ข้อมูลจากไฟล์สำรองลงฐานข้อมูล (ล้างของเดิมทั้งหมดใน transaction เดียว — ล้มกลางทาง = ไม่มีอะไรเปลี่ยน) */
/** คอลัมน์ของตารางที่มีในไฟล์สำรอง (ไฟล์เก่าไม่มีคอลัมน์ที่เพิ่มทีหลัง) · เรียงตามตารางปัจจุบัน ใส่เครื่องหมายคำพูดแล้ว */
async function fileColumns(c: pg.PoolClient | pg.Client, t: string, firstRow: string) {
  const have = new Set(Object.keys(JSON.parse(firstRow) as object));
  const r = await c.query<{ name: string }>("select column_name as name from information_schema.columns where table_schema = 'public' and table_name = $1 order by ordinal_position", [t]);
  return r.rows
    .map((x) => x.name)
    .filter((n) => have.has(n))
    .map(q)
    .join(", ");
}

async function restoreInto(c: pg.PoolClient | pg.Client, data: Loaded) {
  const current = await migrationHashes(c);
  const mine = data.manifest.migrations;
  if (mine.length > current.length || mine.some((h, i) => current[i] !== h))
    throw new Error(`ไฟล์สำรองมาจากระบบเวอร์ชันใหม่กว่า/ต่างจากที่ติดตั้งอยู่ (migration ${mine.length} vs ${current.length}) — อัปเดตระบบก่อนกู้คืน`);
  const order = await tablesInOrder(c);
  await c.query("begin");
  try {
    await c.query(`truncate ${order.map(q).join(", ")} restart identity cascade`);
    for (const t of order) {
      const body = data.tables.get(t);
      if (!body?.length) continue;
      const rows = body.toString("utf8").split("\n");
      // ใส่เฉพาะคอลัมน์ที่มีในไฟล์ — ไฟล์สำรองเก่า (ก่อนเพิ่มคอลัมน์ใหม่) ได้ค่า default ของคอลัมน์นั้น ไม่ใช่ null
      const cols = await fileColumns(c, t, rows[0]);
      for (let i = 0; i < rows.length; i += 500) {
        await c.query(`insert into ${q(t)} (${cols}) select ${cols} from json_populate_recordset(null::${q(t)}, $1::json)`, [`[${rows.slice(i, i + 500).join(",")}]`]);
      }
    }
    // ตั้งตัวนับ seq ต่อจากค่าสูงสุด
    const seqs = await c.query<{ t: string; col: string; s: string }>(
      "select c.table_name as t, c.column_name as col, pg_get_serial_sequence(quote_ident(c.table_name), c.column_name) as s from information_schema.columns c where c.table_schema = 'public' and c.column_default like 'nextval%'",
    );
    for (const { t, col, s } of seqs.rows) if (s) await c.query(`select setval($1, coalesce((select max(${q(col)}) from ${q(t)}), 0) + 1, false)`, [s]);
    // API ที่ยังเปิดอยู่ (ถ้ามี) ทิ้งข้อมูลในหน่วยความจำของทุกคลินิก
    await c.query("select pg_notify('dbdente_clinic', '*:0:restore')");
    await c.query("commit");
  } catch (e) {
    await c.query("rollback").catch(() => undefined);
    throw e;
  }
}

async function counts(c: pg.PoolClient | pg.Client, tables: string[]) {
  const out: Record<string, number> = {};
  for (const t of tables) out[t] = Number((await c.query(`select count(*)::int as n from ${q(t)}`)).rows[0].n);
  return out;
}

/**
 * กู้คืนลงฐานข้อมูลหลัก (API ต้องหยุดอยู่ — มันเก็บข้อมูลไว้ในหน่วยความจำ)
 * สำรองสถานะปัจจุบันไว้ก่อนเสมอ (kind = pre-restore)
 */
export async function restore(file: string) {
  const { key } = loadKey();
  const data = await load(file, key);
  const safety = await runBackup("pre-restore");
  console.log(`สำรองข้อมูลปัจจุบันไว้ก่อนแล้ว: ${path.basename(safety)}`);
  const c = await getPool().connect();
  try {
    await restoreInto(c, data);
    const got = await counts(c, Object.keys(data.manifest.tables));
    for (const [t, n] of Object.entries(data.manifest.tables)) if (got[t] !== n) throw new Error(`กู้คืน ${t} ได้ ${got[t]} แถว (ควรเป็น ${n})`);
  } finally {
    c.release();
  }
  // ไฟล์พัก Bridge: ของเดิมย้ายไปเก็บไว้ ไม่ลบ
  const staging = STAGING();
  if (fs.existsSync(staging)) await fs.promises.rename(staging, `${staging}.before-restore-${stamp(new Date())}`);
  for (const f of data.files) {
    const dest = path.join(staging, ...f.rel.split("/"));
    await fs.promises.mkdir(path.dirname(dest), { recursive: true });
    await fs.promises.writeFile(dest, f.body);
  }
  return data.manifest;
}

/**
 * ทดสอบกู้คืนจริงในฐานข้อมูลชั่วคราว (ไม่แตะข้อมูลจริง): สร้าง DB ใหม่ → migrate → กู้คืน → นับแถว → ลบ DB
 * ใช้พิสูจน์ว่าไฟล์สำรองใช้ได้จริง ไม่ใช่แค่ "มีไฟล์"
 */
export async function verifyDeep(file: string) {
  const { key } = loadKey();
  await friendly(() => checkIntegrity(file, key));
  const data = await load(file, key);
  const dbName = `dbdente_verify_${crypto.randomBytes(4).toString("hex")}`;
  const admin = getPool();
  await admin.query(`create database ${q(dbName)}`);
  const url = new URL(config.databaseUrl);
  url.pathname = `/${dbName}`;
  const pool = new pg.Pool({ connectionString: url.toString(), max: 2 });
  try {
    await migrate(drizzle(pool), { migrationsFolder: MIGRATIONS });
    const c = await pool.connect();
    try {
      await restoreInto(c, data);
      const got = await counts(c, Object.keys(data.manifest.tables));
      const diff = Object.entries(data.manifest.tables).filter(([t, n]) => got[t] !== n);
      if (diff.length) throw new Error(`จำนวนแถวไม่ตรง: ${diff.map(([t, n]) => `${t} ${got[t]}/${n}`).join(", ")}`);
      // เทียบเนื้อหาทุกแถว: ข้อมูลที่กู้คืนแล้วต้องเหมือนในไฟล์ทุกตัวอักษร (วันที่ ตัวเลข ภาษาไทย JSON)
      // (เทียบเฉพาะคอลัมน์ที่มีในไฟล์ — คอลัมน์ที่เพิ่มหลังวันสำรองได้ค่า default)
      for (const t of Object.keys(data.manifest.tables)) {
        const orig = (data.tables.get(t)?.length ? data.tables.get(t)!.toString("utf8").split("\n") : []).sort();
        const cols = orig.length ? await fileColumns(c, t, orig[0]) : "*";
        const back = (await c.query<{ j: string }>(`select row_to_json(x)::text as j from (select ${cols} from ${q(t)}) x`)).rows.map((r) => r.j).sort();
        const bad = orig.findIndex((line, i) => line !== back[i]);
        if (bad >= 0) throw new Error(`ข้อมูลตาราง ${t} ที่กู้คืนไม่ตรงกับไฟล์สำรอง (แถว ${bad + 1})`);
      }
      return { manifest: data.manifest, restored: got };
    } finally {
      c.release();
    }
  } finally {
    await pool.end();
    await admin.query(`drop database if exists ${q(dbName)} with (force)`);
  }
}

// ---------- ตั้งเวลา ----------

const lastAlert = new Map<string, number>();
/** อีเมลแจ้งทีม (แต่ละเรื่องไม่เกิน 1 ฉบับ / 6 ชม.) */
export async function alert(text: string, topic = "db", subject = "สำรองข้อมูลมีปัญหา") {
  if (!config.backup.alertEmail || Date.now() - (lastAlert.get(topic) ?? 0) < 6 * 3600_000) return;
  lastAlert.set(topic, Date.now());
  await sendMail(config.backup.alertEmail, `[DBDenté] ${subject} (${config.backup.name})`, text).catch((e) =>
    console.error("[backup] ส่งอีเมลแจ้งเตือนไม่สำเร็จ:", (e as Error).message),
  );
}

/** เวลารอบถัดไป (เวลาไทย = UTC+7 ไม่มีเวลาออมแสง) */
export function nextRun(now = new Date()) {
  const [h, m] = config.backup.time.split(":").map(Number);
  const t = new Date(now);
  t.setUTCHours(h - 7, m, 0, 0);
  while (t <= now) t.setUTCDate(t.getUTCDate() + 1);
  return t;
}

export function startBackupScheduler() {
  if (!config.backup.enabled) return console.log("[backup] ปิดอยู่ (BACKUP_ENABLED=false)");
  const { insecure } = loadKey();
  if (insecure) console.warn("[backup] ⚠ ไม่ได้ตั้ง BACKUP_KEY — ห้ามใช้แบบนี้กับข้อมูลผู้ป่วยจริง");
  if (!s3Configured()) console.warn("[backup] ⚠ ยังไม่ได้ตั้ง Cloud Storage (BACKUP_S3_*) — สำรองไว้ในเครื่องอย่างเดียว");
  const schedule = () => {
    const at = nextRun();
    writeStatus({ nextRunAt: at.toISOString() });
    setTimeout(() => void runBackup("daily").catch(() => undefined).finally(schedule), at.getTime() - Date.now()).unref();
  };
  schedule();
  // ไม่ได้สำรองเกิน 26 ชม. (เช่น เครื่องปิดตอนกลางคืน) → สำรองชดเชยใน 2 นาที
  const last = readStatus().lastSuccessAt;
  if (!last || Date.now() - Date.parse(last) > 26 * 3600_000) {
    console.log("[backup] ไม่ได้สำรองเกิน 26 ชม. — จะสำรองชดเชยใน 2 นาที");
    setTimeout(() => void runBackup("daily").catch(() => undefined), 2 * 60_000).unref();
  }
}
