/**
 * ทดสอบ PostgreSQL ขั้นที่ 2: แยกคลินิก (RLS) · หลายเครื่องใช้ฐานข้อมูลเดียวกัน · กันบันทึกทับกัน
 *   npm run test:tenancy
 * ใช้ฐานข้อมูลชั่วคราว (ไม่แตะข้อมูลเดโม) · ไม่พิมพ์ชื่อผู้ป่วย
 */
import assert from "node:assert/strict";
import pg from "pg";
import { ok, startHarness } from "./harness.js";

const h = await startHarness("tenancy");
const { call } = h;
const db = new pg.Client({ connectionString: h.dbUrl });
await db.connect();

/** ทำคำสั่งในโหมดคลินิก (เหมือนที่ store ทำ) */
async function asTenant<T>(clinicId: string | null, fn: () => Promise<T>): Promise<T> {
  await db.query("begin");
  try {
    await db.query("select set_config('role', 'dbdente_tenant', true)");
    if (clinicId) await db.query("select set_config('app.clinic_id', $1, true)", [clinicId]);
    return await fn();
  } finally {
    await db.query("rollback");
  }
}

try {
  const a = await h.signupOwner({ clinicName: "คลินิกทดสอบ A", email: "a@example.com" });
  const b = await h.signupOwner({ clinicName: "คลินิกทดสอบ B", email: "b@example.com", password: "คลินิกบี-รหัสต่างกัน-99" });
  const patient = { fullName: "ผู้ป่วย ทดสอบ", birthDate: "1990-01-01", sex: "F" };
  const pa = await call("POST", "/api/patients", patient, a.token);
  assert.equal(pa.status, 201);
  assert.equal((await call("POST", "/api/patients", patient, b.token)).status, 201);
  const idOf = async (code: string) => (await db.query("select id from clinics where code = $1", [code])).rows[0].id as string;
  const A = await idOf(a.clinicCode);
  const B = await idOf(b.clinicCode);

  // ----- RLS ในฐานข้อมูล -----
  const count = (t: string) => db.query(`select count(*)::int n from ${t}`).then((r) => r.rows[0].n as number);
  assert.equal(await count("patients"), 2, "user หลัก (งานระบบ) เห็นทุกคลินิก");
  assert.equal(await asTenant(A, () => count("patients")), 1);
  assert.equal(await asTenant(A, () => count("clinics")), 1);
  assert.equal(await asTenant(A, () => count("users")), 1);
  assert.equal(await asTenant(null, () => count("patients")), 0, "ไม่ได้ระบุคลินิก = ไม่เห็นอะไร");
  assert.equal(await asTenant(A, () => count("signups")).catch((e: { code?: string }) => e.code), "42501", "ตารางสมัครใช้งาน: role คลินิกไม่มีสิทธิ์");
  const sneak = await asTenant(A, () =>
    db.query("insert into patients (id, clinic_id, hn, full_name) values ('p-sneak', $1, 'X', 'x')", [B]).then(
      () => "inserted",
      (e: { code?: string }) => e.code,
    ),
  );
  assert.equal(sneak, "42501", "เขียนแถวของคลินิกอื่นไม่ได้ (WITH CHECK)");
  const moved = await asTenant(A, () => db.query("update patients set clinic_id = $1", [B]).then(() => "moved", (e: { code?: string }) => e.code));
  assert.equal(moved, "42501", "ย้ายแถวไปคลินิกอื่นไม่ได้");
  const del = await asTenant(A, () => db.query("delete from patients where clinic_id = $1", [B]));
  assert.equal(del.rowCount, 0, "ลบแถวของคลินิกอื่นไม่ได้ (มองไม่เห็น)");
  const auditEdit = await asTenant(A, () => db.query("update audit_log set target = 'x'").then(() => "edited", (e: { code?: string }) => e.code));
  assert.equal(auditEdit, "42501", "audit log แก้ไม่ได้");
  ok("RLS: role คลินิกเห็น/เขียนได้เฉพาะคลินิกตัวเอง · ไม่ระบุคลินิก = ไม่เห็นอะไร · audit แก้ไม่ได้");

  // ----- หลายเครื่องใช้ฐานข้อมูลเดียวกัน -----
  const two = await h.another();
  const list = async (c: typeof call, token: string) => ((await c("GET", "/api/patients", undefined, token)).body as unknown[]).length;
  assert.equal(await list(two.call, a.token), 1, "token เดียวกันใช้ได้ทุกเครื่อง");
  assert.equal(await list(call, a.token), 1);
  // เครื่อง 1 เพิ่มผู้ป่วย → เครื่อง 2 ได้รับแจ้ง (NOTIFY) แล้วโหลดใหม่
  assert.equal((await call("POST", "/api/patients", { ...patient, fullName: "ผู้ป่วย สอง" }, a.token)).status, 201);
  let seen = 0;
  for (let i = 0; i < 20 && seen !== 2; i++) {
    seen = await list(two.call, a.token);
    if (seen !== 2) await new Promise((r) => setTimeout(r, 100));
  }
  assert.equal(seen, 2, "เครื่อง 2 เห็นผู้ป่วยที่เครื่อง 1 เพิ่ม");
  // แก้สลับเครื่องไปมา → rev เดินต่อเนื่อง ไม่มีใครเขียนทับใคร
  for (let i = 0; i < 4; i++) {
    const c = i % 2 ? call : two.call;
    assert.equal((await c("POST", "/api/patients", { ...patient, fullName: `ผู้ป่วย สลับ ${i}` }, a.token)).status, 201);
  }
  await new Promise((r) => setTimeout(r, 200));
  assert.equal((await db.query("select count(*)::int n from patients where clinic_id = $1", [A])).rows[0].n, 6);
  assert.equal(await list(call, a.token), 6);
  assert.equal(await list(two.call, a.token), 6);
  ok("สองเครื่องใช้ฐานข้อมูลเดียวกัน: เห็นข้อมูลของกันและกัน (LISTEN/NOTIFY) · แก้สลับเครื่องแล้วไม่หาย");

  // ----- กันบันทึกทับ: เครื่องอื่นบันทึกไปก่อนโดยที่เครื่องนี้ไม่ได้รับแจ้ง -----
  await db.query("update clinics set rev = rev + 1 where id = $1", [A]); // จำลอง: แจ้งหาย
  const lost = await call("POST", "/api/patients", { ...patient, fullName: "ผู้ป่วย ชน" }, a.token);
  assert.equal(lost.status, 409);
  assert.equal(lost.body.code, "CONFLICT");
  assert.equal((await db.query("select count(*)::int n from patients where clinic_id = $1", [A])).rows[0].n, 6, "การแก้ไขที่ชนไม่ถูกบันทึก");
  assert.equal(await list(call, a.token), 6, "ในหน่วยความจำก็ไม่มี (คืนค่าแล้ว โหลดใหม่)");
  assert.equal((await call("POST", "/api/patients", { ...patient, fullName: "ผู้ป่วย ลองใหม่" }, a.token)).status, 201, "ลองใหม่สำเร็จ");
  assert.equal((await db.query("select count(*)::int n from patients where clinic_id = $1", [A])).rows[0].n, 7);
  // คลินิก B ไม่ได้รับผลกระทบ
  assert.equal((await call("POST", "/api/patients", { ...patient, fullName: "ผู้ป่วย บี" }, b.token)).status, 201);
  ok("rev ไม่ตรง (เครื่องอื่นแก้ไปก่อน) → 409 ไม่เขียนทับ · ลองใหม่ได้ · คลินิกอื่นไม่กระทบ");

  // ----- แยกคลินิกในโค้ด: id ของคลินิกอื่น = ไม่พบ -----
  const bPatient = (await call("GET", "/api/patients", undefined, b.token)).body[0] as { id: string };
  assert.equal((await call("GET", `/api/patients/${bPatient.id}`, undefined, a.token)).status, 404);
  assert.equal((await call("GET", `/api/patients/${bPatient.id}/chart`, undefined, a.token)).status, 404);
  ok("เปิดข้อมูลคลินิกอื่นด้วย id ตรง ๆ ไม่ได้ (404)");

  // ----- Local Bridge: เครื่องในคลินิกใช้ token ของตัวเอง (ไม่ใช่ JWT) → หาคลินิกจาก token -----
  const dev = await call("POST", "/api/bridge/devices", { name: "ห้อง X-ray 1" }, a.token);
  assert.equal(dev.status, 201, JSON.stringify(dev.body));
  assert.equal((await two.call("POST", "/api/bridge/pair", { code: "000000" })).status, 400, "รหัสจับคู่ผิด");
  const paired = await two.call("POST", "/api/bridge/pair", { code: dev.body.pairingCode, hostname: "XRAY-PC" });
  assert.equal(paired.status, 200, JSON.stringify(paired.body));
  const deviceToken = paired.body.token as string;
  assert.ok(deviceToken);
  const beat = (c: typeof call, t: string) => c("POST", "/api/bridge/device/heartbeat", { version: "1.0.0", queue: 0 }, undefined, { Authorization: `Bridge ${t}` });
  assert.equal((await beat(call, deviceToken)).status, 200, "จับคู่ที่เครื่อง 2 → ใช้ token ที่เครื่อง 1 ได้");
  assert.equal((await beat(two.call, "fake-token")).status, 401);
  const devices = (await call("GET", "/api/bridge", undefined, a.token)).body as { devices?: { hostname?: string }[] };
  assert.ok(JSON.stringify(devices).includes("XRAY-PC"), "คลินิก A เห็นเครื่องที่จับคู่");
  assert.ok(!JSON.stringify((await call("GET", "/api/bridge", undefined, b.token)).body).includes("XRAY-PC"), "คลินิก B ไม่เห็น");
  ok("Local Bridge: จับคู่/heartbeat หาคลินิกจาก token ได้ทุกเครื่อง · token ปลอม = 401 · คลินิกอื่นไม่เห็นเครื่อง");

  // ----- เข้าระบบ / ลืมรหัส / ตั้งรหัสใหม่ หาคลินิกจากรหัสคลินิก/ลิงก์ -----
  const wrong = await call("POST", "/api/auth/login", { clinicCode: "ZZZZZZ", username: "owner", password: "x" });
  assert.equal(wrong.status, 401);
  const crossLogin = await call("POST", "/api/auth/login", { clinicCode: b.clinicCode, username: a.username, password: a.password });
  assert.equal(crossLogin.status, 401, "รหัสผ่านของคลินิก A ใช้กับรหัสคลินิก B ไม่ได้");
  const before = h.output().length;
  assert.equal((await call("POST", "/api/auth/forgot", { clinicCode: a.clinicCode, username: a.username })).status, 200);
  let reset: string | undefined;
  for (let i = 0; i < 30 && !reset; i++) {
    reset = h.output().slice(before).match(/reset-password#token=([A-Za-z0-9_-]+)/)?.[1];
    if (!reset) await new Promise((r) => setTimeout(r, 100));
  }
  assert.ok(reset, "ส่งลิงก์ตั้งรหัสใหม่");
  const newPassword = "รหัสใหม่-ปลอดภัย-2569";
  const r = await call("POST", "/api/auth/reset-password", { token: reset, newPassword });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal(r.body.clinicCode, a.clinicCode);
  const relog = await call("POST", "/api/auth/login", { clinicCode: a.clinicCode, username: a.username, password: newPassword });
  assert.equal(relog.body.step, "mfa", "รหัสใหม่ใช้ได้ (ต่อด้วย MFA)");
  assert.equal((await call("GET", "/api/me", undefined, a.token)).status, 401, "ตั้งรหัสใหม่แล้ว token เก่าใช้ไม่ได้");
  assert.equal((await two.call("GET", "/api/me", undefined, a.token)).status, 401, "เครื่องอื่นก็ปฏิเสธ token เก่า");
  ok("เข้าระบบ/ลืมรหัส/ตั้งรหัสใหม่ หาคลินิกได้ถูก · token เก่าใช้ไม่ได้ทุกเครื่อง");

  // ----- ทีม DBD: รายชื่อทุกคลินิก (SQL ตรง) -----
  const all = await call("GET", "/api/admin/clinics", undefined, undefined, { Authorization: "Admin test-admin-token" });
  assert.deepEqual(
    (all.body as { code: string; patients: number; users: number }[]).map((c) => [c.code, c.patients, c.users]).sort(),
    [
      [a.clinicCode, 7, 1],
      [b.clinicCode, 2, 1],
    ].sort(),
  );
  // ระงับผ่านเครื่อง 2 → เครื่อง 1 รู้ทันที
  assert.equal((await two.call("POST", `/api/admin/clinics/${b.clinicCode}`, { action: "suspend" }, undefined, { Authorization: "Admin test-admin-token" })).status, 200);
  let blocked = 0;
  for (let i = 0; i < 20 && blocked !== 402; i++) {
    blocked = (await call("POST", "/api/patients", { ...patient, fullName: "ผู้ป่วย ระงับ" }, b.token)).status;
    if (blocked !== 402) await new Promise((r) => setTimeout(r, 100));
  }
  assert.equal(blocked, 402);
  ok("ทีม DBD: นับผู้ป่วย/ผู้ใช้ทุกคลินิกถูก · ระงับจากเครื่องหนึ่ง อีกเครื่องรู้ทันที");

  // ----- seed / นำเข้า (replaceDb) ระหว่าง API ทำงาน → ทุกเครื่องทิ้งข้อมูลเก่าเอง ไม่ต้องรีสตาร์ท -----
  const { config } = await import("../src/config.js");
  (config as { databaseUrl: string }).databaseUrl = h.dbUrl;
  const store = await import("../src/store.js");
  await store.initStore();
  const snapshot = await store.readAll();
  assert.equal(snapshot.clinics.length, 2);
  const dropped = snapshot.patients.find((p) => p.clinicId === B)!;
  snapshot.patients = snapshot.patients.filter((p) => p !== dropped);
  await store.replaceDb(snapshot);
  await store.closeStore();
  const bCount = async (c: typeof call) => ((await c("GET", "/api/patients", undefined, b.token)).body as unknown[]).length;
  let n1 = -1;
  let n2 = -1;
  for (let i = 0; i < 20 && (n1 !== 1 || n2 !== 1); i++) {
    [n1, n2] = [await bCount(call), await bCount(two.call)];
    if (n1 !== 1 || n2 !== 1) await new Promise((r) => setTimeout(r, 100));
  }
  assert.deepEqual([n1, n2], [1, 1], "ทั้งสองเครื่องเห็นข้อมูลชุดใหม่");
  ok("seed/นำเข้าระหว่าง API ทำงาน → ทุกเครื่องโหลดข้อมูลชุดใหม่เอง (ไม่ต้องรีสตาร์ท) · readAll/replaceDb ครบทุกตาราง");

  await two.stop();
  console.log("\nผ่านทั้งหมด");
} catch (e) {
  console.error(h.output().split("\n").slice(-30).join("\n"));
  throw e;
} finally {
  await db.end();
  await h.stop();
}
