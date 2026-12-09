/**
 * ทดสอบ: ตารางเวรทันตแพทย์ (ลงเวร/ทำซ้ำ/คัดลอกสัปดาห์/ชนกัน) + เตือนนัดนอกเวร
 *   npm run test:schedule
 */
import assert from "node:assert/strict";
import { ok, startHarness } from "./harness.js";

const h = await startHarness("schedule");
try {
  const { call } = h;
  const owner = await h.signupOwner({ clinicName: "คลินิกทดสอบเวร", email: "shift@example.com" });
  const O = owner.token;
  const me = (await call("GET", "/api/me", undefined, O)).body.user;
  const nd = await call("POST", "/api/settings/users", { name: "ทพ. เวรเช้า", role: "dentist", username: "doc1" }, O);
  const step = await call("POST", "/api/auth/login", { clinicCode: owner.clinicCode, username: "doc1", password: nd.body.tempPassword });
  const D = (await call("POST", "/api/auth/change-password", { challenge: step.body.challenge, newPassword: "หมอฟัน-ใจดี-2569" })).body.token as string;
  const doc = nd.body.id as string;
  const chairs = (await call("GET", "/api/settings", undefined, O)).body.chairs as { id: string }[];
  const pt = (await call("POST", "/api/patients", { fullName: "ผู้ป่วย นัดเวร", birthDate: "1990-01-01", sex: "F" }, O)).body;

  // วันจันทร์หน้า (อนาคตเสมอ)
  const today = new Date().toLocaleDateString("sv-SE", { timeZone: "Asia/Bangkok" });
  const addDays = (d: string, n: number) => {
    const x = new Date(`${d}T00:00:00Z`);
    x.setUTCDate(x.getUTCDate() + n);
    return x.toISOString().slice(0, 10);
  };
  const dow = new Date(`${today}T00:00:00Z`).getUTCDay();
  const mon = addDays(today, 7 - ((dow + 6) % 7));
  const tue = addDays(mon, 1);

  // ===== ตรวจข้อมูลเวร =====
  const add = (body: Record<string, unknown>, token = O) => call("POST", "/api/shifts", body, token);
  assert.equal((await add({ dentistId: doc, date: mon, start: "09:10", end: "12:00" })).status, 400, "ช่วงละ 15 นาที");
  assert.equal((await add({ dentistId: doc, date: mon, start: "12:00", end: "09:00" })).status, 400);
  assert.equal((await add({ dentistId: doc, date: mon, start: "06:00", end: "09:00" })).status, 400, "ก่อน 07:00");
  assert.equal((await add({ dentistId: doc, date: mon, start: "09:00", end: "12:00" }, D)).status, 403, "หมอจัดเวรเองไม่ได้");

  // เช้า + เย็นวันเดียวกันได้ · ทำซ้ำ 3 สัปดาห์
  const am = await add({ dentistId: doc, date: mon, start: "09:00", end: "12:00", chairId: chairs[0].id, repeatWeeks: 2 });
  assert.equal(am.status, 201, JSON.stringify(am.body));
  assert.deepEqual(
    am.body.map((s: { date: string }) => s.date),
    [mon, addDays(mon, 7), addDays(mon, 14)],
  );
  assert.equal((await add({ dentistId: doc, date: mon, start: "13:00", end: "17:00" })).status, 201);
  ok("ลงเวร: ช่วงละ 15 นาที 07:00–22:00 · วันเดียวหลายช่วงได้ · ทำซ้ำรายสัปดาห์");

  // ชนกัน: หมอคนเดิมเวลาทับ / เก้าอี้เดียวกันกับหมออีกคน · ทำซ้ำแล้วชนสักสัปดาห์ = ไม่สร้างเลย
  assert.equal((await add({ dentistId: doc, date: mon, start: "11:00", end: "14:00" })).status, 409);
  assert.equal((await add({ dentistId: me.id, date: mon, start: "10:00", end: "11:00", chairId: chairs[0].id })).status, 409, "เก้าอี้ชน");
  const before = (await call("GET", `/api/shifts?from=${mon}&days=21`, undefined, O)).body.length;
  assert.equal((await add({ dentistId: doc, date: addDays(mon, -7), start: "10:00", end: "11:00", repeatWeeks: 1 })).status, 409, "สัปดาห์ที่ 2 ชน");
  assert.equal((await call("GET", `/api/shifts?from=${mon}&days=21`, undefined, O)).body.length, before);
  ok("เวรชน (หมอคนเดิม / เก้าอี้เดียวกัน) → 409 และไม่สร้างบางส่วน");

  // ===== นัดนอกเวร =====
  const appt = (start: string, extra: Record<string, unknown> = {}) =>
    call("POST", "/api/appointments", { patientId: pt.id, dentistId: doc, start, durationMin: 30, procedure: "ตรวจฟัน", ...extra }, O);
  const inShift = await appt(`${mon}T09:30`);
  assert.equal(inShift.status, 201, JSON.stringify(inShift.body));
  const lunch = await appt(`${mon}T12:00`);
  assert.equal(lunch.status, 409);
  assert.equal(lunch.body.code, "off_shift");
  assert.match(lunch.body.error, /09:00–12:00, 13:00–17:00/);
  assert.equal((await appt(`${mon}T11:45`)).body.code, "off_shift", "ล้นเวลาเลิกเวร");
  assert.equal((await appt(`${mon}T12:00`, { allowOffShift: true })).status, 201, "ยืนยันแล้วบันทึกได้");
  // วันที่คลินิกจัดเวรแล้วแต่หมอคนนี้ไม่มีเวร
  await add({ dentistId: me.id, date: tue, start: "09:00", end: "17:00" });
  const noShift = await appt(`${tue}T10:00`);
  assert.equal(noShift.body.code, "off_shift");
  assert.match(noShift.body.error, /ไม่มีเวรวันนี้/);
  // วันที่ไม่มีเวรของใครเลย → ไม่เตือน (คลินิกที่ไม่ใช้ตารางเวร)
  assert.equal((await appt(`${addDays(mon, 2)}T10:00`)).status, 201);
  // ย้ายนัดออกนอกเวร → เตือน · แก้หมายเหตุอย่างเดียวไม่เตือน
  const mv = await call("PUT", `/api/appointments/${inShift.body.id}`, { start: `${mon}T17:00` }, O);
  assert.equal(mv.body.code, "off_shift");
  assert.equal((await call("PUT", `/api/appointments/${inShift.body.id}`, { note: "โทรยืนยันแล้ว" }, O)).status, 200);
  ok("นัดนอกเวร → ถามยืนยัน (allowOffShift) · วันที่ไม่มีใครลงเวร = ไม่เตือน · ย้ายนัดออกนอกเวรก็เตือน");

  // ===== แก้/ลบเวร =====
  const tuesShift = (await call("GET", `/api/shifts?from=${tue}&days=1`, undefined, O)).body[0];
  const ed = await call("PUT", `/api/shifts/${tuesShift.id}`, { end: "18:00", note: "อยู่ดึก" }, O);
  assert.equal(ed.status, 200);
  assert.equal(ed.body.end, "18:00");
  const monAm = am.body[0];
  const del = await call("DELETE", `/api/shifts/${monAm.id}`, undefined, O);
  assert.equal(del.body.affectedAppointments, 1, "บอกจำนวนนัดที่ค้างในเวรที่ลบ");
  ok("แก้เวร / ลบเวร → บอกจำนวนนัดที่ค้างอยู่ในช่วงนั้น");

  // ===== คัดลอกสัปดาห์ =====
  const nextMon = addDays(mon, 7);
  const cp = await call("POST", "/api/shifts/copy-week", { from: tue, to: addDays(nextMon, 3) }, O);
  assert.equal(cp.status, 200, JSON.stringify(cp.body));
  // ต้นทาง: จ. 13–17 (doc) + อ. 09–18 (owner) · ปลายทางมี จ. 09–12 (doc ซ้ำจาก repeat) อยู่แล้ว ไม่ชนกับ 13–17
  assert.deepEqual(cp.body, { created: 2, skipped: 0 });
  const again = await call("POST", "/api/shifts/copy-week", { from: mon, to: nextMon }, O);
  assert.deepEqual(again.body, { created: 0, skipped: 2 }, "คัดลอกซ้ำ → ข้ามที่ชน");
  assert.equal((await call("POST", "/api/shifts/copy-week", { from: addDays(mon, 70), to: nextMon }, O)).status, 409);
  ok("คัดลอกเวรทั้งสัปดาห์ · ที่ชนของเดิมจะข้าม");

  // ===== ทุกบทบาทดูได้ =====
  const view = await call("GET", `/api/shifts?from=${mon}&days=7`, undefined, D);
  assert.equal(view.status, 200);
  assert.ok(view.body.every((s: { dentistName?: string }) => s.dentistName));
  ok("ทันตแพทย์ดูตารางเวรได้ (มีชื่อหมอ/เก้าอี้)");

  const rows = await h.sql("select count(*)::int as n from dentist_shifts");
  assert.ok(rows.rows[0].n > 0);
  console.log("\nผ่านทุกข้อ");
} finally {
  await h.stop();
}
