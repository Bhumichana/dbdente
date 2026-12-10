/**
 * ที่เก็บข้อมูล — ขั้นที่ 2: โหลดเฉพาะคลินิกที่ใช้งาน + กันชนกันหลายเครื่อง + RLS
 *
 * PostgreSQL คือข้อมูลจริง · ข้อมูลแต่ละคลินิกเป็น "ส่วน" (partition) ในหน่วยความจำ
 *  - คำขอของคลินิก A → โหลดเฉพาะแถวของ A (ครั้งแรก) แล้วทำงานในบริบทของ A
 *    getDb() คืนข้อมูลของ A เท่านั้น — โค้ดที่ลืมกรอง clinicId ก็มองไม่เห็นคลินิกอื่น
 *  - แก้ข้อมูลในหน่วยความจำแล้ว `await save()` → เขียนเฉพาะแถวที่เปลี่ยนใน transaction เดียว
 *  - กันชนกัน: clinics.rev เพิ่มทุกครั้งที่บันทึก · ตอนบันทึกล็อกแถวคลินิกแล้วเทียบ rev
 *    ไม่ตรง (เครื่องอื่นแก้ไปก่อน) → คืนค่า แล้ว throw StoreConflictError (409) · โหลดใหม่ในคำขอถัดไป
 *  - เครื่องอื่นบันทึก → แจ้งผ่าน LISTEN/NOTIFY ให้ทิ้งข้อมูลเก่าของคลินิกนั้น
 *  - คลินิกที่ไม่มีคนใช้เกิน 30 นาที → ปล่อยออกจากหน่วยความจำ
 *  - RLS: transaction ของคลินิกใช้ role dbdente_tenant + app.clinic_id → ฐานข้อมูลเองกันข้ามคลินิก
 *
 * ถ้าบันทึกไม่สำเร็จ: คืนค่าในหน่วยความจำกลับเป็นค่าที่อยู่ใน DB แล้ว throw StoreError
 * (คำขอที่รอบันทึกรอบเดียวกันของคลินิกนั้นได้ error ด้วย — "ไม่สำเร็จ = ไม่เกิดขึ้น")
 */
import { AsyncLocalStorage } from "node:async_hooks";
import { newMainBranch } from "./branches.js";
import crypto from "node:crypto";
import path from "node:path";
import { fileURLToPath } from "node:url";
import type { NextFunction, Request, Response } from "express";
import { desc, eq, getTableColumns, sql, type SQL, type Table } from "drizzle-orm";
import { drizzle, type NodePgDatabase } from "drizzle-orm/node-postgres";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import { getTableConfig, type PgColumn, type PgTable } from "drizzle-orm/pg-core";
import pg from "pg";
import { config } from "./config.js";
import * as s from "./db/schema.js";
import type { AuditEntry, Clinic, Db, ToothRecord } from "./domain.js";

type Row = Record<string, unknown>;

export class StoreError extends Error {
  constructor(cause?: unknown, message = "บันทึกข้อมูลไม่สำเร็จ (ฐานข้อมูลไม่พร้อม) — ลองใหม่อีกครั้ง") {
    super(message, { cause });
  }
}

/** เครื่องอื่นบันทึกข้อมูลของคลินิกนี้ไปก่อน — การแก้ไขนี้ถูกยกเลิก ให้ผู้ใช้ลองใหม่ */
export class StoreConflictError extends StoreError {
  constructor() {
    super(undefined, "ข้อมูลเพิ่งถูกแก้ไขจากอีกเครื่อง — การแก้ไขนี้ยังไม่ถูกบันทึก กรุณาลองใหม่อีกครั้ง");
  }
}

const empty = (): Db => ({ clinics: [], users: [], credentials: [], passwordResets: [], signups: [], patients: [], charts: {}, imageLinks: {}, notes: [], chairs: [], appointments: [], procedures: [], invoices: [], closes: [], consentTemplates: [], consents: [], shifts: [], dfRules: [], payeeAccounts: [], dfPayouts: [], plans: [], treatmentPlans: [], labs: [], labCases: [], stockItems: [], stockMoves: [], bridges: [], bridgeFiles: [], lineChannels: [], branches: [] });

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
  /** เงื่อนไขเลือกแถวของคลินิกเดียว */
  scope: (clinicId: string) => SQL;
  /** คลินิกเจ้าของแถว (undefined = ดูจากผู้ป่วย — RLS ตรวจให้) */
  owner: (o: Row) => unknown;
}

