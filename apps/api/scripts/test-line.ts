/**
 * ทดสอบ: LINE OA — ตั้งค่า · ผูกบัญชีผ่าน webhook (ลายเซ็น) · ยืนยัน/เลื่อน/ยกเลิกนัด · เตือนนัด (ไม่ซ้ำ) · ใบเสร็จผ่านลิงก์ · ยกเลิกการผูก
 * ใช้เซิร์ฟเวอร์ LINE จำลอง (LINE_API_BASE) — ไม่ต่อ LINE จริง
 *   npm run test:line
 */
import assert from "node:assert/strict";
import crypto from "node:crypto";
import http from "node:http";
import type { AddressInfo } from "node:net";
import { ok, startHarness } from "./harness.js";

// ---------- LINE จำลอง ----------
type Sent = { path: string; auth: string; body: { to?: string; replyToken?: string; messages: { text: string }[] } };
const sent: Sent[] = [];
let failPush = false;
const mock = http.createServer((req, res) => {
  let raw = "";
  req.on("data", (c) => (raw += c));
  req.on("end", () => {
    const auth = req.headers.authorization ?? "";
    if (auth !== "Bearer good-token") {
      res.writeHead(401, { "Content-Type": "application/json" }).end(JSON.stringify({ message: "Authentication failed" }));
      return;
    }
    if (req.method === "GET" && req.url === "/v2/bot/info") {
      res.writeHead(200, { "Content-Type": "application/json" }).end(JSON.stringify({ userId: "Ubot", basicId: "@dbdtest", displayName: "คลินิกทดสอบ LINE" }));
      return;
    }
    if (req.url === "/v2/bot/message/push" && failPush) {
      res.writeHead(429, { "Content-Type": "application/json" }).end(JSON.stringify({ message: "You have reached your monthly limit." }));
      return;
    }
    sent.push({ path: req.url!, auth, body: JSON.parse(raw || "{}") });
    res.writeHead(200, { "Content-Type": "application/json" }).end("{}");
  });
});
await new Promise<void>((r) => mock.listen(0, r));
const mockBase = `http://localhost:${(mock.address() as AddressInfo).port}`;

const SECRET = "0123456789abcdef0123456789abcdef";
const h = await startHarness("line", { LINE_API_BASE: mockBase });
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
/** รอข้อความที่ส่งเบื้องหลัง */
async function until(pred: () => boolean, what: string) {
  for (let i = 0; i < 50 && !pred(); i++) await wait(100);
  assert.ok(pred(), `ไม่ได้รับ: ${what}`);
}
const pushes = () => sent.filter((s) => s.path === "/v2/bot/message/push");
const replies = () => sent.filter((s) => s.path === "/v2/bot/message/reply");
const lastText = (list: Sent[]) => list.at(-1)!.body.messages[0].text;

