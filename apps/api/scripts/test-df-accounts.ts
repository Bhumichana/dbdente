/**
 * ทดสอบ: บัญชีรับค่ามือหมอ + QR พร้อมเพย์ของรอบ DF + เก็บบัญชีปลายทางตอนบันทึกจ่าย
 *   npm run test:df-accounts
 */
import assert from "node:assert/strict";
import { crc16, promptPayKind, promptPayPayload } from "../src/promptpay.js";
import { ok, startHarness } from "./harness.js";

// ===== payload พร้อมเพย์ (ไม่ต้องใช้ฐานข้อมูล) =====
assert.equal(crc16("123456789"), "29B1"); // ค่าตรวจสอบมาตรฐานของ CRC-16/CCITT-FALSE
assert.equal(promptPayKind("0812345678"), "mobile");
assert.equal(promptPayKind("1234567890123"), "id");
assert.equal(promptPayKind("123456789012345"), "ewallet");
assert.equal(promptPayKind("02123456"), null);
/** แยก TLV ระดับบน */
const tlvs = (s: string) => {
  const out: Record<string, string> = {};
  for (let i = 0; i < s.length; ) {
    const id = s.slice(i, i + 2);
    const n = Number(s.slice(i + 2, i + 4));
    out[id] = s.slice(i + 4, i + 4 + n);
    i += 4 + n;
  }
  return out;
};
const p1 = promptPayPayload("0812345678", 123450);
const t1 = tlvs(p1);
assert.equal(t1["01"], "12");
assert.equal(t1["29"], "0016A000000677010111" + "0113" + "0066812345678");
assert.equal(t1["53"], "764");
assert.equal(t1["54"], "1234.50");
assert.equal(t1["58"], "TH");
assert.equal(t1["63"], crc16(p1.slice(0, -4)));
assert.equal(tlvs(promptPayPayload("1234567890123"))["01"], "11", "ไม่มียอด = QR ใช้ซ้ำได้");
assert.equal(tlvs(promptPayPayload("1234567890123"))["29"], "0016A000000677010111" + "0213" + "1234567890123");
ok("payload พร้อมเพย์: EMVCo TLV · เบอร์มือถือแปลงเป็น 0066… · ยอดทศนิยม 2 ตำแหน่ง · CRC16 ถูกต้อง");