const byId = (o: Row) => String(o.id);

function list<K extends keyof Db>(name: K, table: PgTable, key: (o: Row) => string = byId): Spec {
  const arr = (db: Db) => db[name] as unknown as Row[];
  const c = getTableColumns(table) as Record<string, PgColumn>;
  const isClinics = table === s.clinics;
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
    scope: (id) => eq(isClinics ? c.id : c.clinicId, id),
    owner: (o) => (isClinics ? o.id : o.clinicId),
  };
}

const ofPatientsIn = (col: PgColumn) => (id: string) => sql`${col} in (select ${s.patients.id} from ${s.patients} where ${s.patients.clinicId} = ${id})`;

/** ข้อมูลของคลินิก · ลำดับนี้ = ลำดับการ insert (ตารางที่ถูกอ้างถึงมาก่อน) · ลบทำย้อนกลับ */
const CLINIC_SPECS: Spec[] = [
  list("clinics", s.clinics),
  list("branches", s.branches),
  list("users", s.users),
  list("credentials", s.credentials, (o) => String(o.userId)),
  list("passwordResets", s.passwordResets),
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
    scope: ofPatientsIn(s.toothRecords.patientId),
    owner: () => undefined,
  },
  {
    name: "imageLinks",
    table: s.imageLinks,
    key: (o) => String(o.sopInstanceUid),
    rows: (db) => Object.values(db.imageLinks) as unknown as Row[],
    put: (db, row) => void (db.imageLinks[row.sopInstanceUid as string] = row as never),
    remove: (db, k) => void delete db.imageLinks[k],
    scope: ofPatientsIn(s.imageLinks.patientId),
    owner: () => undefined,
  },
  list("notes", s.notes),
  list("chairs", s.chairs),
  list("appointments", s.appointments),
  list("procedures", s.procedures),
  list("invoices", s.invoices),
  list("closes", s.closes),
  list("consentTemplates", s.consentTemplates),
  list("consents", s.consents),
  list("shifts", s.shifts),
  list("lineChannels", s.lineChannels, (o) => String(o.clinicId)),
  list("dfRules", s.dfRules, (o) => `${o.clinicId}:${o.dentistId}`),
  list("payeeAccounts", s.payeeAccounts, (o) => `${o.clinicId}:${o.dentistId}`),
  list("dfPayouts", s.dfPayouts),
  list("plans", s.plans),
  list("treatmentPlans", s.treatmentPlans),
  list("labs", s.labs),
  list("labCases", s.labCases),
  list("stockItems", s.stockItems),
  list("stockMoves", s.stockMoves),
  list("bridges", s.bridges),
  list("bridgeFiles", s.bridgeFiles),
];

/** ข้อมูลของระบบ (ไม่อยู่ในคลินิกใด) — ใช้เฉพาะตอน seed / นำเข้า / อ่านทั้งหมด · โมดูลใช้ SQL ตรง (ดู signup.ts) */
const SYSTEM_SPECS: Spec[] = [list("signups", s.signups)];
/** ลำดับ insert ทั้งหมด: signups อ้างถึง clinics */
const ALL_SPECS: Spec[] = [CLINIC_SPECS[0], ...SYSTEM_SPECS, ...CLINIC_SPECS.slice(1)];

/** คอลัมน์ที่ domain ไม่รู้จัก (DB / store จัดการเอง) */
const INTERNAL = new Set(["seq", "rev"]);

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
export function fromRow<T = Row>(row: Row): T {
  return Object.fromEntries(Object.entries(row).filter(([k, v]) => v !== null && !INTERNAL.has(k))) as T;
}

// ---------- ส่วนข้อมูลของคลินิก ----------

type Snapshot = Map<string, Map<string, string>>;

