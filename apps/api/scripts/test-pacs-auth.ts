/**
 * ทดสอบการยืนยันตัวตนกับ dcm4chee ที่เปิด security (infra/pacs-cloud) — อ่านอย่างเดียว ไม่เขียนลง PACS
 *   (ตั้ง DCM4CHEE_* ตาม ./setup.sh api-env ก่อน) npm run test:pacs-auth
 * - token ถูกยกเลิก (401) → ขอใหม่แล้วลองซ้ำเอง
 * - คำขอพร้อมกันตอน token หมดอายุ → ขอ token ครั้งเดียว
 * - client secret ผิด → ข้อความบอกว่าตั้งค่าผิด (ไม่ใช่ "PACS ล่ม")
 * - Keycloak ปิด → PacsUnavailableError (หน้าเว็บขึ้นแถบเตือนเฉพาะส่วนภาพ)  [เฉพาะเมื่อใส่ --keycloak-down หลังหยุด keycloak เอง]
 */
import assert from "node:assert/strict";
import { config } from "../src/config.js";
import { Dcm4cheeSource } from "../src/imaging/dcm4cheeSource.js";
import { PacsUnavailableError } from "../src/imaging/types.js";

const ok = (s: string) => console.log(`✓ ${s}`);
if (!config.dcm4chee.kc.tokenUrl) throw new Error("ตั้ง DCM4CHEE_KC_* ก่อน (./setup.sh api-env)");
type Internals = { kcToken: { value: string; exp: number } | null; fetchToken: () => Promise<unknown> };

if (process.argv.includes("--keycloak-down")) {
  await assert.rejects(new Dcm4cheeSource().listByPatient("X"), (e) => e instanceof PacsUnavailableError);
  ok("Keycloak ปิด → PacsUnavailableError (API ตอบ 503 ให้หน้าเว็บแสดงแถบเตือน)");
  process.exit(0);
}

// 1. token ปลอม/ถูกยกเลิก แต่ยังไม่หมดอายุในมุมของ API
const src = new Dcm4cheeSource();
await src.listByPatient("NOBODY");
(src as unknown as Internals).kcToken = { value: "revoked.token.value", exp: Date.now() + 3600_000 };
assert.deepEqual(await src.listByPatient("NOBODY"), []);
assert.notEqual((src as unknown as Internals).kcToken!.value, "revoked.token.value");
ok("token ถูกปฏิเสธ (401) → ขอ token ใหม่แล้วลองซ้ำสำเร็จ");

// 2. หมดอายุพร้อมกันหลายคำขอ → ขอ token ครั้งเดียว
const s2 = new Dcm4cheeSource();
const in2 = s2 as unknown as Internals;
let calls = 0;
const orig = in2.fetchToken.bind(s2);
in2.fetchToken = () => (calls++, orig());
await Promise.all(Array.from({ length: 10 }, () => s2.listByPatient("NOBODY")));
assert.equal(calls, 1);
ok("10 คำขอพร้อมกัน → ขอ token จาก Keycloak 1 ครั้ง");

// 3. secret ผิด
const saved = config.dcm4chee.kc.clientSecret;
config.dcm4chee.kc.clientSecret = "wrong-secret";
await assert.rejects(new Dcm4cheeSource().listByPatient("X"), (e: Error) => !(e instanceof PacsUnavailableError) && /DCM4CHEE_KC_CLIENT_SECRET/.test(e.message));
config.dcm4chee.kc.clientSecret = saved;
ok("client secret ผิด → แจ้งให้ตรวจการตั้งค่า (ไม่ใช่ข้อความ PACS ล่ม)");

// 4. ไม่มี token เลย → PACS ต้องปฏิเสธ
const res = await fetch(`${config.dcm4chee.rsUrl}/studies?limit=1`);
assert.equal(res.status, 401);
ok("ไม่มี token → dcm4chee ตอบ 401");
