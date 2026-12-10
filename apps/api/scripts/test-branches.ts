/**
 * ทดสอบ: หลายสาขา — สร้างสาขา · ผูกพนักงานกับสาขา · เก้าอี้/คิว/บิล/เลขใบเสร็จ/ปิดยอด/สต็อก/ราคา แยกสาขา · รายงานรวม/แยก
 *   npm run test:branches
 */
import assert from "node:assert/strict";
import { ok, startHarness } from "./harness.js";

const h = await startHarness("branches");
try {
  const { call } = h;
  const owner = await h.signupOwner({ clinicName: "คลินิกสองสาขา", email: "branches@example.com" });
  const O = owner.token;
  const at = (branchId: string) => ({ "X-Branch-Id": branchId });

  // ===== สาขาหลักมีให้ตั้งแต่สมัคร =====
  const me0 = (await call("GET", "/api/me", undefined, O)).body;
  assert.equal(me0.branches.length, 1);
  const main = me0.branches[0];
  assert.equal(main.main, true);
  assert.equal(me0.branchId, main.id);
  ok("สมัครใหม่ → มีสาขาหลัก 1 สาขา · /api/me บอกสาขาที่ทำงานอยู่");

  // ===== สร้างสาขา =====
  assert.equal((await call("POST", "/api/settings/branches", { name: "สาขา 2", code: "b-2" }, O)).status, 400);
  assert.equal((await call("POST", "/api/settings/branches", { name: "สาขา 2", code: "B2", branchNo: "12" }, O)).status, 400);
  const nb = await call("POST", "/api/settings/branches", { name: "สาขาบางนา", code: "b2", address: "99 บางนา กรุงเทพฯ", phone: "02-111-2222", branchNo: "00001" }, O);
  assert.equal(nb.status, 201, JSON.stringify(nb.body));
  const b2 = nb.body.id as string;
  assert.equal(nb.body.code, "B2");
  assert.notEqual((await call("POST", "/api/settings/branches", { name: "ซ้ำ", code: "B2" }, O)).status, 201);
  assert.equal((await call("PUT", `/api/settings/branches/${main.id}`, { name: "สาขาหลัก", active: false }, O)).status, 400);
  assert.equal((await call("GET", "/api/me", undefined, O)).body.branches.length, 2);
  ok("สร้างสาขา: รหัส A-Z0-9 (ตัวพิมพ์ใหญ่) ไม่ซ้ำ · เลขสาขา 5 หลัก · ปิดสาขาหลักไม่ได้ · เจ้าของเห็นทุกสาขา");

  // ===== เก้าอี้แยกสาขา =====
  const ch = await call("POST", "/api/settings/chairs", { name: "Unit 1" }, O, at(b2));
  assert.equal(ch.status, 201, JSON.stringify(ch.body));
  assert.equal(ch.body.branchId, b2);
  const chairsMain = (await call("GET", "/api/chairs", undefined, O)).body as { id: string; branchId: string }[];
  const chairsB2 = (await call("GET", "/api/chairs", undefined, O, at(b2))).body as { id: string; branchId: string }[];
  assert.ok(chairsMain.every((c) => c.branchId === main.id));
  assert.deepEqual(chairsB2.map((c) => c.id), [ch.body.id]);
  ok("เก้าอี้: ชื่อซ้ำข้ามสาขาได้ · หน้าคิวเห็นเฉพาะเก้าอี้ของสาขาที่ทำงานอยู่");

  // ===== พนักงานผูกกับสาขา =====
  const nr = await call("POST", "/api/settings/users", { name: "เคาน์เตอร์ สาขาหลัก", role: "receptionist", username: "front1", branchIds: [main.id] }, O);
  assert.equal(nr.status, 201, JSON.stringify(nr.body));
  const step = await call("POST", "/api/auth/login", { clinicCode: owner.clinicCode, username: "front1", password: nr.body.tempPassword });
  const R = (await call("POST", "/api/auth/change-password", { challenge: step.body.challenge, newPassword: "เคาน์เตอร์-ใจดี-2569" })).body.token as string;
  assert.ok(R);
  const rb = (await call("GET", "/api/branches", undefined, R, at(b2))).body;
  assert.deepEqual(rb.branches.map((b: { id: string }) => b.id), [main.id]);
  assert.equal(rb.current, main.id, "ส่งสาขาที่ไม่มีสิทธิ์ → ใช้สาขาของตัวเอง");
  assert.equal((await call("POST", "/api/settings/users", { name: "x", role: "assistant", username: "zz9", branchIds: ["nope"] }, O)).status, 400);
  ok("พนักงาน: เห็น/ทำงานได้เฉพาะสาขาที่ได้รับมอบหมาย · ขอสาขาอื่นผ่าน header ไม่ได้");

  // ===== ราคาแยกสาขา =====
  const pr = await call("POST", "/api/settings/procedures", { code: "TBR", name: "ทดสอบสาขา", category: "ทั่วไป", price: 100000, keywords: ["ทดสอบสาขา"], branchPrices: { [b2]: 120000, [main.id]: 1 } }, O);
  assert.equal(pr.status, 201, JSON.stringify(pr.body));
  assert.deepEqual(pr.body.branchPrices, { [b2]: 120000 }, "สาขาหลักใช้ราคากลางเสมอ");
  const priceAt = async (headers: Record<string, string>) =>
    ((await call("GET", "/api/procedures", undefined, O, headers)).body as { code: string; price: number; branchPrices?: unknown }[]).find((p) => p.code === "TBR")!;
  assert.equal((await priceAt({})).price, 100000);
  assert.equal((await priceAt(at(b2))).price, 120000);
  assert.equal((await priceAt(at(b2))).branchPrices, undefined);
  ok("ราคา: ราคากลาง + ราคาเฉพาะสาขา · หน้าอื่นเห็นราคาของสาขาที่ทำงานอยู่");

  // ===== คิว + บิล + เลขใบเสร็จแยกสาขา =====
  const meId = me0.user.id as string;
  const pt = (await call("POST", "/api/patients", { fullName: "ผู้ป่วย สองสาขา", birthDate: "1985-01-01", sex: "F" }, O)).body;
  async function visit(headers: Record<string, string>, chairId: string) {
    const a = await call("POST", "/api/queue/walk-in", { patientId: pt.id, dentistId: meId, procedure: "ทดสอบสาขา" }, O, headers);
    assert.equal(a.status, 201, JSON.stringify(a.body));
    assert.equal((await call("POST", `/api/appointments/${a.body.id}/status`, { status: "in_room", chairId }, O, headers)).status, 200);
    assert.equal((await call("POST", `/api/appointments/${a.body.id}/status`, { status: "awaiting_payment" }, O, headers)).status, 200);
    return a.body;
  }
  const vMain = await visit({}, chairsMain[0].id);
  const vB2 = await visit(at(b2), ch.body.id);
  assert.equal(vMain.queueNo, vB2.queueNo, "เลขคิวรันแยกสาขา");
  // ใช้เก้าอี้ของสาขาอื่นไม่ได้
  const wrong = await call("POST", "/api/queue/walk-in", { patientId: pt.id, dentistId: meId, procedure: "ตรวจ" }, O, at(b2));
  assert.notEqual((await call("POST", `/api/appointments/${wrong.body.id}/status`, { status: "in_room", chairId: chairsMain[0].id }, O, at(b2))).status, 200);
  await call("POST", `/api/appointments/${wrong.body.id}/status`, { status: "cancelled" }, O, at(b2));

  const wlMain = (await call("GET", "/api/billing/worklist", undefined, O)).body;
  const wlB2 = (await call("GET", "/api/billing/worklist", undefined, O, at(b2))).body;
  assert.equal(wlMain.pending.length, 1);
  assert.equal(wlB2.pending.length, 1);
  const invMain = wlMain.pending[0].id as string;
  const invB2 = wlB2.pending[0].id as string;
  const dB2 = (await call("GET", `/api/invoices/${invB2}`, undefined, O)).body;
  assert.equal(dB2.items[0].unitPrice, 120000, "บิลสาขา 2 ใช้ราคาสาขา");
  assert.equal(dB2.clinic.address, "99 บางนา กรุงเทพฯ");
  assert.equal(dB2.clinic.phone, "02-111-2222");
  assert.equal(dB2.clinic.branchNo, "00001");
  assert.equal(dB2.clinic.branchName, "สาขาบางนา");
  ok("คิว/บิล: เลขคิวรันแยกสาขา · เก้าอี้สาขาอื่นใช้ไม่ได้ · บิลใช้ราคา + หัวเอกสาร (ที่อยู่/โทร/เลขสาขา) ของสาขา");

  // เคาน์เตอร์สาขาหลักรับชำระบิลสาขา 2 ไม่ได้
  const cash = (total: number) => ({ payments: [{ method: "cash", amount: total }] });
  assert.equal((await call("POST", `/api/invoices/${invB2}/pay`, cash(120000), R)).status, 403);
  const pMain = await call("POST", `/api/invoices/${invMain}/pay`, cash(100000), R);
  assert.equal(pMain.status, 200, JSON.stringify(pMain.body));
  const pB2 = await call("POST", `/api/invoices/${invB2}/pay`, cash(120000), O, at(b2));
  assert.equal(pB2.status, 200, JSON.stringify(pB2.body));
  assert.match(pMain.body.receiptNo, /^RC\d{4}-0001$/);
  assert.match(pB2.body.receiptNo, /^RCB2-\d{4}-0001$/);
  ok("ใบเสร็จ: เลขที่รันแยกสาขา (สาขาหลัก RC6912-0001 · สาขาอื่น RCB2-6912-0001) · พนักงานรับชำระบิลสาขาอื่นไม่ได้");

  // ===== ปิดยอดแยกสาขา =====
  const cMain = (await call("GET", "/api/billing/close", undefined, R)).body;
  assert.equal(cMain.receiptCount, 1);
  assert.equal(cMain.total, 100000);
  const close = await call("POST", "/api/billing/close", { float: 0, cashCounted: 100000 }, R);
  assert.equal(close.status, 201, JSON.stringify(close.body));
  const cB2 = (await call("GET", "/api/billing/close", undefined, O, at(b2))).body;
  assert.equal(cB2.receiptCount, 1, "ปิดยอดสาขาหลักไม่กระทบสาขา 2");
  assert.equal(cB2.history.length, 0);
  ok("ปิดยอด: แยกตามสาขา · ปิดสาขาหนึ่งไม่กระทบอีกสาขา");

  // ===== สต็อกแยกสาขา =====
  const mat = await call("POST", "/api/settings/materials", { code: "GLV", name: "ถุงมือ", unit: "กล่อง", category: "ทั่วไป", reorderPoint: 1 }, O);
  assert.equal(mat.status, 201, JSON.stringify(mat.body));
  assert.equal((await call("POST", `/api/stock/${mat.body.id}/in`, { qty: 5, lot: "L1" }, O, at(b2))).status, 200);
  const stMain = (await call("GET", "/api/stock", undefined, O)).body;
  const stB2 = (await call("GET", "/api/stock", undefined, O, at(b2))).body;
  assert.equal(stMain.items.find((i: { id: string }) => i.id === mat.body.id).onHand, 0);
  assert.equal(stB2.items.find((i: { id: string }) => i.id === mat.body.id).onHand, 5);
  assert.equal((await call("POST", `/api/stock/${mat.body.id}/out`, { qty: 1, reason: "ใช้" }, O)).status, 409, "สาขาหลักไม่มีของ");
  ok("สต็อก: รายการวัสดุใช้ร่วมกัน · ล็อต/ยอดคงเหลือ/เบิก แยกสาขา");

  // ===== รายงาน: รวมทุกสาขา / แยกสาขา =====
  const today = new Date().toLocaleDateString("sv-SE", { timeZone: "Asia/Bangkok" });
  const rAll = (await call("GET", `/api/reports/summary?from=${today}&to=${today}`, undefined, O)).body;
  const rB2 = (await call("GET", `/api/reports/summary?from=${today}&to=${today}&branch=${b2}`, undefined, O)).body;
  assert.equal(rAll.kpis.revenue, 220000);
  assert.equal(rB2.kpis.revenue, 120000);
  assert.equal(rAll.byBranch.length, 2);
  ok("รายงาน: เจ้าของดูรวมทุกสาขา (แยกยอดต่อสาขา) หรือเลือกสาขาเดียว");
  console.log("\nผ่านทุกข้อ");
} finally {
  await h.stop();
}
