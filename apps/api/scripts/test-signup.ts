/**
 * ทดสอบคลินิกสมัครใช้งานเอง + ช่วงทดลองใช้ + ดูได้อย่างเดียว (ฐานข้อมูลชั่วคราว ไม่แตะข้อมูลเดโม)
 *   npm run test:signup
 */
import assert from "node:assert/strict";
import { ok, startHarness } from "./harness.js";

const h = await startHarness("signup");
try {
  const { call } = h;
  const strong = "ฟันสวย-ทุกวัน-2569";

  // ----- ตรวจข้อมูลที่กรอก -----
  const base = { clinicName: "คลินิกทดสอบ A", ownerName: "ทพ. เอ", email: "a@example.com", username: "owner", password: strong, acceptTerms: true };
  for (const [patch, field] of [
    [{ clinicName: "" }, "clinicName"],
    [{ email: "not-email" }, "email"],
    [{ username: "A!" }, "username"],
    [{ password: "123" }, "password"],
    [{ acceptTerms: false }, "acceptTerms"],
  ] as const) {
    const r = await call("POST", "/api/signup", { ...base, ...patch });
    assert.equal(r.status, 400, JSON.stringify(r.body));
    assert.equal(r.body.field, field);
  }
  ok("ตรวจข้อมูลสมัคร: ชื่อคลินิก อีเมล ชื่อผู้ใช้ รหัสผ่าน และการยอมรับเงื่อนไข");

  // ----- สมัคร → ยืนยันอีเมล → ตั้ง MFA -----
  const a = await h.signupOwner({ clinicName: "คลินิกทดสอบ A", email: "a@example.com" });
  assert.match(a.clinicCode, /^[A-HJ-KM-NP-Z2-9]{6}$/);
  ok(`สมัคร → ยืนยันอีเมล → เข้าระบบ (บังคับตั้ง MFA) ได้รหัสคลินิก ${a.clinicCode}`);
  assert.match(h.output(), new RegExp(`รหัสคลินิกของคุณ: ${a.clinicCode}`));
  ok("ส่งอีเมลต้อนรับพร้อมรหัสคลินิก");

  const token = h.output().match(/\/signup\/verify#token=([A-Za-z0-9_-]+)/)![1];
  const again = await call("POST", "/api/signup/verify", { token });
  assert.equal(again.status, 200);
  assert.equal(again.body.clinicCode, a.clinicCode);
  assert.equal(again.body.already, true);
  ok("เปิดลิงก์ยืนยันซ้ำ → แสดงรหัสคลินิกเดิม (ไม่สร้างคลินิกซ้ำ)");
  assert.equal((await call("POST", "/api/signup/verify", { token: "bogus" })).body.code, "SIGNUP_INVALID");
  ok("ลิงก์ปลอม → SIGNUP_INVALID");

  // ----- ข้อมูลตั้งต้น -----
  const settings = await call("GET", "/api/settings", undefined, a.token);
  assert.equal(settings.status, 200);
  assert.equal(settings.body.procedures.length, 14);
  assert.equal(settings.body.chairs.length, 1);
  assert.equal(settings.body.users.length, 1);
  assert.equal(settings.body.users[0].role, "owner");
  assert.equal(settings.body.users[0].mfaEnabled, true);
  assert.equal((await call("GET", "/api/consent-templates", undefined, a.token)).body.length, 4);
  ok("คลินิกใหม่มีหัตถการ 14 รายการ · เอกสารยินยอม 4 แบบ · เก้าอี้ 1 ตัว · เจ้าของ 1 คน (เปิด MFA แล้ว)");

  const me = await call("GET", "/api/me", undefined, a.token);
  assert.equal(me.body.subscription.status, "trial");
  assert.equal(me.body.subscription.daysLeft, 30);
  assert.equal(me.body.subscription.readOnly, false);
  ok("ทดลองใช้ 30 วัน");

  // ----- ใช้งานได้ปกติ + แยกข้อมูลระหว่างคลินิก -----
  const patient = { fullName: "ผู้ป่วย ทดสอบ", birthDate: "1990-01-01", sex: "F" };
  const p = await call("POST", "/api/patients", patient, a.token);
  assert.equal(p.status, 201, JSON.stringify(p.body));
  const b = await h.signupOwner({ clinicName: "คลินิกทดสอบ B", email: "b@example.com" });
  assert.notEqual(b.clinicCode, a.clinicCode);
  assert.equal((await call("GET", "/api/patients", undefined, b.token)).body.length, 0);
  assert.equal((await call("GET", `/api/patients/${p.body.id}`, undefined, b.token)).status, 404);
  ok("คลินิก B มองไม่เห็นผู้ป่วยของคลินิก A");

  // ----- ทีม DBD: ระงับ / หมดอายุ / ต่ออายุ -----
  const adm = { Authorization: "Admin test-admin-token" };
  assert.equal((await call("GET", "/api/admin/clinics", undefined, undefined, { Authorization: "Admin wrong" })).status, 401);
  assert.equal((await call("GET", "/api/admin/clinics", undefined, a.token)).status, 401);
  const list = await call("GET", "/api/admin/clinics", undefined, undefined, adm);
  assert.equal(list.body.length, 2);
  assert.equal(list.body.find((c: { code: string }) => c.code === a.clinicCode).patients, 1);
  ok("/api/admin ต้องใช้ ADMIN_TOKEN (JWT ผู้ใช้ใช้ไม่ได้)");

  const setStatus = (body: unknown) => call("POST", `/api/admin/clinics/${a.clinicCode}`, body, undefined, adm);
  assert.equal((await setStatus({ action: "suspend" })).body.readOnly, true);
  const blocked = await call("POST", "/api/patients", { ...patient, fullName: "ผู้ป่วย สอง" }, a.token);
  assert.equal(blocked.status, 402);
  assert.equal(blocked.body.code, "READ_ONLY");
  assert.equal((await call("GET", "/api/patients", undefined, a.token)).body.length, 1);
  assert.equal((await call("GET", `/api/patients/${p.body.id}`, undefined, a.token)).status, 200);
  assert.equal((await call("POST", "/api/patients", { ...patient, fullName: "ผู้ป่วย บี" }, b.token)).status, 201);
  ok("ระงับคลินิก A → บันทึกไม่ได้ (402 READ_ONLY) แต่ยังดูข้อมูลได้ · คลินิก B ไม่ได้รับผลกระทบ");

  assert.equal((await setStatus({ action: "activate", until: "2020-01-31" })).body.reason, "expired");
  assert.equal((await call("POST", "/api/patients", { ...patient, fullName: "ผู้ป่วย สอง" }, a.token)).status, 402);
  ok("เลยวันที่ชำระไว้ → ดูได้อย่างเดียว");

  const active = await setStatus({ action: "activate" });
  assert.equal(active.body.readOnly, false);
  assert.equal(active.body.daysLeft, undefined);
  assert.equal((await call("POST", "/api/patients", { ...patient, fullName: "ผู้ป่วย สอง" }, a.token)).status, 201);
  ok("เปิดใช้งาน (ไม่หมดอายุ) → บันทึกได้อีกครั้ง");

  const ext = await call("POST", `/api/admin/clinics/${b.clinicCode}`, { action: "extend-trial", days: 14 }, undefined, adm);
  assert.equal(ext.body.daysLeft, 44);
  ok("ต่อช่วงทดลองใช้ 14 วัน (นับต่อจากวันหมดเดิม) → เหลือ 44 วัน");

  // ----- กันสแปม -----
  const sent = () => (h.output().match(/\/signup\/verify#token=/g) ?? []).length;
  const n0 = sent();
  for (let i = 0; i < 2; i++) assert.equal((await call("POST", "/api/signup", { ...base, email: "b@example.com" })).status, 200);
  await new Promise((r) => setTimeout(r, 300));
  assert.equal(sent(), n0 + 2);
  // คำขอที่ 5 ของ IP นี้ · อีเมลนี้ครบ 3 ครั้งใน 24 ชม. แล้ว → ตอบเหมือนสำเร็จ แต่ไม่ส่งอีเมล
  assert.equal((await call("POST", "/api/signup", { ...base, email: "b@example.com" })).status, 200);
  await new Promise((r) => setTimeout(r, 300));
  assert.equal(sent(), n0 + 2);
  ok("อีเมลเดียวกันส่งลิงก์ได้ไม่เกิน 3 ครั้งต่อวัน (ตอบเหมือนสำเร็จ ไม่บอกว่าถูกจำกัด)");
  assert.equal((await call("POST", "/api/signup", base)).status, 429);
  ok("IP เดียวสมัครได้ไม่เกิน 5 ครั้งต่อชั่วโมง");

  const audits = await call("GET", "/api/audit", undefined, a.token);
  assert.ok(audits.body.some((e: { action: string }) => e.action === "SIGNUP"));
  assert.ok(audits.body.some((e: { action: string; target?: string }) => e.action === "SUBSCRIPTION" && e.target?.startsWith("suspend")));
  ok("บันทึก audit: SIGNUP และ SUBSCRIPTION");

  console.log("\nผ่านทั้งหมด");
} catch (e) {
  console.error(h.output().split("\n").slice(-30).join("\n"));
  throw e;
} finally {
  await h.stop();
}