interface Part {
  clinicId: string;
  db: Db;
  /** สิ่งที่อยู่ใน DB แล้ว: spec → key → JSON ของแถว */
  saved: Snapshot;
  /** clinics.rev ตอนโหลด/บันทึกล่าสุด */
  rev: number;
  /** ยังไม่มีแถวคลินิกใน DB (คลินิกที่เพิ่งสมัคร) */
  isNew: boolean;
  pendingAudit: (AuditEntry & { at: string })[];
  chain: Promise<unknown>;
  /** เพิ่มทุกครั้งที่คืนค่าหลังบันทึกไม่สำเร็จ — save() ที่เรียกก่อนหน้านั้นจะได้ error */
  epoch: number;
  /** คำขอ/งานที่กำลังใช้ส่วนนี้ (> 0 = ห้ามปล่อยออก) */
  active: number;
  /** การบันทึกที่ยังไม่เสร็จ */
  inflight: number;
  lastUsed: number;
  /** มีเครื่องอื่นบันทึกหลังเราโหลด → โหลดใหม่เมื่อว่าง */
  stale: boolean;
  /** บริบทว่าง (ไม่พบคลินิก) — อ่านได้ บันทึกไม่ได้ */
  void?: boolean;
}

const IDLE_MS = 30 * 60_000;
const INSTANCE = crypto.randomUUID();
const CHANNEL = "dbdente_clinic";

let pool: pg.Pool | undefined;
let orm: NodePgDatabase | undefined;
/** มี role dbdente_tenant ให้ใช้ (RLS ทำงาน) */
let tenantRole = false;
const parts = new Map<string, Part>();
const loading = new Map<string, Promise<Part | null>>();
const als = new AsyncLocalStorage<Part>();
let sweeper: NodeJS.Timeout | undefined;
let listener: pg.Client | undefined;
let listenerWanted = false;

const ormOrThrow = () => {
  if (!orm) throw new Error("[store] ยังไม่ได้เรียก initStore()");
  return orm;
};

function newPart(clinicId: string, db: Db, saved: Snapshot, rev: number, isNew: boolean): Part {
  return { clinicId, db, saved, rev, isNew, pendingAudit: [], chain: Promise.resolve(), epoch: 0, active: 0, inflight: 0, lastUsed: Date.now(), stale: false };
}

const voidPart = (): Part => ({ ...newPart("", empty(), new Map(), 0, false), void: true });

/** connection pool ของ PostgreSQL (งานระบบที่ query ตรง เช่น สำรองข้อมูล — ไม่ผ่าน RLS) */
export function getPool(): pg.Pool {
  if (!pool) throw new Error("[store] ยังไม่ได้เรียก initStore()");
  return pool;
}

/** drizzle ของงานระบบ (ไม่ผ่าน RLS) — ใช้เฉพาะงานที่ต้องดูข้ามคลินิก: หาคลินิกจากรหัส/token, สมัครใช้งาน, ทีม DBD */
export const system = () => ormOrThrow();

/** ข้อมูลของคลินิกในบริบทปัจจุบัน (ต้องอยู่ใน withClinic / middleware ของคลินิก) */
export function getDb(): Db {
  const p = als.getStore();
  if (!p) throw new Error("[store] getDb() นอกบริบทของคลินิก — ใช้ withClinic() หรือ middleware clinicScope");
  p.lastUsed = Date.now();
  return p.db;
}

/** id คลินิกของบริบทปัจจุบัน */
export const currentClinicId = () => als.getStore()?.clinicId || undefined;

// ---------- โหลด / ปล่อย ----------

type Tx = NodePgDatabase;

/** เข้าโหมดคลินิกใน transaction: RLS เห็นเฉพาะแถวของคลินิกนี้ */
async function enterTenant(tx: Tx, clinicId: string) {
  // set_config(..., true) = SET LOCAL · รวมเป็นคำสั่งเดียว (ลด round trip ของทุก transaction)
  if (tenantRole) await tx.execute(sql`select set_config('app.clinic_id', ${clinicId}, true), set_config('role', 'dbdente_tenant', true)`);
  else await tx.execute(sql`select set_config('app.clinic_id', ${clinicId}, true)`);
}

