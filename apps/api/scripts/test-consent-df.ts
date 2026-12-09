/**
 * ทดสอบ: ตัวแก้ไขเทมเพลต E-Consent + รอบจ่ายค่ามือหมอ (ฐานข้อมูลชั่วคราว ไม่แตะข้อมูลเดโม)
 *   npm run test:consent-df
 */
import assert from "node:assert/strict";
import { ok, startHarness } from "./harness.js";

const h = await startHarness("consent_df");
try {
  const { call } = h;
  const owner = await h.signupOwner({ clinicName: "คลินิกทดสอบ DF", email: "df@example.com" });
  const O = owner.token;

  // พนักงาน: ทันตแพทย์ 1 คน (รหัสชั่วคราว → ตั้งรหัสใหม่ตอนเข้าระบบครั้งแรก)
  const newDentist = await call("POST", "/api/settings/users", { name: "ทพญ. ทดสอบ", role: "dentist", username: "dentist1" }, O);
  assert.equal(newDentist.status, 201, JSON.stringify(newDentist.body));
  const step = await call("POST", "/api/auth/login", { clinicCode: owner.clinicCode, username: "dentist1", password: newDentist.body.tempPassword });
  assert.equal(step.body.step, "change-password");
  const D = (await call("POST", "/api/auth/change-password", { challenge: step.body.challenge, newPassword: "หมอฟัน-ใจดี-2569" })).body.token as string;
  assert.ok(D);
  const dentistId = newDentist.body.id as string;
  const me = (await call("GET", "/api/me", undefined, O)).body.user;

  // ======================= E-Consent =======================
  const list = await call("GET", "/api/settings/consent-templates", undefined, O);
  assert.equal(list.body.templates.length, 4);
  assert.deepEqual(list.body.vars, ["patient", "procedure", "teeth", "dentist", "clinic"]);
  const general = list.body.templates[0];
  assert.equal((await call("GET", "/api/settings/consent-templates", undefined, D)).status, 403);
  ok("เจ้าของเห็นเทมเพลต 4 แบบ + ตัวแปรที่ใช้ได้ · ทันตแพทย์เข้าหน้านี้ไม่ได้");

  const bad1 = await call("PUT", `/api/settings/consent-templates/${general.id}`, { ...general, body: ["ข้าพเจ้า {patinet} ยินยอม"] }, O);
  assert.equal(bad1.status, 400);
  assert.equal(bad1.body.field, "body");
  assert.match(bad1.body.error, /\{patinet\}/);
  const bad2 = await call("PUT", `/api/settings/consent-templates/${general.id}`, { ...general, checks: [{ id: "x", label: "ไม่บังคับ", required: false }] }, O);
  assert.equal(bad2.body.field, "checks");
  assert.equal((await call("PUT", `/api/settings/consent-templates/${general.id}`, { ...general, body: ["   "] }, O)).body.field, "body");
  ok("ตัวแปรสะกดผิด / ไม่มีข้อยินยอมที่บังคับ / เนื้อหาว่าง → ถูกปฏิเสธ");

  const created = await call(
    "POST",
    "/api/settings/consent-templates",
    {
      title: "หนังสือยินยอมฟอกสีฟัน",
      body: ["ข้าพเจ้า {patient} ยินยอมรับการฟอกสีฟันที่ {clinic}", "อาจมีอาการเสียวฟันชั่วคราว"],
      checks: [
        { label: "ยินยอมรับการรักษา", required: true },
        { label: "รับข่าวสาร", required: false },
      ],
    },
    O,
  );
  assert.equal(created.status, 201, JSON.stringify(created.body));
  assert.deepEqual(
    created.body.checks.map((c: { id: string }) => c.id),
    ["c1", "c2"],
  );
  ok("สร้างเทมเพลตใหม่ (ข้อยินยอมได้ id อัตโนมัติ)");

  const patient = (await call("POST", "/api/patients", { fullName: "ผู้ป่วย ยินยอม", birthDate: "1985-05-05", sex: "M" }, O)).body;
  const consent = await call("POST", `/api/patients/${patient.id}/consents`, { templateId: created.body.id, dentistId: me.id, procedure: "ฟอกสีฟัน" }, O);
  assert.equal(consent.status, 201);
  assert.equal(consent.body.body[0], "ข้าพเจ้า ผู้ป่วย ยินยอม ยินยอมรับการฟอกสีฟันที่ คลินิกทดสอบ DF");

  const edited = await call("PUT", `/api/settings/consent-templates/${created.body.id}`, { ...created.body, body: ["ข้อความใหม่ของ {clinic}"], checks: [...created.body.checks, { label: "ข้อใหม่", required: false }] }, O);
  assert.equal(edited.status, 200);
  assert.deepEqual(
    edited.body.checks.map((c: { id: string }) => c.id),
    ["c1", "c2", "c3"],
  );
  assert.equal(edited.body.used, 1);
  const still = await call("GET", `/api/consents/${consent.body.id}`, undefined, O);
  assert.equal(still.body.body[0], "ข้าพเจ้า ผู้ป่วย ยินยอม ยินยอมรับการฟอกสีฟันที่ คลินิกทดสอบ DF");
  assert.equal(still.body.body.length, 2);
  ok("แก้เทมเพลตแล้ว เอกสารที่ออกไปแล้วยังเป็นข้อความเดิม · id ข้อยินยอมเดิมคงอยู่");

  const off = await call("PUT", `/api/settings/consent-templates/${created.body.id}`, { ...edited.body, active: false }, O);
  assert.equal(off.body.active, false);
  const pick = await call("GET", "/api/consent-templates", undefined, O);
  assert.equal(pick.body.length, 4);
  assert.ok(!pick.body.some((t: { id: string }) => t.id === created.body.id));
  assert.equal((await call("POST", `/api/patients/${patient.id}/consents`, { templateId: created.body.id, dentistId: me.id }, O)).status, 400);
  assert.equal((await call("GET", `/api/consents/${consent.body.id}`, undefined, O)).status, 200);
  ok("ปิดใช้งานเทมเพลต → ไม่มีให้เลือกตอนออกเอกสารใหม่ แต่เอกสารเดิมยังเปิดได้");

  // ======================= DF =======================
  const procs = (await call("GET", "/api/procedures", undefined, O)).body as { id: string; code: string; name: string; price: number }[];
  const comp = procs.find((p) => p.code === "COMP1")!; // 900 บาท
  const crown = procs.find((p) => p.code === "CROWN")!; // 12,000 บาท
  const chairId = (await call("GET", "/api/settings", undefined, O)).body.chairs[0].id;

  /** walk-in → เข้าห้อง → เสร็จ → รับชำระ (คืน id บิล) */
  async function visit(dentist: string, proc: { id: string; name: string; price: number }) {
    const p = (await call("POST", "/api/patients", { fullName: `ผู้ป่วย ${Math.random().toString(36).slice(2, 8)}`, birthDate: "1990-01-01", sex: "F" }, O)).body;
    const a = await call("POST", "/api/queue/walk-in", { patientId: p.id, dentistId: dentist, procedure: proc.name }, O);
    assert.equal(a.status, 201, JSON.stringify(a.body));
    assert.equal((await call("POST", `/api/appointments/${a.body.id}/status`, { status: "in_room", chairId }, O)).status, 200);
    assert.equal((await call("POST", `/api/appointments/${a.body.id}/status`, { status: "awaiting_payment" }, O)).status, 200);
    const inv = (await call("GET", `/api/invoices?patientId=${p.id}`, undefined, O)).body[0];
    const items = [{ procedureId: proc.id, name: proc.name, qty: 1, unitPrice: proc.price, dentistId: dentist }];
    const paid = await call("POST", `/api/invoices/${inv.id}/pay`, { items, payments: [{ method: "transfer", amount: proc.price, ref: "T1" }] }, O);
    assert.equal(paid.status, 200, JSON.stringify(paid.body));
    return inv.id as string;
  }
  await visit(me.id, comp);
  await visit(dentistId, crown);
  assert.equal((await call("POST", "/api/billing/close", { float: 0, cashCounted: 0 }, O)).status, 201);
  await visit(dentistId, comp); // ใบนี้ยังไม่ปิดยอดประจำวัน

  const thisMonth = new Date().toLocaleDateString("sv-SE", { timeZone: "Asia/Bangkok" }).slice(0, 7);
  const cur = await call("GET", `/api/df?month=${thisMonth}`, undefined, O);
  assert.equal(cur.body.period.canClose, false);
  assert.match(cur.body.period.reason, /หลังจบเดือน/);
  assert.equal((await call("POST", "/api/df/close", { month: thisMonth }, O)).status, 409);
  ok("เดือนปัจจุบันยังปิดรอบไม่ได้");

  // ย้ายข้อมูลทั้งหมดไปเดือนที่แล้ว (เหมือนผ่านไปหนึ่งเดือน) แล้วเริ่ม API ใหม่
  await h.restart(async () => {
    await h.sql("update invoices set paid_at = paid_at - interval '1 month', created_at = created_at - interval '1 month', updated_at = updated_at - interval '1 month'");
    await h.sql("update day_closes set closed_at = closed_at - interval '1 month'");
    await h.sql(`update appointments set start = to_char((start || ':00')::timestamp - interval '1 month', 'YYYY-MM-DD"T"HH24:MI')`);
  });
  const prevMonth = (await h.sql("select to_char(paid_at at time zone 'Asia/Bangkok', 'YYYY-MM') as m from invoices limit 1")).rows[0].m as string;

  let r = await call("GET", `/api/df?month=${prevMonth}`, undefined, O);
  assert.equal(r.body.period.canClose, false);
  assert.equal(r.body.period.unclosedReceipts, 1);
  assert.match(r.body.period.reason, /ยังไม่ได้ปิดยอดประจำวัน/);
  ok("มีใบเสร็จที่ยังไม่ปิดยอดประจำวัน → ปิดรอบ DF ไม่ได้ (บอกจำนวนใบ)");

  assert.equal((await call("POST", "/api/billing/close", { float: 0, cashCounted: 0 }, O)).status, 201);
  r = await call("GET", `/api/df?month=${prevMonth}`, undefined, O);
  assert.equal(r.body.period.canClose, true);
  assert.equal(r.body.period.pending, 2);
  const liveDentist = r.body.dentists.find((d: { dentistId: string }) => d.dentistId === dentistId);
  // ครอบฟัน 12,000 + อุด 900 = 12,900 × 40% = 5,160 บาท
  assert.equal(liveDentist.total, 516_000);
  assert.equal(liveDentist.payout, null);

  const closed = await call("POST", "/api/df/close", { month: prevMonth }, O);
  assert.equal(closed.status, 200, JSON.stringify(closed.body));
  assert.equal(closed.body.closed, 2);
  assert.equal(closed.body.period.pending, 0);
  assert.equal((await call("POST", "/api/df/close", { month: prevMonth }, O)).status, 409);
  ok("ปิดรอบเดือนที่แล้ว: ล็อกตัวเลขทันตแพทย์ 2 คน · ปิดซ้ำไม่ได้");

  assert.equal((await call("PUT", `/api/df/rules/${dentistId}`, { defaultPercent: 80, byCategory: {}, dailyMinimum: 0 }, O)).status, 200);
  r = await call("GET", `/api/df?month=${prevMonth}&dentistId=${dentistId}`, undefined, O);
  const locked = r.body.dentists[0];
  assert.equal(locked.total, 516_000);
  assert.equal(locked.rule.defaultPercent, 40);
  assert.equal(locked.payout.status, "closed");
  assert.equal(locked.lines.length, 2);
  ok("แก้กฎเป็น 80% หลังปิดรอบ → ยอดเดือนที่ปิดแล้วยังเป็น 40% (5,160 บาท)");

  // ทันตแพทย์เห็นเฉพาะของตัวเอง
  const mine = await call("GET", `/api/df?month=${prevMonth}`, undefined, D);
  assert.equal(mine.body.dentists.length, 1);
  assert.equal(mine.body.dentists[0].dentistId, dentistId);
  assert.equal(mine.body.period, undefined);
  const ownerPayout = (await call("GET", "/api/df/payouts", undefined, O)).body.find((p: { dentistId: string }) => p.dentistId === me.id);
  assert.equal((await call("GET", `/api/df/payouts/${ownerPayout.id}`, undefined, D)).status, 404);
  assert.equal((await call("GET", `/api/df/payouts/${locked.payout.id}`, undefined, D)).status, 200);
  assert.equal((await call("POST", `/api/df/payouts/${locked.payout.id}/pay`, { paidAt: "2026-01-01", method: "cash" }, D)).status, 403);
  assert.equal((await call("GET", "/api/df/payouts", undefined, D)).body.length, 1);
  ok("ทันตแพทย์เห็นเฉพาะรอบของตัวเอง · บันทึกจ่ายไม่ได้");

  const pid = locked.payout.id;
  const tomorrow = new Date(Date.now() + 2 * 864e5).toLocaleDateString("sv-SE", { timeZone: "Asia/Bangkok" });
  assert.equal((await call("POST", `/api/df/payouts/${pid}/pay`, { paidAt: tomorrow, method: "transfer" }, O)).status, 400);
  const today = new Date().toLocaleDateString("sv-SE", { timeZone: "Asia/Bangkok" });
  assert.equal((await call("POST", `/api/df/payouts/${pid}/pay`, { paidAt: today, method: "cheque" }, O)).status, 400);
  const paid = await call("POST", `/api/df/payouts/${pid}/pay`, { paidAt: today, method: "transfer", ref: "KBank 123" }, O);
  assert.equal(paid.status, 200);
  assert.equal(paid.body.status, "paid");
  assert.equal((await call("POST", `/api/df/payouts/${pid}/reopen`, {}, O)).status, 409);
  ok("บันทึกจ่าย (ห้ามวันในอนาคต / วิธีจ่ายต้องถูก) · จ่ายแล้วเปิดรอบใหม่ไม่ได้");

  const csv = await call("GET", `/api/df/export?month=${prevMonth}&dentistId=${dentistId}`, undefined, O);
  assert.match(String(csv.body), /จ่ายแล้ว/);
  assert.match(String(csv.body), /"40"/);
  ok("CSV ใช้ตัวเลขที่ล็อกไว้ + สถานะการจ่าย");

  // ข้อมูลอยู่ใน DB จริง (เริ่ม API ใหม่แล้วยังอยู่)
  await h.restart();
  r = await call("GET", `/api/df?month=${prevMonth}&dentistId=${dentistId}`, undefined, O);
  assert.equal(r.body.dentists[0].payout.status, "paid");
  assert.equal(r.body.dentists[0].payout.payRef, "KBank 123");
  assert.equal(r.body.dentists[0].total, 516_000);
  ok("เริ่ม API ใหม่ → รอบจ่ายยังอยู่ครบ");

  // ยกเลิกการจ่าย → เปิดรอบใหม่ → คำนวณสดด้วยกฎใหม่ 80% → ปิดใหม่
  assert.equal((await call("POST", `/api/df/payouts/${pid}/unpay`, {}, O)).body.status, "closed");
  assert.equal((await call("POST", `/api/df/payouts/${pid}/reopen`, {}, O)).status, 200);
  r = await call("GET", `/api/df?month=${prevMonth}&dentistId=${dentistId}`, undefined, O);
  assert.equal(r.body.dentists[0].payout, null);
  assert.equal(r.body.dentists[0].total, 1_032_000);
  assert.equal(r.body.period.pending, 1);
  const again = await call("POST", "/api/df/close", { month: prevMonth }, O);
  assert.equal(again.body.closed, 1);
  ok("ยกเลิกการจ่าย → เปิดรอบใหม่ → คิดสดตามกฎ 80% (10,320 บาท) → ปิดรอบเฉพาะคนที่ยังไม่ปิด");

  const audits = (await call("GET", "/api/audit", undefined, O)).body as { action: string; target?: string }[];
  for (const k of ["close", "pay", "unpay", "reopen"]) assert.ok(audits.some((e) => e.action === "DF_PAYOUT" && e.target?.includes(`:${k}`)), k);
  ok("audit: DF_PAYOUT close / pay / unpay / reopen");

  console.log("\nผ่านทั้งหมด");
} catch (e) {
  console.error(h.output().split("\n").slice(-30).join("\n"));
  throw e;
} finally {
  await h.stop();
}