try {
  const { call } = h;
  const owner = await h.signupOwner({ clinicName: "คลินิกทดสอบ LINE", email: "line@example.com" });
  const O = owner.token;
  const me = (await call("GET", "/api/me", undefined, O)).body.user;
  const clinicId = me.clinicId as string;

  // ---------- ตั้งค่า ----------
  assert.equal((await call("GET", "/api/settings/line", undefined, O)).body.connected, false);
  assert.equal((await call("PUT", "/api/settings/line", { channelSecret: "xyz", accessToken: "good-token" }, O)).status, 400);
  const badTok = await call("PUT", "/api/settings/line", { channelSecret: SECRET, accessToken: "bad-token" }, O);
  assert.equal(badTok.status, 400);
  assert.match(badTok.body.error, /Authentication failed/);
  assert.equal((await call("PUT", "/api/settings/line", { channelSecret: SECRET, accessToken: "good-token", reminderTime: "21:00" }, O)).status, 400);
  const conn = await call("PUT", "/api/settings/line", { channelSecret: SECRET, accessToken: "good-token" }, O);
  assert.equal(conn.status, 200);
  assert.equal(conn.body.connected, true);
  assert.equal(conn.body.basicId, "@dbdtest");
  assert.match(conn.body.webhookUrl, new RegExp(`/api/line/webhook/${clinicId}$`));
  const leak = JSON.stringify([conn.body, (await call("GET", "/api/settings", undefined, O)).body]);
  assert.ok(!leak.includes(SECRET) && !leak.includes("good-token"), "secret/token ต้องไม่ออกไปกับ API");
  const tokenRow = (await h.sql("select access_token from line_channels")).rows[0].access_token as string;
  assert.ok(!tokenRow.includes("good-token"), "token ต้องถูกเข้ารหัสในฐานข้อมูล");
  ok("ตั้งค่า LINE OA: ตรวจ secret/token กับ LINE · เวลาเตือนต้องก่อน 20:00 · ไม่ส่ง secret/token ออก API · token เข้ารหัสใน DB");

  // ---------- ผูกบัญชี ----------
  const pt = (await call("POST", "/api/patients", { fullName: "นางสาว มาลี ไลน์ดี", birthDate: "1990-01-01", sex: "F", phone: "0812345678" }, O)).body;
  const link = await call("POST", `/api/patients/${pt.id}/line/link`, {}, O);
  assert.equal(link.status, 200);
  assert.match(link.body.code, /^\d{6}$/);
  assert.ok(link.body.url.startsWith("https://line.me/R/oaMessage/%40dbdtest/?"));
  assert.match(link.body.qrSvg, /^<svg/);

  const hook = async (events: unknown[], opts: { secret?: string; clinic?: string } = {}) => {
    const body = JSON.stringify({ destination: "Ubot", events });
    const sig = crypto.createHmac("sha256", opts.secret ?? SECRET).update(body).digest("base64");
    const r = await fetch(`${h.base}/api/line/webhook/${opts.clinic ?? clinicId}`, { method: "POST", headers: { "Content-Type": "application/json", "x-line-signature": sig }, body });
    return r.status;
  };
  const textEv = (userId: string, t: string, replyToken = crypto.randomUUID()) => ({ type: "message", replyToken, source: { type: "user", userId }, message: { type: "text", text: t } });

  assert.equal(await hook([]), 200, "LINE กดตรวจ webhook (events ว่าง) ต้องได้ 200");
  assert.equal(await hook([textEv("U1", `ผูกบัญชี ${link.body.code}`)], { secret: "f".repeat(32) }), 401, "ลายเซ็นผิด → 401");
  assert.equal(await hook([], { clinic: "no-such-clinic" }), 404);
  assert.equal((await call("GET", `/api/patients/${pt.id}`, undefined, O)).body.lineUserId, undefined);

  assert.equal(await hook([textEv("U1", `ผูกบัญชี ${link.body.code}`)]), 200);
  await until(() => replies().length === 1, "ตอบกลับผูกบัญชี");
  assert.match(lastText(replies()), /ผูกบัญชีสำเร็จ/);
  assert.match(lastText(replies()), /คุณมาลี/);
  assert.equal((await call("GET", `/api/patients/${pt.id}`, undefined, O)).body.lineUserId, "U1");
  assert.equal((await call("GET", "/api/settings/line", undefined, O)).body.linkedPatients, 1);

  await hook([textEv("U9", `ผูกบัญชี ${link.body.code}`)]);
  await until(() => replies().length === 2, "ตอบกลับรหัสใช้แล้ว");
  assert.match(lastText(replies()), /ไม่ถูกต้องหรือหมดอายุ/);
  const before = sent.length;
  await hook([textEv("U1", "สวัสดีค่ะ สอบถามหน่อย")]);
  await wait(300);
  assert.equal(sent.length, before, "ข้อความทั่วไป → ไม่ตอบอัตโนมัติ (ให้เจ้าหน้าที่ตอบเอง)");
  ok("ผูกบัญชีด้วย QR + รหัส 6 หลักผ่าน webhook · ตรวจลายเซ็น · รหัสใช้ได้ครั้งเดียว · ข้อความทั่วไปไม่ตอบ");

  // ---------- นัดหมาย ----------
  const today = new Date().toLocaleDateString("sv-SE", { timeZone: "Asia/Bangkok" });
  const addDays = (d: string, n: number) => {
    const x = new Date(`${d}T00:00:00Z`);
    x.setUTCDate(x.getUTCDate() + n);
    return x.toISOString().slice(0, 10);
  };
  const appt = (pid: string, day: string, time = "10:00") =>
    call("POST", "/api/appointments", { patientId: pid, dentistId: me.id, start: `${day}T${time}`, durationMin: 30, procedure: "ขูดหินปูน", allowOffShift: true }, O);

  const far = await appt(pt.id, addDays(today, 5));
  assert.equal(far.status, 201);
  await until(() => pushes().length === 1, "ยืนยันนัด");
  assert.equal(pushes()[0].body.to, "U1");
  assert.match(lastText(pushes()), /ยืนยันนัดหมาย/);
  assert.match(lastText(pushes()), /10:00 น\./);
  assert.match(lastText(pushes()), /ขูดหินปูน/);

  // แก้หมายเหตุ (เวลาเดิม) → ไม่ส่ง · ย้ายเวลา → ส่ง
  await call("PUT", `/api/appointments/${far.body.id}`, { note: "แพ้ยาชา" }, O);
  await wait(300);
  assert.equal(pushes().length, 1);
  await call("PUT", `/api/appointments/${far.body.id}`, { start: `${addDays(today, 6)}T14:30`, allowOffShift: true }, O);
  await until(() => pushes().length === 2, "เลื่อนนัด");
  assert.match(lastText(pushes()), /เปลี่ยนแปลงนัดหมาย/);
  assert.match(lastText(pushes()), /14:30 น\./);

  await call("POST", `/api/appointments/${far.body.id}/status`, { status: "cancelled" }, O);
  await until(() => pushes().length === 3, "ยกเลิกนัด");
  assert.match(lastText(pushes()), /ยกเลิกนัดหมาย/);
  ok("ยืนยันนัด · เลื่อนเวลาแจ้ง (แก้หมายเหตุไม่แจ้ง) · ยกเลิกนัดแจ้ง");

  // ---------- เตือนนัด ----------
  // นัดพรุ่งนี้ของผู้ป่วยที่ผูกแล้ว → ข้อความยืนยันนับเป็นการเตือน (ไม่ส่งซ้ำ)
  const tmr = await appt(pt.id, addDays(today, 1), "09:00");
  await until(() => pushes().length === 4, "ยืนยันนัดพรุ่งนี้");
  let r = await call("POST", "/api/settings/line/remind-now", {}, O);
  assert.deepEqual(r.body, { sent: 0, failed: 0 });

  // นัดพรุ่งนี้ที่สร้างก่อนผูก → เตือนครั้งเดียว
  const pt2 = (await call("POST", "/api/patients", { fullName: "นาย สมชาย เตือนดี", birthDate: "1985-05-05", sex: "M" }, O)).body;
  await appt(pt2.id, addDays(today, 1), "11:00");
  const code2 = (await call("POST", `/api/patients/${pt2.id}/line/link`, {}, O)).body.code;
  await hook([textEv("U2", code2)]); // พิมพ์แค่ตัวเลขก็ผูกได้
  await until(() => replies().length === 3, "ผูกบัญชีคนที่สอง");
  const nPush = pushes().length;
  failPush = true;
  r = await call("POST", "/api/settings/line/remind-now", {}, O);
  assert.deepEqual(r.body, { sent: 0, failed: 1 }, "โควตาเต็ม → นับล้มเหลว (รอบหน้าลองใหม่)");
  failPush = false;
  r = await call("POST", "/api/settings/line/remind-now", {}, O);
  assert.deepEqual(r.body, { sent: 1, failed: 0 });
  assert.equal(pushes().length, nPush + 1);
  assert.equal(pushes().at(-1)!.body.to, "U2");
  assert.match(lastText(pushes()), /แจ้งเตือนนัดหมายพรุ่งนี้/);
  assert.match(lastText(pushes()), /คุณสมชาย/);
  r = await call("POST", "/api/settings/line/remind-now", {}, O);
  assert.deepEqual(r.body, { sent: 0, failed: 0 }, "เตือนแล้วไม่ส่งซ้ำ");
  // ปิดเตือนนัด → ปุ่มส่งตอนนี้ใช้ไม่ได้
  await call("PUT", "/api/settings/line", { notify: { reminder: false } }, O);
  assert.equal((await call("POST", "/api/settings/line/remind-now", {}, O)).status, 409);
  await call("PUT", "/api/settings/line", { notify: { reminder: true } }, O);
  ok("เตือนนัดวันพรุ่งนี้: ส่งครั้งเดียว · ยืนยันนัดที่ใกล้วันนับเป็นการเตือน · ส่งไม่สำเร็จลองใหม่ได้ · ปิดได้");

  // ---------- ใบเสร็จ ----------
  const chairId = (await call("GET", "/api/settings", undefined, O)).body.chairs[0].id;
  await call("POST", `/api/appointments/${tmr.body.id}/status`, { status: "arrived" }, O);
  await call("POST", `/api/appointments/${tmr.body.id}/status`, { status: "in_room", chairId }, O);
  await call("POST", `/api/appointments/${tmr.body.id}/status`, { status: "awaiting_payment" }, O);
  const inv = ((await call("GET", `/api/invoices?patientId=${pt.id}`, undefined, O)).body as { id: string; status: string }[]).find((i) => i.status === "draft")!;
  await call("PUT", `/api/invoices/${inv.id}`, { items: [{ name: "ขูดหินปูน", teeth: [], qty: 1, unitPrice: 80000, discount: 0 }] }, O);
  const paid = await call("POST", `/api/invoices/${inv.id}/pay`, { payments: [{ method: "cash", amount: 80000, received: 80000 }] }, O);
  assert.equal(paid.status, 200);
  await until(() => pushes().some((p) => p.body.messages[0].text.includes("ใบเสร็จรับเงิน")), "ใบเสร็จ");
  const rt = lastText(pushes());
  assert.match(rt, new RegExp(paid.body.receiptNo));
  assert.match(rt, /800\.00 บาท/);
  const url = rt.match(/https?:\/\/\S+\/r\/(\S+)/)!;
  const [cid, iid, sig] = url[1].split("/");
  const pub = await call("GET", `/api/public/receipts/${cid}/${iid}/${sig}`);
  assert.equal(pub.status, 200);
  assert.equal(pub.body.receiptNo, paid.body.receiptNo);
  const tampered = sig.slice(0, -1) + (sig.endsWith("A") ? "B" : "A");
  assert.equal((await call("GET", `/api/public/receipts/${cid}/${iid}/${tampered}`)).status, 404);
  assert.equal((await call("GET", `/api/public/receipts/${cid}/${iid}/short`)).status, 404);
  ok("ชำระเงิน → ส่งลิงก์ใบเสร็จ · เปิดได้โดยไม่ต้องเข้าระบบ · แก้ลายเซ็นในลิงก์ → 404");

  // ---------- ส่งทดสอบ / ยกเลิก ----------
  assert.equal((await call("POST", `/api/patients/${pt.id}/line/test`, {}, O)).status, 200);
  await hook([textEv("U1", "ยกเลิก")]);
  await until(() => replies().some((x) => x.body.messages[0].text.includes("ยกเลิกการรับแจ้งเตือน")), "ตอบกลับยกเลิก");
  assert.equal((await call("GET", `/api/patients/${pt.id}`, undefined, O)).body.lineUserId, undefined);
  const n = pushes().length;
  await appt(pt.id, addDays(today, 7));
  await wait(300);
  assert.equal(pushes().length, n, "ยกเลิกการผูกแล้ว → ไม่ส่ง");
  await hook([{ type: "unfollow", source: { type: "user", userId: "U2" } }]);
  await wait(300);
  assert.equal((await call("GET", `/api/patients/${pt2.id}`, undefined, O)).body.lineUserId, undefined, "บล็อก OA → ยกเลิกการผูก");
  const code3 = (await call("POST", `/api/patients/${pt2.id}/line/link`, {}, O)).body.code;
  await hook([textEv("U2", code3)]);
  await until(() => replies().filter((x) => x.body.messages[0].text.includes("ผูกบัญชีสำเร็จ")).length === 3, "ผูกใหม่");
  assert.equal((await call("DELETE", `/api/patients/${pt2.id}/line`, undefined, O)).status, 200);
  assert.equal((await call("GET", `/api/patients/${pt2.id}`, undefined, O)).body.lineUserId, undefined);
  ok("ผู้ป่วยพิมพ์ \"ยกเลิก\" / บล็อก OA / เจ้าหน้าที่กดยกเลิก → เลิกผูก และไม่ส่งข้อความอีก");

  // ---------- แยกคลินิก + audit ----------
  const other = await h.signupOwner({ clinicName: "คลินิกอื่น", email: "other@example.com", username: "other" });
  assert.equal((await call("POST", `/api/patients/${pt.id}/line/link`, {}, other.token)).status, 404);
  assert.equal((await call("GET", "/api/settings/line", undefined, other.token)).body.connected, false);
  const log = (await call("GET", "/api/audit?limit=200", undefined, O)).body as { action: string; target?: string }[];
  for (const a of ["LINE_CONFIG", "LINE_LINK", "LINE_UNLINK", "LINE_SEND"]) assert.ok(log.some((e) => e.action === a), `audit ต้องมี ${a}`);
  assert.ok(log.some((e) => e.action === "LINE_SEND" && e.target?.endsWith(":fail")), "ส่งไม่สำเร็จต้องบันทึก");
  ok("คลินิกอื่นเข้าถึงผู้ป่วย/การตั้งค่า LINE ไม่ได้ · บันทึก audit ครบ");

  console.log("\nผ่านทุกข้อ");
} finally {
  await h.stop();
  mock.close();
}
