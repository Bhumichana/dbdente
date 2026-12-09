/**
 * ทีม DBD: จัดการสถานะคลินิก (เรียก API ที่กำลังรัน ด้วย ADMIN_TOKEN ใน .env)
 *   npm run clinic -- list
 *   npm run clinic -- extend   <รหัสคลินิก> <จำนวนวัน>      ต่อช่วงทดลองใช้
 *   npm run clinic -- activate <รหัสคลินิก> [YYYY-MM-DD]   เปิดใช้งาน (ระบุวันสุดท้ายที่ใช้ได้ หรือไม่ระบุ = ไม่หมดอายุ)
 *   npm run clinic -- suspend  <รหัสคลินิก>                ระงับ (ดูได้อย่างเดียว)
 * API_URL (ค่าเริ่มต้น http://localhost:PORT)
 */
import "dotenv/config";

const base = (process.env.API_URL || `http://localhost:${process.env.PORT || 4000}`).replace(/\/+$/, "");
const token = process.env.ADMIN_TOKEN;
const [cmd, code, arg] = process.argv.slice(2);

if (!token) {
  console.error("ตั้ง ADMIN_TOKEN ใน apps/api/.env ก่อน (ค่าเดียวกับที่ API ใช้) — สุ่มได้ด้วย: node -e \"console.log(require('crypto').randomBytes(32).toString('base64url'))\"");
  process.exit(1);
}

async function call(path: string, body?: unknown) {
  const res = await fetch(`${base}${path}`, {
    method: body ? "POST" : "GET",
    headers: { Authorization: `Admin ${token}`, ...(body ? { "Content-Type": "application/json" } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  }).catch((e) => {
    console.error(`ต่อ API ที่ ${base} ไม่ได้ (${(e as Error).message}) — รัน API อยู่หรือไม่?`);
    process.exit(1);
  });
  const json = await res.json().catch(() => ({}));
  if (!res.ok) {
    console.error(`ไม่สำเร็จ (${res.status}): ${json.error ?? res.statusText}`);
    process.exit(1);
  }
  return json;
}

interface Row {
  code: string;
  name: string;
  status: string;
  readOnly: boolean;
  daysLeft?: number;
  trialEndsAt?: string;
  paidUntil?: string;
  users: number;
  patients: number;
  ownerEmail?: string;
  selfSignup: boolean;
}
const d = (iso?: string) => (iso ? new Date(iso).toLocaleDateString("sv-SE", { timeZone: "Asia/Bangkok" }) : "-");
const line = (c: Row) =>
  `${c.code.padEnd(8)} ${c.status.padEnd(9)} ${(c.readOnly ? "ดูอย่างเดียว" : c.daysLeft !== undefined ? `เหลือ ${c.daysLeft} วัน` : "ไม่หมดอายุ").padEnd(14)} ` +
  `ถึง ${d(c.status === "trial" ? c.trialEndsAt : c.paidUntil).padEnd(10)}  ผู้ใช้ ${String(c.users).padStart(2)}  ผู้ป่วย ${String(c.patients).padStart(5)}  ${c.selfSignup ? "สมัครเอง" : "DBD สร้าง"}  ${c.name}${c.ownerEmail ? ` <${c.ownerEmail}>` : ""}`;

if (cmd === "list") {
  const rows = (await call("/api/admin/clinics")) as Row[];
  rows.forEach((c) => console.log(line(c)));
  console.log(`รวม ${rows.length} คลินิก`);
} else if (cmd === "extend" && code && arg) {
  console.log(line(await call(`/api/admin/clinics/${encodeURIComponent(code)}`, { action: "extend-trial", days: Number(arg) })));
} else if (cmd === "activate" && code) {
  console.log(line(await call(`/api/admin/clinics/${encodeURIComponent(code)}`, { action: "activate", until: arg })));
} else if (cmd === "suspend" && code) {
  console.log(line(await call(`/api/admin/clinics/${encodeURIComponent(code)}`, { action: "suspend" })));
} else {
  console.error("ใช้: npm run clinic -- list | extend <รหัส> <วัน> | activate <รหัส> [YYYY-MM-DD] | suspend <รหัส>");
  process.exit(1);
}