async function loadRows(tx: Tx, spec: Spec, where?: SQL) {
  const t = spec.table as PgTable & { seq: PgColumn };
  const q = tx.select().from(t as never);
  return (await (where ? q.where(where) : q).orderBy(t.seq)) as Row[];
}

function fill(db: Db, snap: Snapshot, spec: Spec, rows: Row[]) {
  const m = new Map<string, string>();
  for (const r of rows) {
    const obj = fromRow(r);
    spec.put(db, obj);
    m.set(spec.key(obj), JSON.stringify(toRow(spec, obj)));
  }
  snap.set(spec.name, m);
}

async function loadPart(clinicId: string): Promise<Part | null> {
  const db = empty();
  const snap: Snapshot = new Map();
  let rev: number | undefined;
  await ormOrThrow().transaction(
    async (t) => {
      const tx = t as unknown as Tx;
      await enterTenant(tx, clinicId);
      const r = await tx.execute<{ rev: number }>(sql`select rev from clinics where id = ${clinicId}`);
      if (!r.rows.length) return;
      rev = Number(r.rows[0].rev);
      for (const spec of CLINIC_SPECS) fill(db, snap, spec, await loadRows(tx, spec, spec.scope(clinicId)));
    },
    { isolationLevel: "repeatable read", accessMode: "read only" },
  );
  return rev === undefined ? null : newPart(clinicId, db, snap, rev, false);
}

/** ปล่อยออกจากหน่วยความจำได้ไหม: ไม่มีใครใช้ ไม่มีอะไรค้างบันทึก */
function idle(p: Part) {
  if (p.active > 0 || p.inflight > 0 || p.pendingAudit.length) return false;
  const ch = diff(CLINIC_SPECS, p.db, p.saved);
  if (ch.upserts.length || ch.deletes.length) {
    console.warn(`[store] คลินิก ${p.clinicId} มีข้อมูลที่แก้แล้วยังไม่ได้ save() — ไม่ปล่อยออกจากหน่วยความจำ`);
    return false;
  }
  return true;
}

function evictIfIdle(p: Part) {
  if (parts.get(p.clinicId) === p && idle(p)) parts.delete(p.clinicId);
}

/** ใช้ข้อมูลของคลินิก (โหลดถ้ายังไม่มี) — ต้องคู่กับ release() · null = ไม่พบคลินิก */
async function acquire(clinicId: string): Promise<Part | null> {
  let p = parts.get(clinicId);
  if (p?.stale) evictIfIdle(p);
  p = parts.get(clinicId);
  if (!p) {
    let l = loading.get(clinicId);
    if (!l) {
      l = loadPart(clinicId)
        .then((loaded) => {
          if (loaded && !parts.has(clinicId)) parts.set(clinicId, loaded);
          return loaded && parts.get(clinicId)!;
        })
        .finally(() => loading.delete(clinicId));
      loading.set(clinicId, l);
    }
    p = (await l) ?? undefined;
    if (!p) return null;
  }
  p.active++;
  p.lastUsed = Date.now();
  return p;
}

function release(p: Part) {
  if (p.void) return;
  p.active--;
  p.lastUsed = Date.now();
  if (p.stale) evictIfIdle(p);
}

/** ทำงานในบริบทของคลินิก (งานเบื้องหลัง, สคริปต์) · ไม่พบคลินิก = throw */
export async function withClinic<T>(clinicId: string, fn: () => T | Promise<T>): Promise<T> {
  const p = await acquire(clinicId);
  if (!p) throw new Error(`[store] ไม่พบคลินิก ${clinicId}`);
  try {
    return await als.run(p, fn);
  } finally {
    release(p);
  }
}

/** สร้างคลินิกใหม่ (สมัครใช้งาน): ทำงานในบริบทของคลินิกใหม่ แล้ว save() เพื่อเขียนลง DB */
export async function withNewClinic<T>(clinic: Clinic, fn: () => T | Promise<T>): Promise<T> {
  if (parts.has(clinic.id)) throw new Error(`[store] คลินิก ${clinic.id} มีอยู่แล้ว`);
  const db = empty();
  db.clinics.push(clinic);
  db.branches.push(newMainBranch(clinic.id)); // ทุกคลินิกมีสาขาหลักเสมอ
  const p = newPart(clinic.id, db, new Map(CLINIC_SPECS.map((sp) => [sp.name, new Map()])), 0, true);
  parts.set(clinic.id, p);
  p.active++;
  try {
    return await als.run(p, fn);
  } finally {
    release(p);
    if (p.isNew) parts.delete(clinic.id); // บันทึกไม่สำเร็จ = ไม่มีคลินิกนี้
  }
}

