/**
 * ทดสอบ: แผนการรักษา + ใบเสนอราคา (ฐานข้อมูลชั่วคราว ไม่แตะข้อมูลเดโม)
 *   npm run test:treatment
 */
import assert from "node:assert/strict";
import { ok, startHarness } from "./harness.js";

const PNG = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==";

const h = await startHarness("treatment");
try {
  const { call } = h;
  const owner = await h.signupOwner({ clinicName: "คลินิกทดสอบแผน", email: "plan@example.com" });
  const O = owner.token;
  const me = (await call("GET", "/api/me", undefined, O)).body.user;

  // เจ้าหน้าที่เคาน์เตอร์
  const rec = await call("POST", "/api/settings/users", { name: "เคาน์เตอร์", role: "receptionist", username: "front1" }, O);
  assert.equal(rec.status, 201, JSON.stringify(rec.body));
  const step = await call("POST", "/api/auth/login", { clinicCode: owner.clinicCode, username: "front1", password: rec.body.tempPassword });
  const R = (await call("POST", "/api/auth/change-password", { challenge: step.body.challenge, newPassword: "เคาน์เตอร์-ใจดี-2569" })).body.token as string;
  assert.ok(R);

  const procs = (await call("GET", "/api/procedures", undefined, O)).body as { id: string; code: string; price: number; name: string }[];
  const by = (code: string) => procs.find((p) => p.code === code)!;
  const patient = (await call("POST", "/api/patients", { fullName: "ผู้ป่วย วางแผน", birthDate: "1980-03-03", sex: "F" }, O)).body;
  const P = patient.id as string;

  // ผังฟัน: 46 วางแผน RCT ทั้งซี่ · 36 วางแผนอุดด้าน O (ไม่ได้พิมพ์หัตถการ) · 11 ฟันเดิม (ไม่เสนอ)
  await call("PUT", `/api/patients/${P}/chart/46`, { surfaces: {}, whole: "planned", procedure: "RCT" }, O);
  await call("PUT", `/api/patients/${P}/chart/36`, { surfaces: { O: "planned", M: "existing" } }, O);
  await call("PUT", `/api/patients/${P}/chart/11`, { surfaces: { M: "existing" } }, O);

  const sug = (await call("GET", `/api/patients/${P}/treatment-plans/suggestions`, undefined, O)).body;
  assert.equal(sug.length, 2);
  assert.deepEqual(sug.map((s: { teeth: number[] }) => s.teeth[0]), [36, 46]);
  assert.equal(sug[0].procedureId, by("COMP1").id);
  assert.equal(sug[1].procedureId, by("RCTM").id);
  assert.equal(sug[1].unitPrice, by("RCTM").price);
  assert.equal((await call("GET", `/api/patients/${P}/treatment-plans/suggestions`, undefined, R)).status, 403);
  ok("รายการตั้งต้นจากผังฟัน: เฉพาะซี่ที่วางแผน · จับคู่ราคาจากรายการหัตถการ");

  // ===== สร้าง + แก้แผนร่าง =====
  assert.equal((await call("POST", `/api/patients/${P}/treatment-plans`, { fromChart: true, dentistId: me.id }, R)).status, 403);
  const created = await call("POST", `/api/patients/${P}/treatment-plans`, { fromChart: true, dentistId: me.id, title: "แผนรักษาฟันกราม" }, O);
  assert.equal(created.status, 201, JSON.stringify(created.body));
  let plan = created.body;
  assert.match(plan.quoteNo, /^QT\d{4}-0001$/);
  assert.equal(plan.status, "draft");
  assert.equal(plan.total, by("COMP1").price + by("RCTM").price);
  ok(`สร้างแผนจากผังฟัน → ${plan.quoteNo} (ร่าง)`);

  const items = [
    ...plan.items.map((i: { visit: number }) => ({ ...i })),
    { procedureId: by("CROWN").id, name: by("CROWN").name, teeth: [46], visit: 3, qty: 1, unitPrice: by("CROWN").price, discount: 100000 },
    { procedureId: by("SCALE").id, name: by("SCALE").name, teeth: [], visit: 1, qty: 1, unitPrice: by("SCALE").price, discount: 0 },
  ];
  items[1].visit = 2; // RCT ครั้งที่ 2
  const badItem = await call("PUT", `/api/treatment-plans/${plan.id}`, { items: [{ ...items[2], discount: by("CROWN").price + 1 }] }, O);
  assert.equal(badItem.status, 400);
  assert.equal((await call("PUT", `/api/treatment-plans/${plan.id}`, { items: [{ ...items[2], teeth: [19] }] }, O)).status, 400);
  assert.equal((await call("PUT", `/api/treatment-plans/${plan.id}`, { validUntil: "2000-01-01" }, O)).status, 400);
  const upd = await call("PUT", `/api/treatment-plans/${plan.id}`, { items, note: "ครอบฟันหลังรักษารากเสร็จ 2 สัปดาห์" }, O);
  assert.equal(upd.status, 200, JSON.stringify(upd.body));
  plan = upd.body;
  assert.deepEqual(plan.items.map((i: { visit: number }) => i.visit), [1, 1, 2, 3]); // เรียงตามครั้งที่
  const total = by("COMP1").price + by("RCTM").price + by("CROWN").price - 100000 + by("SCALE").price;
  assert.equal(plan.total, total);
  ok("แก้แผนร่าง: ส่วนลดเกินราคา / เลขซี่ผิด / วันยืนราคาย้อนหลัง → ถูกปฏิเสธ · รายการเรียงตามครั้งที่");

  // ===== ยังไม่เซ็น → บันทึกทำเสร็จไม่ได้ =====
  assert.equal((await call("POST", `/api/treatment-plans/${plan.id}/done`, { itemIds: [plan.items[0].id] }, O)).status, 409);

  // ===== เซ็นรับบนแท็บเล็ต =====
  assert.equal((await call("POST", `/api/treatment-plans/${plan.id}/push`, {}, R)).status, 200);
  assert.equal((await call("POST", `/api/treatment-plans/${plan.id}/accept`, { agree: true, signature: "nope" }, R)).status, 400);
  assert.equal((await call("POST", `/api/treatment-plans/${plan.id}/accept`, { signature: PNG }, R)).status, 400);
  const acc = await call("POST", `/api/treatment-plans/${plan.id}/accept`, { agree: true, signature: PNG, via: "kiosk" }, R);
  assert.equal(acc.status, 200, JSON.stringify(acc.body));
  plan = acc.body;
  assert.equal(plan.status, "accepted");
  assert.equal(plan.signerName, "ผู้ป่วย วางแผน");
  assert.equal(plan.verified, true);
  assert.equal((await call("PUT", `/api/treatment-plans/${plan.id}`, { note: "x" }, O)).status, 409);
  assert.equal((await call("POST", `/api/treatment-plans/${plan.id}/accept`, { agree: true, signature: PNG }, R)).status, 409);
  const full = (await call("GET", `/api/treatment-plans/${plan.id}`, undefined, R)).body;
  assert.equal(full.signature, PNG);
  ok("เซ็นรับบนแท็บเล็ต → ล็อกแผน (แก้/เซ็นซ้ำไม่ได้) · hash ตรง");

  // ===== ทำเสร็จ: ผังฟัน + บิล =====
  const walk = await call("POST", "/api/queue/walk-in", { patientId: P, dentistId: me.id, procedure: "อุดฟัน 36" }, O);
  assert.equal(walk.status, 201, JSON.stringify(walk.body));
  const [fill, scale, rct, crown] = plan.items;
  assert.equal((await call("POST", `/api/treatment-plans/${plan.id}/done`, { itemIds: [fill.id] }, R)).status, 403);
  const d1 = await call("POST", `/api/treatment-plans/${plan.id}/done`, { itemIds: [fill.id, scale.id] }, O);
  assert.equal(d1.status, 200, JSON.stringify(d1.body));
  assert.deepEqual(d1.body.chartTeeth, [36]);
  const chart = (await call("GET", `/api/patients/${P}/chart`, undefined, O)).body as { tooth: number; surfaces: Record<string, string>; whole?: string }[];
  assert.deepEqual(chart.find((r) => r.tooth === 36)!.surfaces, { O: "completed", M: "existing" });
  assert.equal(chart.find((r) => r.tooth === 46)!.whole, "planned");
  const inv = (await call("GET", `/api/invoices/${d1.body.invoiceId}`, undefined, R)).body;
  assert.equal(inv.appointmentId, walk.body.id, "ผูกกับ visit วันนี้");
  assert.equal(inv.items.length, 2);
  assert.ok(inv.items.every((l: { planItemId?: string }) => l.planItemId));
  assert.equal(inv.total, by("COMP1").price + by("SCALE").price);
  assert.equal((await call("POST", `/api/treatment-plans/${plan.id}/done`, { itemIds: [fill.id] }, O)).status, 409);
  ok("ทำเสร็จ: ผังฟันซี่ 36 วางแผน → ทำเสร็จ · รายการเข้าบิลร่างของ visit วันนี้ · บันทึกซ้ำไม่ได้");

  // หมอกด "เสร็จการรักษา" → ใช้บิลร่างเดิม ไม่ดึงรายการจากผังฟันซ้ำ
  const chairId = (await call("GET", "/api/settings", undefined, O)).body.chairs[0].id;
  assert.equal((await call("POST", `/api/appointments/${walk.body.id}/status`, { status: "in_room", chairId }, O)).status, 200);
  assert.equal((await call("POST", `/api/appointments/${walk.body.id}/status`, { status: "awaiting_payment" }, O)).status, 200);
  const drafts = (await call("GET", `/api/invoices?patientId=${P}`, undefined, R)).body.filter((i: { status: string }) => i.status === "draft");
  assert.equal(drafts.length, 1);
  assert.equal(drafts[0].total, by("COMP1").price + by("SCALE").price);
  ok("จบ visit → ไม่มีบิลซ้ำ / คิดเงินซ้ำ");

  // แก้บิลที่เคาน์เตอร์ (ส่ง planItemId ปลอมมา) → planItemId เดิมคงอยู่ ปลอมไม่ได้
  const edited = await call(
    "PUT",
    `/api/invoices/${inv.id}`,
    { items: [...inv.items, { name: "ยา", qty: 1, unitPrice: 5000, discount: 0, teeth: [], planItemId: rct.id }] },
    R,
  );
  assert.equal(edited.status, 200, JSON.stringify(edited.body));
  assert.equal(edited.body.items.filter((l: { planItemId?: string }) => l.planItemId).length, 2);
  ok("แก้บิล: planItemId คงไว้เฉพาะบรรทัดเดิม");

  // ย้อน "ทำเสร็จ" ก่อนชำระได้ → บรรทัดออกจากบิล
  const undo = await call("POST", `/api/treatment-plans/${plan.id}/undo`, { itemId: scale.id }, O);
  assert.equal(undo.status, 200, JSON.stringify(undo.body));
  const afterUndo = (await call("GET", `/api/invoices/${inv.id}`, undefined, R)).body;
  assert.equal(afterUndo.items.length, 2); // อุดฟัน + ยา
  // ชำระ → ย้อนไม่ได้
  const pay = await call("POST", `/api/invoices/${inv.id}/pay`, { payments: [{ method: "cash", amount: afterUndo.total }] }, R);
  assert.equal(pay.status, 200, JSON.stringify(pay.body));
  const u2 = await call("POST", `/api/treatment-plans/${plan.id}/undo`, { itemId: fill.id }, O);
  assert.equal(u2.status, 409);
  plan = (await call("GET", `/api/treatment-plans/${plan.id}`, undefined, O)).body;
  assert.equal(plan.items.find((i: { id: string }) => i.id === fill.id).billing.status, "paid");
  assert.equal(plan.paidTotal, by("COMP1").price);
  ok("ย้อนทำเสร็จได้ก่อนชำระ · ชำระแล้วย้อนไม่ได้ · แผนแสดงยอดที่ชำระ");

  // ===== ฉบับแก้ไข =====
  const rev = await call("POST", `/api/treatment-plans/${plan.id}/revise`, {}, O);
  assert.equal(rev.status, 201, JSON.stringify(rev.body));
  const v2 = rev.body;
  assert.match(v2.quoteNo, /-0002$/);
  assert.equal(v2.replacesQuoteNo, plan.quoteNo);
  assert.equal(v2.items.length, 3); // ขูดหินปูน (ย้อนแล้ว) + RCT + ครอบ — ไม่รวมอุดที่ทำแล้ว
  assert.equal((await call("POST", `/api/treatment-plans/${plan.id}/revise`, {}, O)).body.id, v2.id, "ฉบับแก้ไขค้างอยู่ → คืนฉบับเดิม");
  const v2items = v2.items.filter((i: { id: string; name: string }) => i.name !== by("CROWN").name);
  await call("PUT", `/api/treatment-plans/${v2.id}`, { items: v2items }, O);
  assert.equal((await call("POST", `/api/treatment-plans/${v2.id}/accept`, { agree: true, via: "paper" }, O)).status, 200);
  const old = (await call("GET", `/api/treatment-plans/${plan.id}`, undefined, O)).body;
  assert.equal(old.status, "cancelled");
  assert.match(old.cancelReason, /แทนที่ด้วยฉบับแก้ไข/);
  assert.equal(old.replacedBy, v2.quoteNo);
  ok("ฉบับแก้ไข: คัดลอกรายการที่ยังไม่ทำ · ยืนยันเซ็นกระดาษ → ฉบับเดิมถูกยกเลิก");

  // ===== ทำครบ → completed · ผังฟัน 46 เปลี่ยนเมื่อไม่มีรายการค้างของซี่นั้น =====
  const cur = (await call("GET", `/api/treatment-plans/${v2.id}`, undefined, O)).body;
  const rct2 = cur.items.find((i: { teeth: number[] }) => i.teeth.includes(46));
  const d2 = await call("POST", `/api/treatment-plans/${v2.id}/done`, { itemIds: cur.items.map((i: { id: string }) => i.id), bill: false }, O);
  assert.equal(d2.status, 200, JSON.stringify(d2.body));
  assert.equal(d2.body.invoiceId, undefined);
  assert.equal(d2.body.plan.status, "completed");
  assert.ok(rct2);
  const chart2 = (await call("GET", `/api/patients/${P}/chart`, undefined, O)).body as { tooth: number; whole?: string }[];
  assert.equal(chart2.find((r) => r.tooth === 46)!.whole, "completed");
  ok("ทำครบทุกรายการ → แผนเสร็จสิ้น · bill:false ไม่ออกบิล");

  // ===== จับคู่ราคาอุดหลายด้าน (คำจับคู่ยาวที่สุดชนะ) =====
  const q = (await call("POST", "/api/patients", { fullName: "ผู้ป่วย ผ่อนชำระ", birthDate: "1990-02-02", sex: "M" }, O)).body;
  await call("PUT", `/api/patients/${q.id}/chart/26`, { surfaces: { M: "planned", O: "planned" } }, O);
  await call("PUT", `/api/patients/${q.id}/chart/16`, { surfaces: { O: "planned" } }, O);
  await call("PUT", `/api/patients/${q.id}/chart/47`, { surfaces: {}, whole: "planned", procedure: "Composite MOD" }, O);
  const qs = (await call("GET", `/api/patients/${q.id}/treatment-plans/suggestions`, undefined, O)).body as { teeth: number[]; procedureId: string }[];
  const pid = (t: number) => qs.find((x) => x.teeth[0] === t)!.procedureId;
  assert.equal(pid(26), by("COMP2").id);
  assert.equal(pid(16), by("COMP1").id);
  assert.equal(pid(47), by("COMP2").id);
  ok("จับคู่ราคา: อุด 2 ด้าน / Composite MOD → COMP2 · อุด 1 ด้าน → COMP1");

  // ===== แผนผ่อนจากแผนการรักษา =====
  const qp = (await call("POST", `/api/patients/${q.id}/treatment-plans`, { fromChart: true }, O)).body;
  const lin = { patientId: q.id, dentistId: me.id, title: "ผ่อนค่ารักษา", total: qp.total, downPayment: 0, count: 3, firstDue: "2027-01-15", treatmentPlanId: qp.id };
  assert.equal((await call("POST", "/api/plans", lin, R)).status, 409, "แผนยังไม่ตกลง → ผ่อนไม่ได้");
  assert.equal((await call("POST", `/api/treatment-plans/${qp.id}/accept`, { agree: true, via: "paper" }, R)).status, 200);
  assert.equal((await call("POST", "/api/plans", { ...lin, patientId: P }, R)).status, 400, "คนละผู้ป่วย");
  const inst = await call("POST", "/api/plans", lin, R);
  assert.equal(inst.status, 201, JSON.stringify(inst.body));
  assert.equal(inst.body.plan.treatmentQuoteNo, qp.quoteNo);
  assert.equal((await call("POST", "/api/plans", lin, R)).status, 409, "ผูกซ้ำไม่ได้");
  const qv = (await call("GET", `/api/treatment-plans/${qp.id}`, undefined, R)).body;
  assert.equal(qv.installment.id, inst.body.plan.id);
  const qd = await call("POST", `/api/treatment-plans/${qp.id}/done`, { itemIds: [qv.items[0].id] }, O);
  assert.equal(qd.status, 200, JSON.stringify(qd.body));
  assert.equal(qd.body.invoiceId, undefined, "มีแผนผ่อน → ไม่ออกบิลรายการ");
  const qd2 = await call("POST", `/api/treatment-plans/${qp.id}/done`, { itemIds: [qv.items[1].id], bill: true }, O);
  assert.ok(qd2.body.invoiceId, "สั่ง bill: true → ออกบิลได้");
  // ฉบับแก้ไขที่ตกลงแล้ว → แผนผ่อนย้ายมาผูกฉบับใหม่
  const qr = (await call("POST", `/api/treatment-plans/${qp.id}/revise`, {}, O)).body;
  assert.equal((await call("POST", `/api/treatment-plans/${qr.id}/accept`, { agree: true, via: "paper" }, O)).status, 200);
  assert.equal((await call("GET", `/api/treatment-plans/${qr.id}`, undefined, O)).body.installment?.id, inst.body.plan.id);
  assert.equal((await call("GET", `/api/treatment-plans/${qp.id}`, undefined, O)).body.installment, undefined);
  ok("แผนผ่อนผูกแผนการรักษา: ต้องตกลงก่อน · ผูกได้แผนเดียว · ทำเสร็จไม่ออกบิลซ้ำ · ฉบับแก้ไขรับแผนผ่อนต่อ");

  // ===== ยกเลิก / หมดอายุ / สิทธิ์ =====
  const p3 = (await call("POST", `/api/patients/${P}/treatment-plans`, { items: [{ name: "ฟอกสีฟัน", unitPrice: 500000 }] }, O)).body;
  assert.equal((await call("POST", `/api/treatment-plans/${p3.id}/cancel`, {}, R)).status, 403);
  assert.equal((await call("POST", `/api/treatment-plans/${p3.id}/cancel`, {}, O)).status, 200);
  const p4 = (await call("POST", `/api/patients/${P}/treatment-plans`, { items: [{ name: "ฟอกสีฟัน", unitPrice: 500000 }] }, O)).body;
  await h.restart(async () => {
    await h.sql("update treatment_plans set valid_until = current_date - 1 where id = $1", [p4.id]);
  });
  const expired = (await call("GET", `/api/treatment-plans/${p4.id}`, undefined, O)).body;
  assert.equal(expired.expired, true);
  assert.equal((await call("POST", `/api/treatment-plans/${p4.id}/accept`, { agree: true, via: "paper" }, O)).status, 409);
  assert.equal((await call("POST", `/api/treatment-plans/${p4.id}/push`, {}, O)).status, 409);
  ok("ยกเลิกแผนร่าง (เคาน์เตอร์ยกเลิกไม่ได้) · ใบเสนอราคาหมดอายุ → เซ็นรับ/ส่งแท็บเล็ตไม่ได้");

  // ===== แยกคลินิก =====
  const other = await h.signupOwner({ clinicName: "คลินิกอื่น", email: "other@example.com" });
  assert.equal((await call("GET", `/api/treatment-plans/${v2.id}`, undefined, other.token)).status, 404);
  const rows = await h.sql("select count(*)::int as n from treatment_plans");
  assert.equal(rows.rows[0].n, 6);
  ok("คลินิกอื่นมองไม่เห็นแผน · บันทึกลง PostgreSQL ครบ");

  console.log("\nผ่านทุกข้อ");
} finally {
  await h.stop();
}
