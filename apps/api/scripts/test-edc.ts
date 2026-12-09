/**
 * ทดสอบ: เครื่อง EDC + รายละเอียดสลิปบัตร + ค่าธรรมเนียม + กระทบยอด settlement ตอนปิดยอด + รายงานบัตร
 *   npm run test:edc
 */
import assert from "node:assert/strict";
import { ok, startHarness } from "./harness.js";

const h = await startHarness("edc");
try {
  const { call } = h;
  const owner = await h.signupOwner({ clinicName: "คลินิกทดสอบบัตร", email: "edc@example.com" });
  const O = owner.token;
  const me = (await call("GET", "/api/me", undefined, O)).body.user;
  const month = new Date().toLocaleDateString("sv-SE", { timeZone: "Asia/Bangkok" }).slice(0, 7);
  const chairId = (await call("GET", "/api/settings", undefined, O)).body.chairs[0].id;
  const pt = (await call("POST", "/api/patients", { fullName: "ผู้ป่วย รูดบัตร", birthDate: "1980-01-01", sex: "M" }, O)).body;

  /** walk-in → รอชำระ → บิลร่าง ราคาตามที่กำหนด */
  async function bill(price: number) {
    const a = await call("POST", "/api/queue/walk-in", { patientId: pt.id, dentistId: me.id, procedure: "ตรวจ" }, O);
    await call("POST", `/api/appointments/${a.body.id}/status`, { status: "in_room", chairId }, O);
    await call("POST", `/api/appointments/${a.body.id}/status`, { status: "awaiting_payment" }, O);
    const list = (await call("GET", `/api/invoices?patientId=${pt.id}`, undefined, O)).body as { id: string; status: string }[];
    const id = list.find((i) => i.status === "draft")!.id;
    const items = [{ name: "ค่ารักษา", teeth: [], qty: 1, unitPrice: price, discount: 0 }];
    assert.equal((await call("PUT", `/api/invoices/${id}`, { items }, O)).status, 200);
    return id;
  }
  const payCard = (id: string, amount: number, card: Record<string, unknown>) => call("POST", `/api/invoices/${id}/pay`, { payments: [{ method: "card", amount, card }] }, O);
  const slip = { brand: "visa", type: "credit", last4: "4242", approval: "a1b2c3" };

  // ===== ยังไม่ตั้งเครื่อง: ต้องมีเลขท้าย/รหัสอนุมัติ ค่าธรรมเนียม 0 =====
  const b0 = await bill(50000);
  assert.equal((await payCard(b0, 50000, { ...slip, last4: "42" })).status, 400);
  assert.equal((await payCard(b0, 50000, { ...slip, approval: "12" })).status, 400);
  const r0 = await payCard(b0, 50000, slip);
  assert.equal(r0.status, 200, JSON.stringify(r0.body));
  assert.deepEqual(r0.body.payments[0].card, { brand: "visa", type: "credit", last4: "4242", approval: "A1B2C3", fee: 0 });
  ok("ไม่มีเครื่อง EDC ในระบบ: บันทึกเลขท้าย 4 หลัก + รหัสอนุมัติ (ตัวพิมพ์ใหญ่) ค่าธรรมเนียม 0");

  // ===== ตั้งค่าเครื่อง =====
  assert.equal((await call("PUT", "/api/settings/edc", { terminals: [{ name: "K", bank: "กสิกรไทย", mdrCredit: 160, mdrDebit: 55 }] }, O)).status, 400);
  assert.equal((await call("PUT", "/api/settings/edc", { terminals: [{ name: "KBank 1", bank: "กสิกรไทย", mdrCredit: 1600, mdrDebit: 55 }] }, O)).status, 400);
  const set = await call(
    "PUT",
    "/api/settings/edc",
    {
      terminals: [
        { name: "KBank 1", bank: "กสิกรไทย", tid: "71234567", mdrCredit: 160, mdrDebit: 55 },
        { name: "SCB 1", bank: "ไทยพาณิชย์", mdrCredit: 175, mdrDebit: 60 },
      ],
    },
    O,
  );
  assert.equal(set.status, 200, JSON.stringify(set.body));
  const [kb, scb] = set.body as { id: string; name: string }[];
  ok("ตั้งค่าเครื่อง EDC: ชื่อ ≥ 2 ตัว · ค่าธรรมเนียม 0–10%");

  // ===== มีเครื่องแล้ว: ต้องเลือกเครื่อง · ค่าธรรมเนียมตามประเภทบัตร =====
  const b1 = await bill(100000);
  assert.equal((await payCard(b1, 100000, slip)).status, 400, "ต้องเลือกเครื่อง");
  const r1 = await payCard(b1, 100000, { ...slip, terminalId: kb.id });
  assert.equal(r1.body.payments[0].card.fee, 1600); // 1,000 × 1.60% = 16.00
  assert.equal(r1.body.clinic.edcTerminals.length, 2);
  const b2 = await bill(33333);
  const r2 = await call(
    "POST",
    `/api/invoices/${b2}/pay`,
    { payments: [{ method: "cash", amount: 3333 }, { method: "card", amount: 30000, card: { ...slip, type: "debit", brand: "thai", terminalId: kb.id } }] },
    O,
  );
  assert.equal(r2.status, 200, JSON.stringify(r2.body));
  assert.equal(r2.body.payments[1].card.fee, 165); // 300 × 0.55%
  const b3 = await bill(20000);
  const r3 = await payCard(b3, 20000, { ...slip, terminalId: scb.id });
  assert.equal(r3.body.payments[0].card.fee, 350);
  ok("รูดบัตร: เลือกเครื่อง · เครดิต 1.60% = 16 บาท · เดบิต 0.55% · แยกจ่ายเงินสด + บัตรได้");

  // ยกเลิกใบ SCB → ไม่นับในยอดที่ต้องกระทบ
  assert.equal((await call("POST", `/api/invoices/${r3.body.id}/void`, { reason: "รูดผิดเครื่อง" }, O)).status, 200);

  // ===== ปิดยอด: ต้องกรอกยอด settlement ทุกเครื่องที่มีรายการ =====
  const sum = (await call("GET", "/api/billing/close", undefined, O)).body;
  assert.deepEqual(
    sum.cards.map((g: { name: string; count: number; expected: number; fee: number }) => [g.name, g.count, g.expected, g.fee]),
    [
      ["KBank 1", 2, 130000, 1765],
      ["ไม่ระบุเครื่อง", 1, 50000, 0],
    ],
  );
  const cash = 3333;
  assert.equal((await call("POST", "/api/billing/close", { float: 0, cashCounted: cash }, O)).status, 400);
  assert.equal((await call("POST", "/api/billing/close", { float: 0, cashCounted: cash, cardSettled: { [kb.id]: 130000 } }, O)).status, 400, "ขาดเครื่องไม่ระบุ");
  const mismatch = await call("POST", "/api/billing/close", { float: 0, cashCounted: cash, cardSettled: { [kb.id]: 100000, "": 50000 } }, O);
  assert.equal(mismatch.status, 400);
  assert.match(mismatch.body.error, /ยอดบัตรไม่ตรง/);
  const closed = await call("POST", "/api/billing/close", { float: 0, cashCounted: cash, cardSettled: { [kb.id]: 100000, "": 50000 }, note: "รายการ 300 บาทยังไม่ได้ settle" }, O);
  assert.equal(closed.status, 201, JSON.stringify(closed.body));
  assert.equal(closed.body.cardDiff, -30000);
  assert.equal(closed.body.cardSettlements.length, 2);
  ok("ปิดยอด: กรอกยอดสลิป settlement ทุกเครื่อง · ไม่ตรงต้องมีหมายเหตุ · ใบยกเลิกไม่นับ");

  // ไม่มีรายการบัตร → ไม่ต้องกรอก
  const b4 = await bill(10000);
  await call("POST", `/api/invoices/${b4}/pay`, { payments: [{ method: "transfer", amount: 10000 }] }, O);
  const c2 = await call("POST", "/api/billing/close", { float: 0, cashCounted: 0 }, O);
  assert.equal(c2.status, 201, JSON.stringify(c2.body));
  assert.equal(c2.body.cardSettlements, undefined);
  ok("รอบที่ไม่มีบัตร ปิดยอดได้ตามเดิม");

  // ===== เอาเครื่องที่เคยใช้ออก → ปิดใช้งานแทน · ใบเก่ายังอ้างชื่อได้ =====
  const set2 = await call("PUT", "/api/settings/edc", { terminals: [{ id: scb.id, name: "SCB 1", bank: "ไทยพาณิชย์", mdrCredit: 175, mdrDebit: 60 }] }, O);
  assert.equal(set2.status, 200);
  assert.deepEqual(
    set2.body.map((t: { name: string; active?: boolean }) => [t.name, t.active !== false]),
    [
      ["SCB 1", true],
      ["KBank 1", false],
    ],
  );
  const b5 = await bill(10000);
  assert.equal((await payCard(b5, 10000, { ...slip, terminalId: kb.id })).status, 400, "เครื่องที่ปิดใช้งานเลือกไม่ได้");
  ok("เอาเครื่องที่มีประวัติออก → เก็บไว้แบบปิดใช้งาน เลือกรูดไม่ได้");

  // ===== รายงานบัตรรายเดือน =====
  const rep = await call("GET", `/api/reports/cards?month=${month}`, undefined, O);
  assert.equal(rep.status, 200, JSON.stringify(rep.body));
  assert.deepEqual(rep.body.totals, { count: 3, amount: 180000, fee: 1765, net: 178235 });
  const kbRow = rep.body.terminals.find((t: { name: string }) => t.name === "KBank 1");
  assert.deepEqual([kbRow.credit, kbRow.debit, kbRow.net], [100000, 30000, 128235]);
  assert.ok(rep.body.rows.every((r: { approval: string }) => r.approval === "A1B2C3"));
  ok("รายงานบัตร: ยอดรูด − ค่าธรรมเนียม = ยอดโอนเข้า แยกเครื่อง/เครดิต-เดบิต");

  // ===== สิทธิ์ =====
  const den = await call("POST", "/api/settings/users", { name: "หมอ", role: "dentist", username: "doc1" }, O);
  const st = await call("POST", "/api/auth/login", { clinicCode: owner.clinicCode, username: "doc1", password: den.body.tempPassword });
  const D = (await call("POST", "/api/auth/change-password", { challenge: st.body.challenge, newPassword: "หมอฟัน-ใจดี-2569" })).body.token as string;
  assert.equal((await call("GET", `/api/reports/cards?month=${month}`, undefined, D)).status, 403);
  assert.equal((await call("PUT", "/api/settings/edc", { terminals: [] }, D)).status, 403);
  ok("ทันตแพทย์: ดูรายงานบัตร / ตั้งเครื่อง EDC ไม่ได้");

  console.log("\nผ่านทุกข้อ");
} finally {
  await h.stop();
}