/**
 * middleware: หาคลินิกของคำขอ แล้วให้ handler ถัดไปทำงานในบริบทของคลินิกนั้น
 * ไม่พบคลินิก (undefined/ไม่มีใน DB) → บริบทว่าง: getDb() ได้ข้อมูลเปล่า (handler ตอบ "ไม่ถูกต้อง" ตามปกติ)
 */
export function clinicScope(resolve: (req: Request) => Promise<string | undefined> | string | undefined) {
  return (req: Request, res: Response, next: NextFunction) => {
    Promise.resolve(resolve(req))
      .then((id) => (id ? acquire(id) : null))
      .then((p) => {
        const part = p ?? voidPart();
        let done = false;
        const fin = () => {
          if (!done) {
            done = true;
            release(part);
          }
        };
        res.once("finish", fin);
        res.once("close", fin);
        als.run(part, next);
      })
      .catch(next);
  };
}

// ---------- หาคลินิก (งานระบบ ไม่ผ่าน RLS) ----------

export async function clinicIdByCode(code: string): Promise<string | undefined> {
  const c = code.trim().toUpperCase();
  if (!c) return undefined;
  const r = await ormOrThrow().select({ id: s.clinics.id }).from(s.clinics).where(sql`upper(${s.clinics.code}) = ${c}`).limit(1);
  return r[0]?.id;
}

/** id ผู้ใช้ไม่เคยย้ายคลินิก → จำไว้ได้ */
const userClinic = new Map<string, string>();
export async function clinicIdOfUser(userId: string): Promise<string | undefined> {
  if (!userId) return undefined;
  const hit = userClinic.get(userId);
  if (hit) return hit;
  const r = await ormOrThrow().select({ clinicId: s.users.clinicId }).from(s.users).where(eq(s.users.id, userId)).limit(1);
  if (r[0]) userClinic.set(userId, r[0].clinicId);
  return r[0]?.clinicId;
}

/** id คลินิกทั้งหมด (งานระบบ/สคริปต์) */
/** คลินิกที่ตั้ง LINE OA ไว้ (งานระบบ: ตัวตั้งเวลาเตือนนัด / webhook) — ไม่โหลดคลินิกขึ้นหน่วยความจำ */
export async function lineChannelRows(): Promise<{ clinicId: string; reminderTime: string; notify: { reminder: boolean } }[]> {
  return ormOrThrow()
    .select({ clinicId: s.lineChannels.clinicId, reminderTime: s.lineChannels.reminderTime, notify: s.lineChannels.notify })
    .from(s.lineChannels);
}

export async function allClinicIds(): Promise<string[]> {
  return (await ormOrThrow().select({ id: s.clinics.id }).from(s.clinics).orderBy(s.clinics.seq)).map((r) => r.id);
}

// ---------- บันทึก ----------

interface Changes {
  upserts: { spec: Spec; rows: Row[]; keys: string[]; json: string[] }[];
  deletes: { spec: Spec; keys: string[] }[];
}

