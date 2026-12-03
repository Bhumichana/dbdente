/**
 * ที่เก็บข้อมูล — ขั้นที่ 1 ของการย้ายไป PostgreSQL
 *
 * PostgreSQL คือข้อมูลจริง · ตอนเริ่มระบบโหลดทั้งหมดขึ้นหน่วยความจำ (getDb() ยังเป็นแบบ sync ให้โค้ดเดิมใช้ต่อได้)
 * แก้ข้อมูลในหน่วยความจำแล้ว `await save()` → เทียบกับสิ่งที่บันทึกไว้ล่าสุด เขียนเฉพาะแถวที่เปลี่ยนใน transaction เดียว
 *
 * ถ้าบันทึกไม่สำเร็จ: คืนค่าในหน่วยความจำกลับเป็นค่าที่อยู่ใน DB แล้ว throw StoreError
 * (คำขอทุกรายการที่รอบันทึกรอบเดียวกันได้ error ด้วย — "ไม่สำเร็จ = ไม่เกิดขึ้น")
 *
 * ขั้นที่ 2 (ก่อนขยายเป็นหลายร้อยคลินิก): เปลี่ยนแต่ละโมดูลให้ query DB ตรง แล้วเลิกโหลดทั้งหมดขึ้นหน่วยความจำ
 */
import path from "node:path";
import { fileURLToPath } from "node:url";
import { desc, eq, getTableColumns, sql, type Table } from "drizzle-orm";
import { drizzle, type NodePgDatabase } from "drizzle-orm/node-postgres";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import { getTableConfig, type PgColumn, type PgTable } from "drizzle-orm/pg-core";
import pg from "pg";
import { config } from "./config.js";
import * as s from "./db/schema.js";
import type { AuditEntry, Db, ToothRecord } from "./domain.js";

type Row = Record<string, unknown>;

export class StoreError extends Error {
  constructor(cause?: unknown) {
    super("บันทึกข้อมูลไม่สำเร็จ (ฐานข้อมูลไม่พร้อม) — ลองใหม่อีกครั้ง", { cause });
  }
}

const empty = (): Db => ({ clinics: [], users: [], credentials: [], passwordResets: [], signups: [], patients: [], charts: {}, imageLinks: {}, notes: [], chairs: [], appointments: [], procedures: [], invoices: [], closes: [], consentTemplates: [], consents: [], dfRules: [], dfPayouts: [], plans: [], labs: [], labCases: [], stockItems: [], stockMoves: [], bridges: [], bridgeFiles: [] });

// ---------- การจับคู่ collection ใน Db ↔ ตาราง ----------

interface Spec {
  name: string;
  table: PgTable;
  key: (o: Row) => string;
  /** ทุกออบเจกต์ใน collection นี้ (ในรูปแถวของตาราง) */
  rows: (db: Db) => Row[];
  /** ใส่/แทนที่ 1 รายการ (ใช้ตอนโหลดและตอนคืนค่า) */
  put: (db: Db, row: Row) => void;
  remove: (db: Db, key: string) => void;
}

const byId = (o: Row) => String(o.id);

function list<K extends keyof Db>(name: K, table: PgTable, key: (o: Row) => string = byId): Spec {
  const arr = (db: Db) => db[name] as unknown as Row[];
  return {
    name,
    table,
    key,
    rows: arr,
    put: (db, row) => {
      const a = arr(db);
      const i = a.findIndex((o) => key(o) === key(row));
      if (i >= 0) a[i] = row;
      else a.push(row);
    },
    remove: (db, k) => {
      const a = arr(db);
      const i = a.findIndex((o) => key(o) === k);
      if (i >= 0) a.splice(i, 1);
    },
  };
}