const h = await startHarness("dfacct");
try {
  const { call } = h;
  const owner = await h.signupOwner({ clinicName: "คลินิกทดสอบบัญชีหมอ", email: "dfacct@example.com" });
  const O = owner.token;
  const nd = await call("POST", "/api/settings/users", { name: "ทพ. รับโอน", role: "dentist", username: "doc1" }, O);
  const step = await call("POST", "/api/auth/login", { clinicCode: owner.clinicCode, username: "doc1", password: nd.body.tempPassword });
  const D = (await call("POST", "/api/auth/change-password", { challenge: step.body.challenge, newPassword: "หมอฟัน-ใจดี-2569" })).body.token as string;
  const dentistId = nd.body.id as string;
  const nd2 = await call("POST", "/api/settings/users", { name: "ทพ. อีกคน", role: "dentist", username: "doc2" }, O);
  const step2 = await call("POST", "/api/auth/login", { clinicCode: owner.clinicCode, username: "doc2", password: nd2.body.tempPassword });
  const D2 = (await call("POST", "/api/auth/change-password", { challenge: step2.body.challenge, newPassword: "หมอฟัน-ใจดี-2570" })).body.token as string;

  // ===== บัญชี: ตรวจรูปแบบ · หมอแก้ของตัวเองได้ ของคนอื่นไม่ได้ =====
  const put = (who: string, body: Record<string, unknown>, token: string) => call("PUT", `/api/df/accounts/${who}`, body, token);
  assert.equal((await put(dentistId, { accountNo: "123", bank: "กสิกรไทย", accountName: "ทพ. รับโอน" }, D)).status, 400);
  assert.equal((await put(dentistId, { accountNo: "1234567890" }, D)).status, 400, "ต้องมีธนาคาร + ชื่อบัญชี");
  assert.equal((await put(dentistId, { promptpay: "021234567" }, D)).status, 400);
  const mine = await put(dentistId, { bank: "กสิกรไทย", accountNo: "123-4-56789-0", accountName: "ทพ. รับโอน ใจดี", promptpay: "081-234-5678" }, D);
  assert.equal(mine.status, 200, JSON.stringify(mine.body));
  assert.equal(mine.body.accountNo, "1234567890");
  assert.equal(mine.body.promptpay, "0812345678");
  assert.equal(mine.body.selfEdited, true);
  assert.equal((await put(dentistId, { promptpay: "0899999999" }, D2)).status, 404, "หมอแก้บัญชีคนอื่นไม่ได้");
  assert.equal((await call("GET", `/api/df/accounts/${dentistId}`, undefined, D2)).status, 404);
  assert.equal((await call("GET", "/api/df/accounts", undefined, D)).status, 403);
  const all = (await call("GET", "/api/df/accounts", undefined, O)).body as { dentistId: string; promptpay?: string; updatedByName?: string }[];
  assert.equal(all.find((a) => a.dentistId === dentistId)!.updatedByName, "ทพ. รับโอน");
  const audit = await h.sql("select target from audit_log where action = 'DF_ACCOUNT'");
  assert.ok(audit.rows.every((r) => !String(r.target).includes("1234567890")), "audit ไม่เก็บเลขบัญชีเต็ม");
  ok("บัญชีรับเงิน: ตรวจเลขบัญชี/พร้อมเพย์ · หมอแก้ของตัวเองได้ คนอื่นไม่ได้ · เจ้าของเห็นว่าใครแก้ · audit เก็บแค่ 4 หลักท้าย");

  // ===== สร้างรอบ DF ที่ปิดแล้ว (ย้ายข้อมูลไปเดือนก่อน) =====
  const procs = (await call("GET", "/api/procedures", undefined, O)).body as { id: string; code: string; name: string; price: number }[];
  const crown = procs.find((p) => p.code === "CROWN")!;
  const chairId = (await call("GET", "/api/settings", undefined, O)).body.chairs[0].id;
  const pt = (await call("POST", "/api/patients", { fullName: "คนไข้ ครอบฟัน", birthDate: "1990-01-01", sex: "F" }, O)).body;
  const a = await call("POST", "/api/queue/walk-in", { patientId: pt.id, dentistId, procedure: crown.name }, O);
  await call("POST", `/api/appointments/${a.body.id}/status`, { status: "in_room", chairId }, O);
  await call("POST", `/api/appointments/${a.body.id}/status`, { status: "awaiting_payment" }, O);
  const inv = (await call("GET", `/api/invoices?patientId=${pt.id}`, undefined, O)).body[0];
  const items = [{ procedureId: crown.id, name: crown.name, qty: 1, unitPrice: crown.price, dentistId }];
  assert.equal((await call("POST", `/api/invoices/${inv.id}/pay`, { items, payments: [{ method: "transfer", amount: crown.price }] }, O)).status, 200);
  assert.equal((await call("POST", "/api/billing/close", { float: 0, cashCounted: 0 }, O)).status, 201);
  await h.restart(async () => {
    await h.sql("update invoices set paid_at = paid_at - interval '1 month', created_at = created_at - interval '1 month', updated_at = updated_at - interval '1 month'");
    await h.sql("update day_closes set closed_at = closed_at - interval '1 month'");
    await h.sql(`update appointments set start = to_char((start || ':00')::timestamp - interval '1 month', 'YYYY-MM-DD"T"HH24:MI')`);
  });
  const month = (await h.sql("select to_char(paid_at at time zone 'Asia/Bangkok', 'YYYY-MM') as m from invoices limit 1")).rows[0].m as string;
  assert.equal((await call("POST", "/api/df/close", { month }, O)).status, 200);
  const payout = ((await call("GET", "/api/df/payouts", undefined, O)).body as { id: string; dentistId: string; total: number }[]).find((p) => p.dentistId === dentistId)!;
  assert.ok(payout.total > 0);

  // ===== QR พร้อมเพย์ของรอบ =====
  const qr = await call("GET", `/api/df/payouts/${payout.id}/promptpay`, undefined, O);
  assert.equal(qr.status, 200, JSON.stringify(qr.body));
  assert.equal(tlvs(qr.body.payload)["54"], (payout.total / 100).toFixed(2));
  assert.match(qr.body.svg, /^<svg/);
  assert.equal((await call("GET", `/api/df/payouts/${payout.id}/promptpay`, undefined, D)).status, 403, "หมอขอ QR จ่ายตัวเองไม่ได้");
  const slip = await call("GET", `/api/df/payouts/${payout.id}`, undefined, D);
  assert.equal(slip.body.account.accountNo, "1234567890");
  ok("QR พร้อมเพย์ใส่ยอดรอบ DF (เฉพาะเจ้าของ) · ใบสรุปแสดงบัญชีปัจจุบัน");

  // ===== บันทึกจ่าย → เก็บบัญชีปลายทาง · หมอเปลี่ยนบัญชีทีหลังไม่กระทบ =====
  const today = new Date().toLocaleDateString("sv-SE", { timeZone: "Asia/Bangkok" });
  const paid = await call("POST", `/api/df/payouts/${payout.id}/pay`, { paidAt: today, method: "transfer", ref: "KB123" }, O);
  assert.equal(paid.status, 200, JSON.stringify(paid.body));
  assert.deepEqual(paid.body.paidTo, { bank: "กสิกรไทย", accountNo: "1234567890", accountName: "ทพ. รับโอน ใจดี", promptpay: "0812345678" });
  assert.equal((await call("GET", `/api/df/payouts/${payout.id}/promptpay`, undefined, O)).status, 409, "จ่ายแล้วไม่ออก QR");
  await put(dentistId, { promptpay: "0899999999" }, D);
  assert.equal((await call("GET", `/api/df/payouts/${payout.id}`, undefined, O)).body.paidTo.promptpay, "0812345678");
  const un = await call("POST", `/api/df/payouts/${payout.id}/unpay`, {}, O);
  assert.equal(un.body.paidTo, undefined);
  const cash = await call("POST", `/api/df/payouts/${payout.id}/pay`, { paidAt: today, method: "cash" }, O);
  assert.equal(cash.body.paidTo, undefined, "จ่ายเงินสดไม่เก็บบัญชี");
  ok("บันทึกจ่ายโอน → เก็บบัญชีปลายทาง ณ วันจ่าย · ยกเลิกบันทึกจ่ายล้างออก · เงินสดไม่เก็บ");

  // ล้างบัญชี → ขอ QR ไม่ได้
  await call("POST", `/api/df/payouts/${payout.id}/unpay`, {}, O);
  const cleared = await put(dentistId, {}, O);
  assert.equal(cleared.body.promptpay, undefined);
  assert.equal((await call("GET", `/api/df/payouts/${payout.id}/promptpay`, undefined, O)).status, 409);
  const rows = await h.sql("select count(*)::int as n from payee_accounts");
  assert.equal(rows.rows[0].n, 0);
  ok("ล้างบัญชี → ลบจากฐานข้อมูล · ขอ QR ไม่ได้");

  console.log("\nผ่านทุกข้อ");
} finally {
  await h.stop();
}
