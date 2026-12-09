/**
 * ทดสอบ: ใบเสร็จในนามผู้ซื้อ + ใบกำกับภาษี (คลินิกจด VAT) + รายงานภาษีขาย (ฐานข้อมูลชั่วคราว)
 *   npm run test:tax
 */
import assert from "node:assert/strict";
import { ok, startHarness } from "./harness.js";

const h = await startHarness("tax");
try {
  const { call } = h;
  const owner = await h.signupOwner({ clinicName: "คลินิกทดสอบ VAT", email: "vat@example.com" });
  const O = owner.token;
  const me = (await call("GET", "/api/me", undefined, O)).body.user;
  const month = new Date().toLocaleDateString("sv-SE", { timeZone: "Asia/Bangkok" }).slice(0, 7);

  // ===== ตั้งค่าคลินิก =====
  const base = { name: "คลินิกทดสอบ VAT", phone: "021234567" };
  assert.equal((await call("PUT", "/api/settings/clinic", { ...base, vatRegistered: true }, O)).body.field, "taxId");
  assert.equal((await call("PUT", "/api/settings/clinic", { ...base, vatRegistered: true, taxId: "0105555000001" }, O)).body.field, "address");
  assert.equal((await call("PUT", "/api/settings/clinic", { ...base, taxId: "0105555000001", address: "1 ถนนสุขุมวิท", branchNo: "12" }, O)).body.field, "branchNo");
  const set = await call("PUT", "/api/settings/clinic", { ...base, vatRegistered: true, taxId: "0105555000001", address: "1 ถนนสุขุมวิท กรุงเทพฯ", branchNo: "" }, O);
  assert.equal(set.status, 200, JSON.stringify(set.body));
  assert.equal(set.body.vatRegistered, true);
  ok("ตั้งค่า VAT: ต้องมีเลขผู้เสียภาษี + ที่อยู่ · เลขสาขา 5 หลัก");

  // สินค้าที่มี VAT (ราคารวม VAT): แปรงสีฟัน 107 บาท
  const brush = await call("POST", "/api/settings/procedures", { code: "BRUSH", name: "แปรงสีฟัน", category: "สินค้า", price: 10700, vat: true }, O);
  assert.equal(brush.status, 201, JSON.stringify(brush.body));
  assert.equal(brush.body.vat, true);
  const procs = (await call("GET", "/api/procedures", undefined, O)).body as { id: string; code: string; price: number; name: string }[];
  const scale = procs.find((p) => p.code === "SCALE")!; // 800 บาท ยกเว้น VAT
  const chairId = (await call("GET", "/api/settings", undefined, O)).body.chairs[0].id;

  /** walk-in → เข้าห้อง → รอชำระ → คืนบิลร่าง */
  async function visit(patientId: string, procedure: string) {
    const a = await call("POST", "/api/queue/walk-in", { patientId, dentistId: me.id, procedure }, O);
    assert.equal(a.status, 201, JSON.stringify(a.body));
    await call("POST", `/api/appointments/${a.body.id}/status`, { status: "in_room", chairId }, O);
    await call("POST", `/api/appointments/${a.body.id}/status`, { status: "awaiting_payment" }, O);
    const list = (await call("GET", `/api/invoices?patientId=${patientId}`, undefined, O)).body as { id: string; status: string }[];
    return (await call("GET", `/api/invoices/${list.find((i) => i.status === "draft")!.id}`, undefined, O)).body;
  }
  const pay = (id: string, amount: number, extra: Record<string, unknown> = {}) =>
    call("POST", `/api/invoices/${id}/pay`, { payments: [{ method: "transfer", amount }], ...extra }, O);

  const pt = (await call("POST", "/api/patients", { fullName: "ผู้ป่วย ภาษี", birthDate: "1985-01-01", sex: "F", address: "99 หมู่ 1 นนทบุรี" }, O)).body;

  // ===== ใบกำกับภาษีในนามบริษัท =====
  const inv = await visit(pt.id, "ขูดหินปูน");
  assert.equal(inv.clinic.vatRegistered, true);
  const items = [
    ...inv.items,
    { procedureId: brush.body.id, name: "แปรงสีฟัน", teeth: [], qty: 1, unitPrice: 10700, discount: 0 },
    { name: "น้ำยาบ้วนปาก", teeth: [], qty: 1, unitPrice: 5350, discount: 0, vat: true },
  ];
  assert.equal((await call("PUT", `/api/invoices/${inv.id}`, { items, buyer: { name: "บริษัท ตัวอย่าง จำกัด", taxId: "123" } }, O)).status, 400);
  assert.equal((await call("PUT", `/api/invoices/${inv.id}`, { items, buyer: { name: "บริษัท ตัวอย่าง จำกัด", taxId: "0105560000002" } }, O)).status, 400, "มีเลขผู้เสียภาษีต้องมีที่อยู่");
  const buyer = { name: "บริษัท ตัวอย่าง จำกัด", taxId: "0105560000002", branchNo: "00001", address: "88 ถนนพระราม 9 กรุงเทพฯ" };
  const saved = await call("PUT", `/api/invoices/${inv.id}`, { items, buyer }, O);
  assert.equal(saved.status, 200, JSON.stringify(saved.body));
  assert.deepEqual(
    saved.body.items.map((i: { vat?: boolean }) => !!i.vat),
    [false, true, true],
    "ร่าง: แสดงรายการที่จะมี VAT",
  );
  const total = scale.price + 10700 + 5350;
  const paid = await pay(inv.id, total);
  assert.equal(paid.status, 200, JSON.stringify(paid.body));
  const t1 = paid.body;
  assert.match(t1.taxInvoiceNo, /^TX\d{4}-0001$/);
  assert.deepEqual(t1.vat, { rate: 7, taxable: 16050, base: 15000, amount: 1050, exempt: scale.price });
  assert.deepEqual(t1.buyer, buyer);
  assert.equal(t1.seller.taxId, "0105555000001");
  assert.equal(t1.seller.branchNo, undefined, "สำนักงานใหญ่");
  ok(`ใบกำกับภาษี ${t1.taxInvoiceNo}: แยกยกเว้น ${scale.price / 100} / ก่อน VAT 150 / VAT 10.50 · ผู้ซื้อ + ผู้ขาย ณ วันออก`);

  // ===== ใบที่มีแต่ค่ารักษา → ใบเสร็จธรรมดา · ไม่ระบุผู้ซื้อ → ใช้ผู้ป่วย =====
  const inv2 = await visit(pt.id, "ขูดหินปูน");
  const r2 = (await pay(inv2.id, inv2.total)).body;
  assert.equal(r2.taxInvoiceNo, undefined);
  assert.equal(r2.vat, undefined);
  assert.equal(r2.buyer, undefined);
  const inv3 = await visit(pt.id, "ซื้อแปรง");
  const items3 = [{ procedureId: brush.body.id, name: "แปรงสีฟัน", teeth: [], qty: 2, unitPrice: 10700, discount: 0 }];
  const r3 = (await pay(inv3.id, 21400, { items: items3 })).body;
  assert.match(r3.taxInvoiceNo, /-0002$/);
  assert.deepEqual(r3.buyer, { name: "ผู้ป่วย ภาษี", address: "99 หมู่ 1 นนทบุรี" });
  ok("ค่ารักษาล้วน → ใบเสร็จธรรมดา (ไม่มีเลข TX) · ใบกำกับภาษีไม่ระบุผู้ซื้อ → ชื่อ/ที่อยู่ผู้ป่วย");

  // ===== ยกเลิก → ใบใหม่: เลข TX เดิมคงอยู่ ใบใหม่ได้เลขถัดไป · ผู้ซื้อคัดลอกตาม =====
  const v = await call("POST", `/api/invoices/${t1.id}/void`, { reason: "แก้ชื่อบริษัท" }, O);
  assert.equal(v.status, 200, JSON.stringify(v.body));
  const rep = v.body.replacement;
  assert.equal(rep.taxInvoiceNo, undefined);
  assert.deepEqual(rep.buyer, buyer);
  await call("PUT", `/api/invoices/${rep.id}`, { buyer: { ...buyer, name: "บริษัท ตัวอย่างใหม่ จำกัด" } }, O);
  const t4 = (await pay(rep.id, total)).body;
  assert.match(t4.taxInvoiceNo, /-0003$/);
  assert.equal(t4.buyer.name, "บริษัท ตัวอย่างใหม่ จำกัด");
  assert.equal(t4.vat.amount, 1050);
  ok("ยกเลิกแล้วออกใหม่: ใบเดิมคงเลข TX · ใบใหม่เลขถัดไป แก้ชื่อผู้ซื้อได้");

  // แก้หัตถการ/ข้อมูลคลินิกภายหลัง → ใบที่ออกแล้วไม่เปลี่ยน
  await call("PUT", `/api/settings/procedures/${brush.body.id}`, { ...brush.body, vat: false }, O);
  await call("PUT", "/api/settings/clinic", { ...base, name: "ชื่อใหม่", vatRegistered: true, taxId: "0105555000001", address: "ที่อยู่ใหม่" }, O);
  const again = (await call("GET", `/api/invoices/${t4.id}`, undefined, O)).body;
  assert.equal(again.vat.amount, 1050);
  assert.equal(again.seller.name, "คลินิกทดสอบ VAT");
  assert.equal(again.items.filter((i: { vat?: boolean }) => i.vat).length, 2);
  ok("แก้หัตถการ/ข้อมูลคลินิกทีหลัง ใบกำกับภาษีที่ออกแล้วไม่เปลี่ยน");

  // ===== รายงานภาษีขาย =====
  const rep1 = await call("GET", `/api/reports/sales-tax?month=${month}`, undefined, O);
  assert.equal(rep1.status, 200, JSON.stringify(rep1.body));
  assert.deepEqual(
    rep1.body.rows.map((r: { taxInvoiceNo: string; status: string }) => [r.taxInvoiceNo.slice(-4), r.status]),
    [
      ["0001", "void"],
      ["0002", "paid"],
      ["0003", "paid"],
    ],
  );
  assert.equal(rep1.body.totals.vat, 1400 + 1050); // 214 บาท → VAT 14 · + 10.50
  assert.equal(rep1.body.totals.count, 2);
  assert.equal(rep1.body.totals.voided, 1);
  assert.equal((await call("GET", "/api/reports/sales-tax?month=2026-13", undefined, O)).status, 400);
  ok("รายงานภาษีขาย: เรียงตามเลขที่ · ใบยกเลิกแสดงแต่ไม่นับยอด");

  // ===== คลินิกไม่จด VAT: ใบเสร็จในนามบริษัทได้ แต่ไม่มีใบกำกับภาษี =====
  const o2 = await h.signupOwner({ clinicName: "คลินิกไม่จด VAT", email: "novat@example.com" });
  const me2 = (await call("GET", "/api/me", undefined, o2.token)).body.user;
  const p2 = (await call("POST", "/api/patients", { fullName: "ผู้ป่วย เบิก", birthDate: "1990-01-01", sex: "M" }, o2.token)).body;
  const ch2 = (await call("GET", "/api/settings", undefined, o2.token)).body.chairs[0].id;
  const w = (await call("POST", "/api/queue/walk-in", { patientId: p2.id, dentistId: me2.id, procedure: "ขูดหินปูน" }, o2.token)).body;
  await call("POST", `/api/appointments/${w.id}/status`, { status: "in_room", chairId: ch2 }, o2.token);
  await call("POST", `/api/appointments/${w.id}/status`, { status: "awaiting_payment" }, o2.token);
  const d2 = (await call("GET", `/api/invoices?patientId=${p2.id}`, undefined, o2.token)).body[0];
  const items2 = [{ name: "สินค้า", teeth: [], qty: 1, unitPrice: 10700, discount: 0, vat: true }];
  const r5 = await call("POST", `/api/invoices/${d2.id}/pay`, { items: items2, payments: [{ method: "cash", amount: 10700 }], buyer: { name: "บริษัท เบิกได้ จำกัด" } }, o2.token);
  assert.equal(r5.status, 200, JSON.stringify(r5.body));
  assert.equal(r5.body.taxInvoiceNo, undefined);
  assert.equal(r5.body.buyer.name, "บริษัท เบิกได้ จำกัด");
  assert.ok(r5.body.items.every((i: { vat?: boolean }) => !i.vat));
  ok("คลินิกไม่จด VAT: ใบเสร็จในนามบริษัท ไม่มีเลข TX / ไม่คิด VAT");

  // ===== สิทธิ์ =====
  const den = await call("POST", "/api/settings/users", { name: "หมอ", role: "dentist", username: "doc1" }, O);
  const st = await call("POST", "/api/auth/login", { clinicCode: owner.clinicCode, username: "doc1", password: den.body.tempPassword });
  const D = (await call("POST", "/api/auth/change-password", { challenge: st.body.challenge, newPassword: "หมอฟัน-ใจดี-2569" })).body.token as string;
  assert.equal((await call("GET", `/api/reports/sales-tax?month=${month}`, undefined, D)).status, 403);
  ok("รายงานภาษีขาย: ทันตแพทย์เข้าไม่ได้");

  console.log("\nผ่านทุกข้อ");
} finally {
  await h.stop();
}