function diff(specs: Spec[], db: Db, saved: Snapshot, clinicId?: string): Changes {
  const ch: Changes = { upserts: [], deletes: [] };
  for (const spec of specs) {
    const before = saved.get(spec.name) ?? new Map<string, string>();
    const seen = new Set<string>();
    const u = { spec, rows: [] as Row[], keys: [] as string[], json: [] as string[] };
    for (const o of spec.rows(db)) {
      const k = spec.key(o);
      seen.add(k);
      const row = toRow(spec, o);
      const j = JSON.stringify(row);
      if (before.get(k) !== j) {
        const owner = spec.owner(o);
        if (clinicId !== undefined && owner !== undefined && owner !== clinicId) throw new Error(`[store] ${spec.name}/${k} เป็นของคลินิก ${String(owner)} แต่อยู่ในข้อมูลของคลินิก ${clinicId}`);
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

async function write(tx: Tx, ch: Changes, audits: AuditEntry[]) {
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
function revert(p: Part, ch: Changes) {
  for (const u of ch.upserts) {
    const before = p.saved.get(u.spec.name)!;
    for (const k of u.keys) {
      const old = before.get(k);
      if (old === undefined) u.spec.remove(p.db, k);
      else u.spec.put(p.db, fromRow(JSON.parse(old)));
    }
  }
  for (const d of ch.deletes) {
    const before = p.saved.get(d.spec.name)!;
    for (const k of d.keys) d.spec.put(p.db, fromRow(JSON.parse(before.get(k)!)));
  }
}

class Conflict extends Error {}

async function flush(p: Part, callerEpoch: number) {
  if (callerEpoch !== p.epoch) throw new StoreError(undefined, "การแก้ไขถูกยกเลิก เพราะการบันทึกรอบก่อนหน้าไม่สำเร็จ — ลองใหม่อีกครั้ง");
  const ch = diff(CLINIC_SPECS, p.db, p.saved, p.clinicId);
  const audits = p.pendingAudit;
  p.pendingAudit = [];
  const changed = ch.upserts.length > 0 || ch.deletes.length > 0;
  if (!changed && !audits.length) return;
  let rev = p.rev;
  try {
    await ormOrThrow().transaction(async (t) => {
      const tx = t as unknown as Tx;
      await enterTenant(tx, p.clinicId);
      if (changed && !p.isNew) {
        // ล็อกแถวคลินิก: เครื่องอื่นที่บันทึกคลินิกเดียวกันต้องรอ · rev ไม่ตรง = มีคนแก้ไปก่อน
        const r = await tx.execute<{ rev: number }>(sql`select rev from clinics where id = ${p.clinicId} for update`);
        if (!r.rows.length || Number(r.rows[0].rev) !== p.rev) throw new Conflict();
      }
      await write(tx, ch, audits);
      if (changed) {
        const r = await tx.execute<{ rev: number }>(sql`update clinics set rev = rev + 1 where id = ${p.clinicId} returning rev`);
        rev = Number(r.rows[0].rev);
        await tx.execute(sql`select pg_notify(${CHANNEL}, ${`${p.clinicId}:${rev}:${INSTANCE}`})`);
      }
    });
  } catch (e) {
    p.pendingAudit = [...audits, ...p.pendingAudit];
    revert(p, ch);
    p.epoch++;
    if (e instanceof Conflict) {
      p.stale = true;
      console.warn(`[store] คลินิก ${p.clinicId}: เครื่องอื่นบันทึกไปก่อน — ยกเลิกการแก้ไขนี้ แล้วโหลดใหม่เมื่อว่าง`);
      throw new StoreConflictError();
    }
    const err = e as Error & { code?: string; cause?: { code?: string; message?: string } };
    console.error("[store] บันทึกไม่สำเร็จ คืนค่าข้อมูลแล้ว:", err.code ?? err.cause?.code ?? (err.message || err.cause?.message || err.name));
    throw new StoreError(e);
  }
  p.rev = rev;
  p.isNew = false;
  for (const u of ch.upserts) {
    const m = p.saved.get(u.spec.name)!;
    u.keys.forEach((k, i) => m.set(k, u.json[i]));
  }
  for (const d of ch.deletes) {
    const m = p.saved.get(d.spec.name)!;
    for (const k of d.keys) m.delete(k);
  }
}

function savePart(p: Part): Promise<void> {
  if (p.void) return Promise.reject(new Error("[store] save() ในบริบทว่าง (ไม่พบคลินิก)"));
  const e = p.epoch;
  p.inflight++;
  const run = p.chain.then(() => flush(p, e)).finally(() => p.inflight--);
  p.chain = run.catch(() => undefined);
  return run;
}

/**
 * บันทึกทุกการเปลี่ยนแปลงของคลินิกในบริบทปัจจุบันลง DB (เรียงคิว ทีละรอบ)
 * ต้อง `await` ก่อนตอบผู้ใช้ — ถ้า throw (StoreError) การแก้ไขถูกคืนค่าแล้ว
 */
export function save(): Promise<void> {
  const p = als.getStore();
  if (!p) return Promise.reject(new Error("[store] save() นอกบริบทของคลินิก"));
  return savePart(p);
}

/** รอให้การบันทึกที่ค้างอยู่ของทุกคลินิกเสร็จ (ก่อนสำรองข้อมูล / ปิดระบบ) */
export async function flushed() {
  await Promise.all([...parts.values()].map((p) => savePart(p).catch(() => undefined)));
}

const auditScheduled = new Set<Part>();
/** บันทึก audit (เข้าคิว บันทึกพร้อม save รอบถัดไปของคลินิกนั้น หรือภายในไม่กี่มิลลิวินาที) */
export function audit(entry: Omit<AuditEntry, "at"> & { at?: string }) {
  const e = { ...entry, at: entry.at ?? new Date().toISOString() };
  const p = parts.get(e.clinicId);
  if (!p) {
    // คลินิกไม่ได้อยู่ในหน่วยความจำ (เกิดได้น้อย) → โหลดมาบันทึก
    void withClinic(e.clinicId, () => {
      parts.get(e.clinicId)!.pendingAudit.push(e);
      return save();
    }).catch((err) => console.error("[store] บันทึก audit ไม่สำเร็จ:", (err as Error).message));
    return;
  }
  p.pendingAudit.push(e);
  if (auditScheduled.has(p)) return;
  auditScheduled.add(p);
  p.inflight++; // กันปล่อยออกก่อน audit ถูกเขียน
  setImmediate(() => {
    auditScheduled.delete(p);
    p.inflight--;
    savePart(p).catch(() => undefined); // ล้มเหลว = audit ยังอยู่ในคิว รอบันทึกรอบหน้า
  });
}

export async function readAudit(clinicId: string, limit = 200): Promise<AuditEntry[]> {
  const p = parts.get(clinicId);
  if (p) await savePart(p).catch(() => undefined);
  return ormOrThrow().transaction(async (t) => {
    const tx = t as unknown as Tx;
    await enterTenant(tx, clinicId);
    const rows = await tx.select().from(s.auditLog).where(eq(s.auditLog.clinicId, clinicId)).orderBy(desc(s.auditLog.seq)).limit(limit);
    return rows.map((r) => fromRow<AuditEntry>(r as Row));
  });
}

// ---------- หลายเครื่อง: แจ้งให้ทิ้งข้อมูลเก่า ----------

function markStale(p: Part) {
  p.stale = true;
  evictIfIdle(p);
}

function onNotify(payload?: string) {
  const [clinicId, rev, from] = (payload ?? "").split(":");
  if (from === INSTANCE) return;
  // ล้าง/นำเข้าข้อมูลทั้งหมด (seed) → ทิ้งทุกคลินิก
  if (clinicId === "*") {
    userClinic.clear();
    for (const p of parts.values()) markStale(p);
    return;
  }
  const p = parts.get(clinicId);
  if (p && Number(rev) > p.rev) markStale(p);
}

async function startListener() {
  if (!listenerWanted || listener) return;
  const c = new pg.Client({ connectionString: config.databaseUrl });
  listener = c;
  let lost = false;
  const retry = () => {
    if (lost) return;
    lost = true;
    listener = undefined;
    c.end().catch(() => undefined);
    // อาจพลาดการแจ้งระหว่างหลุด → ถือว่าทุกคลินิกอาจเก่า
    for (const p of parts.values()) markStale(p);
    if (listenerWanted) setTimeout(() => void startListener(), 5_000).unref();
  };
  c.on("notification", (m) => onNotify(m.payload));
  c.on("error", (e) => {
    console.warn("[store] LISTEN หลุด:", e.message);
    retry();
  });
  c.on("end", retry);
  try {
    await c.connect();
    await c.query(`LISTEN ${CHANNEL}`);
  } catch (e) {
    console.warn("[store] LISTEN ไม่สำเร็จ:", (e as Error).message);
    retry();
  }
}

// ---------- เริ่ม / ปิด ----------

/**
 * เชื่อม DB + รัน migration — เรียกครั้งเดียวก่อนเปิดรับคำขอ
 * server: { serve: true } → ฟังการแจ้งจากเครื่องอื่น + ปล่อยคลินิกที่ไม่ได้ใช้ออกจากหน่วยความจำ
 */
export async function initStore(opts: { serve?: boolean } = {}) {
  if (orm) return;
  pool = new pg.Pool({ connectionString: config.databaseUrl, max: 10 });
  pool.on("error", (e) => console.error("[store] pg pool:", e.message));
  orm = drizzle(pool);
  const migrationsFolder = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "drizzle");
  await migrate(orm, { migrationsFolder });
  const role = await pool.query("select 1 from pg_roles where rolname = 'dbdente_tenant'");
  tenantRole = role.rowCount ? (await pool.query("select pg_has_role(current_user, 'dbdente_tenant', 'MEMBER') ok")).rows[0].ok === true : false;
  if (!tenantRole) console.warn("[store] ⚠ ไม่มี role dbdente_tenant (user ของ DB สร้าง role ไม่ได้) — RLS ไม่ทำงาน แยกคลินิกได้เฉพาะในโค้ด");
  if (opts.serve) {
    listenerWanted = true;
    await startListener();
    sweeper = setInterval(() => {
      const cutoff = Date.now() - IDLE_MS;
      for (const p of parts.values()) if (p.lastUsed < cutoff) evictIfIdle(p);
    }, 60_000);
    sweeper.unref();
  }
}

/** RLS ทำงานอยู่ไหม (ใช้ในการทดสอบ/ตรวจสุขภาพ) */
export const rlsEnabled = () => tenantRole;

/** สถานะหน่วยความจำ (ทดสอบ) */
export const storeStats = () => ({ loaded: [...parts.keys()], instance: INSTANCE });

/** ทิ้งข้อมูลของคลินิกที่ไม่มีใครใช้ทันที (ทดสอบ) */
export function evictAll() {
  for (const p of parts.values()) evictIfIdle(p);
}

/** อ่านข้อมูลทั้งหมดของทุกคลินิก (สคริปต์ตรวจ/นำเข้าเท่านั้น — ไม่ใช่ในคำขอ) */
export async function readAll(): Promise<Db> {
  const db = empty();
  const snap: Snapshot = new Map();
  await ormOrThrow().transaction(
    async (t) => {
      for (const spec of ALL_SPECS) fill(db, snap, spec, await loadRows(t as unknown as Tx, spec));
    },
    { isolationLevel: "repeatable read", accessMode: "read only" },
  );
  return db;
}

/** ล้างข้อมูลทั้งหมดแล้วใส่ชุดใหม่ (ใช้ตอน seed / นำเข้า) — รวม audit log */
export async function replaceDb(next: Db) {
  await flushed();
  if ([...parts.values()].some((p) => p.active > 0)) throw new Error("[store] replaceDb ระหว่างมีคำขอทำงานอยู่");
  parts.clear();
  userClinic.clear();
  const full = { ...empty(), ...next }; // ไฟล์เก่าอาจไม่มี collection ใหม่
  const ch = diff(ALL_SPECS, full, new Map());
  const tables = [...ALL_SPECS.map((sp) => sp.table), s.auditLog] as Table[];
  await ormOrThrow().transaction(async (t) => {
    const tx = t as unknown as Tx;
    await tx.execute(sql`truncate ${sql.join(tables.map((x) => sql`${x}`), sql`, `)} restart identity`);
    await write(tx, ch, []);
    await tx.execute(sql`update clinics set rev = 1`);
    await tx.execute(sql`select pg_notify(${CHANNEL}, ${`*:0:${INSTANCE}`})`);
  });
}

/** รอให้บันทึกที่ค้างเสร็จ แล้วปิดการเชื่อมต่อ (สคริปต์ / ตอนปิดระบบ) */
export async function closeStore() {
  await flushed();
  listenerWanted = false;
  if (sweeper) clearInterval(sweeper);
  sweeper = undefined;
  await listener?.end().catch(() => undefined);
  listener = undefined;
  parts.clear();
  userClinic.clear();
  await pool?.end();
  pool = undefined;
  orm = undefined;
}