/** ลำดับนี้ = ลำดับการ insert (ตารางที่ถูกอ้างถึงมาก่อน) · ลบทำย้อนกลับ */
const SPECS: Spec[] = [
  list("clinics", s.clinics),
  list("users", s.users),
  list("credentials", s.credentials, (o) => String(o.userId)),
  list("passwordResets", s.passwordResets),
  list("signups", s.signups),
  list("patients", s.patients),
  {
    name: "charts",
    table: s.toothRecords,
    key: (o) => `${o.patientId}:${o.tooth}`,
    rows: (db) => Object.entries(db.charts).flatMap(([patientId, teeth]) => Object.values(teeth).map((r) => ({ patientId, ...r }))),
    put: (db, row) => {
      const { patientId, ...rec } = row;
      (db.charts[patientId as string] ??= {})[rec.tooth as number] = rec as unknown as ToothRecord;
    },
    remove: (db, k) => {
      const [patientId, tooth] = k.split(":");
      if (db.charts[patientId]) delete db.charts[patientId][Number(tooth)];
    },
  },
  {
    name: "imageLinks",
    table: s.imageLinks,
    key: (o) => String(o.sopInstanceUid),
    rows: (db) => Object.values(db.imageLinks) as unknown as Row[],
    put: (db, row) => void (db.imageLinks[row.sopInstanceUid as string] = row as never),
    remove: (db, k) => void delete db.imageLinks[k],
  },
  list("notes", s.notes),
  list("chairs", s.chairs),
  list("appointments", s.appointments),
  list("procedures", s.procedures),
  list("invoices", s.invoices),
  list("closes", s.closes),
  list("consentTemplates", s.consentTemplates),
  list("consents", s.consents),
  list("dfRules", s.dfRules, (o) => `${o.clinicId}:${o.dentistId}`),
  list("dfPayouts", s.dfPayouts),
  list("plans", s.plans),
  list("labs", s.labs),
  list("labCases", s.labCases),
  list("stockItems", s.stockItems),
  list("stockMoves", s.stockMoves),
  list("bridges", s.bridges),
  list("bridgeFiles", s.bridgeFiles),
];

/** คอลัมน์ที่ domain ไม่รู้จัก (DB สร้างเอง) */
const INTERNAL = new Set(["seq"]);

const colsCache = new Map<PgTable, Record<string, PgColumn>>();
const cols = (t: PgTable) => {
  let c = colsCache.get(t);
  if (!c) colsCache.set(t, (c = Object.fromEntries(Object.entries(getTableColumns(t)).filter(([k]) => !INTERNAL.has(k))) as Record<string, PgColumn>));
  return c;
};

/** ออบเจกต์ domain → แถว (ทุกคอลัมน์ ลำดับคงที่ ไม่มีค่า = null) · ฟิลด์ที่ไม่มีคอลัมน์ = error (กันข้อมูลหายเงียบ ๆ) */
function toRow(spec: Spec, o: Row): Row {
  const c = cols(spec.table);
  for (const k of Object.keys(o)) {
    if (!(k in c) && o[k] !== undefined) throw new Error(`[store] ${spec.name}.${k} ไม่มีคอลัมน์ใน schema — เพิ่มคอลัมน์ใน src/db/schema.ts แล้ว npm run db:generate`);
  }
  return Object.fromEntries(Object.keys(c).map((k) => [k, o[k] ?? null]));
}

/** แถว → ออบเจกต์ domain (ตัด null และคอลัมน์ภายในทิ้ง) */
function fromRow(row: Row): Row {
  return Object.fromEntries(Object.entries(row).filter(([k, v]) => v !== null && !INTERNAL.has(k)));
}

// ---------- สถานะ ----------

let pool: pg.Pool | undefined;
let orm: NodePgDatabase | undefined;
let db: Db = empty();
/** สิ่งที่อยู่ใน DB แล้ว: spec → key → JSON ของแถว */
let saved = new Map<string, Map<string, string>>();
let pendingAudit: (AuditEntry & { at: string })[] = [];
let chain: Promise<unknown> = Promise.resolve();
/** เพิ่มทุกครั้งที่คืนค่าหลังบันทึกไม่สำเร็จ — save() ที่เรียกก่อนหน้านั้นจะได้ error */
let epoch = 0;

const ormOrThrow = () => {
  if (!orm) throw new Error("[store] ยังไม่ได้เรียก initStore()");
  return orm;
};

/** connection pool ของ PostgreSQL (ใช้กับงานที่ต้อง query ตรง เช่น สำรองข้อมูล) */
export function getPool(): pg.Pool {
  if (!pool) throw new Error("[store] ยังไม่ได้เรียก initStore()");
  return pool;
}

/** รอให้การบันทึกที่ค้างอยู่เสร็จ (ก่อนสำรองข้อมูล) */
export const flushed = () => save().catch(() => undefined);

export function getDb(): Db {
  return db;
}

/** เชื่อม DB + รัน migration + โหลดข้อมูลขึ้นหน่วยความจำ — เรียกครั้งเดียวก่อนเปิดรับคำขอ */
export async function initStore() {
  if (orm) return;
  pool = new pg.Pool({ connectionString: config.databaseUrl, max: 5 });
  pool.on("error", (e) => console.error("[store] pg pool:", e.message));
  orm = drizzle(pool);
  const migrationsFolder = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "drizzle");
  await migrate(orm, { migrationsFolder });
  await load();
}

async function load() {
  const o = ormOrThrow();
  const next = empty();
  const snap = new Map<string, Map<string, string>>();
  for (const spec of SPECS) {
    const t = spec.table as PgTable & { seq: PgColumn };
    const rows = (await o.select().from(t as never).orderBy(t.seq)) as Row[];
    const m = new Map<string, string>();
    for (const r of rows) {
      const obj = fromRow(r);
      spec.put(next, obj);
      m.set(spec.key(obj), JSON.stringify(toRow(spec, obj)));
    }
    snap.set(spec.name, m);
  }
  db = next;
  saved = snap;
}

interface Changes {
  upserts: { spec: Spec; rows: Row[]; keys: string[]; json: string[] }[];
  deletes: { spec: Spec; keys: string[] }[];
}

function diff(): Changes {
  const ch: Changes = { upserts: [], deletes: [] };
  for (const spec of SPECS) {
    const before = saved.get(spec.name) ?? new Map<string, string>();
    const seen = new Set<string>();
    const u = { spec, rows: [] as Row[], keys: [] as string[], json: [] as string[] };
    for (const o of spec.rows(db)) {
      const k = spec.key(o);
      seen.add(k);
      const row = toRow(spec, o);
      const j = JSON.stringify(row);
      if (before.get(k) !== j) {
        u.rows.push(row);
        u.keys.push(k);
        u.json.push(j);
      }
    }
    if (u.rows.length) ch.upserts.push(u);
    const gone = [...before.keys()].filter((k) => !seen.has(k));
    if (gone.length) ch.deletes.push({ spec, keys: gone });
  }
  return ch;
}

const pkCache = new Map<PgTable, PgColumn[]>();
function pkColumns(t: PgTable): PgColumn[] {
  let pk = pkCache.get(t);
  if (!pk) {
    const single = Object.values(cols(t)).filter((c) => c.primary);
    pk = single.length ? single : getTableConfig(t).primaryKeys[0]?.columns;
    if (!pk?.length) throw new Error(`[store] ตาราง ${getTableConfig(t).name} ไม่มี primary key`);
    pkCache.set(t, pk);
  }
  return pk;
}

function whereKey(spec: Spec, key: string) {
  const pk = pkColumns(spec.table);
  const parts = pk.length === 1 ? [key] : key.split(":");
  return sql.join(
    pk.map((c, i) => sql`${c} = ${c.columnType === "PgInteger" ? Number(parts[i]) : parts[i]}`),
    sql` and `,
  );
}

async function write(tx: NodePgDatabase, ch: Changes, audits: AuditEntry[]) {
  for (const d of [...ch.deletes].reverse()) {
    for (const k of d.keys) await tx.delete(d.spec.table).where(whereKey(d.spec, k));
  }
  for (const u of ch.upserts) {
    const t = u.spec.table;
    const pk = pkColumns(t);
    const set = Object.fromEntries(
      Object.entries(cols(t))
        .filter(([, c]) => !pk.includes(c))
        .map(([k, c]) => [k, sql.raw(`excluded."${c.name}"`)]),
    );
    for (let i = 0; i < u.rows.length; i += 500) {
      await tx
        .insert(t)
        .values(u.rows.slice(i, i + 500) as never)
        .onConflictDoUpdate({ target: pk, set });
    }
  }
  for (let i = 0; i < audits.length; i += 500) await tx.insert(s.auditLog).values(audits.slice(i, i + 500));
}

/** คืนค่าในหน่วยความจำให้ตรงกับ DB (เฉพาะรายการที่ยังไม่ได้บันทึก) */
function revert(ch: Changes) {
  for (const u of ch.upserts) {
    const before = saved.get(u.spec.name)!;
    for (const k of u.keys) {
      const old = before.get(k);
      if (old === undefined) u.spec.remove(db, k);
      else u.spec.put(db, fromRow(JSON.parse(old)));
    }
  }
  for (const d of ch.deletes) {
    const before = saved.get(d.spec.name)!;
    for (const k of d.keys) d.spec.put(db, fromRow(JSON.parse(before.get(k)!)));
  }
}

async function flush(callerEpoch: number) {
  if (callerEpoch !== epoch) throw new StoreError("การแก้ไขถูกยกเลิก เพราะการบันทึกรอบก่อนหน้าไม่สำเร็จ");
  const ch = diff();
  const audits = pendingAudit;
  pendingAudit = [];
  if (!ch.upserts.length && !ch.deletes.length && !audits.length) return;
  try {
    await ormOrThrow().transaction((tx) => write(tx as unknown as NodePgDatabase, ch, audits));
  } catch (e) {
    pendingAudit = [...audits, ...pendingAudit];
    revert(ch);
    epoch++;
    const err = e as Error & { code?: string; cause?: { code?: string; message?: string } };
    console.error("[store] บันทึกไม่สำเร็จ คืนค่าข้อมูลแล้ว:", err.code ?? err.cause?.code ?? (err.message || err.cause?.message || err.name));
    throw new StoreError(e);
  }
  for (const u of ch.upserts) {
    const m = saved.get(u.spec.name)!;
    u.keys.forEach((k, i) => m.set(k, u.json[i]));
  }
  for (const d of ch.deletes) {
    const m = saved.get(d.spec.name)!;
    for (const k of d.keys) m.delete(k);
  }
}

/**
 * บันทึกทุกการเปลี่ยนแปลงในหน่วยความจำลง DB (เรียงคิว ทีละรอบ)
 * ต้อง `await` ก่อนตอบผู้ใช้ — ถ้า throw (StoreError) การแก้ไขถูกคืนค่าแล้ว
 */
export function save(): Promise<void> {
  const e = epoch;
  const p = chain.then(() => flush(e));
  chain = p.catch(() => undefined);
  return p;
}

let auditScheduled = false;
/** บันทึก audit (เข้าคิว บันทึกพร้อม save รอบถัดไป หรือภายในไม่กี่มิลลิวินาที) */
export function audit(entry: Omit<AuditEntry, "at"> & { at?: string }) {
  pendingAudit.push({ ...entry, at: entry.at ?? new Date().toISOString() });
  if (auditScheduled) return;
  auditScheduled = true;
  setImmediate(() => {
    auditScheduled = false;
    save().catch(() => undefined); // ล้มเหลว = audit ยังอยู่ในคิว รอบันทึกรอบหน้า
  });
}

export async function readAudit(clinicId: string, limit = 200): Promise<AuditEntry[]> {
  await save().catch(() => undefined);
  const rows = await ormOrThrow()
    .select()
    .from(s.auditLog)
    .where(eq(s.auditLog.clinicId, clinicId))
    .orderBy(desc(s.auditLog.seq))
    .limit(limit);
  return rows.map((r) => fromRow(r as Row) as unknown as AuditEntry);
}

/** ล้างข้อมูลทั้งหมดแล้วใส่ชุดใหม่ (ใช้ตอน seed) — รวม audit log */
export async function replaceDb(next: Db) {
  await chain;
  const o = ormOrThrow();
  db = { ...empty(), ...next }; // ไฟล์เก่าอาจไม่มี collection ใหม่
  saved = new Map(SPECS.map((sp) => [sp.name, new Map()]));
  const ch = diff();
  const tables = [...SPECS.map((sp) => sp.table), s.auditLog] as Table[];
  await o.transaction(async (tx) => {
    await tx.execute(sql`truncate ${sql.join(tables.map((t) => sql`${t}`), sql`, `)} restart identity`);
    await write(tx as unknown as NodePgDatabase, ch, []);
  });
  for (const u of ch.upserts) u.keys.forEach((k, i) => saved.get(u.spec.name)!.set(k, u.json[i]));
}

/** รอให้บันทึกที่ค้างเสร็จ แล้วปิดการเชื่อมต่อ (สคริปต์ / ตอนปิดระบบ) */
export async function closeStore() {
  await save().catch(() => undefined);
  await pool?.end();
  pool = undefined;
  orm = undefined;
}
