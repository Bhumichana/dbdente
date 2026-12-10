import "dotenv/config";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

const rsUrl = (process.env.DCM4CHEE_RS_URL ?? "").replace(/\/+$/, "");

const backupDir = process.env.BACKUP_DIR || path.join(root, "data", "backups");

const jwtSecret = process.env.JWT_SECRET ?? "dev-secret";
const webOrigin = (process.env.WEB_ORIGIN ?? "http://localhost:3000").split(",");

export const config = {
  port: Number(process.env.PORT ?? 4000),
  jwtSecret,
  webOrigin,
  /** true = เปิดปุ่มเลือกผู้ใช้แบบเดโม (ไม่ต้องใช้รหัสผ่าน) — ห้ามเปิดในระบบที่มีข้อมูลผู้ป่วยจริง */
  demoMode: process.env.DEMO_MODE === "true",
  /** กุญแจเข้ารหัส MFA secret (ไม่ตั้ง = ใช้ JWT_SECRET) — เปลี่ยนแล้ว MFA เดิมใช้ไม่ได้ */
  authSecretKey: process.env.AUTH_SECRET_KEY || jwtSecret,
  /** URL หน้าเว็บ ใช้สร้างลิงก์รีเซ็ตรหัสผ่านในอีเมล */
  /** ปลายทาง LINE Messaging API (ทดสอบชี้ไป mock ได้) */
  lineApiBase: (process.env.LINE_API_BASE || "https://api.line.me").replace(/\/+$/, ""),
  appUrl: (process.env.APP_URL || webOrigin.find((o) => o !== "*") || "http://localhost:3000").replace(/\/+$/, ""),
  /** SMTP เช่น smtps://user:pass@smtp.example.com:465 (ไม่ตั้ง = พิมพ์อีเมลออก console แทนการส่ง) */
  smtpUrl: process.env.SMTP_URL || "",
  mailFrom: process.env.MAIL_FROM || "DBDenté <no-reply@dbdente.local>",
  dataDir: path.join(root, "data"),
  /** คลินิกสมัครใช้งานเองผ่านหน้าเว็บ (Cloud) — ปิดไว้เป็นค่าเริ่มต้น (เช่น เครื่อง NAS ของคลินิกเดียว) */
  signup: {
    enabled: process.env.SIGNUP_ENABLED === "true",
    /** จำนวนวันทดลองใช้ หมดแล้วดูข้อมูลได้อย่างเดียวจนกว่าทีม DBD จะต่ออายุ */
    trialDays: Math.max(1, Number(process.env.TRIAL_DAYS) || 30),
    /** อีเมลทีม DBD ที่ได้รับแจ้งเมื่อมีคลินิกสมัครใหม่ (เว้นว่าง = ไม่แจ้ง) */
    notifyEmail: process.env.SIGNUP_NOTIFY_EMAIL || "",
  },
  /** token ของทีม DBD สำหรับ /api/admin (ต่ออายุ/ระงับคลินิก — npm run clinic) · เว้นว่าง = ปิด */
  adminToken: process.env.ADMIN_TOKEN || "",
  /** สำรองข้อมูลอัตโนมัติ (ดู src/backup/) */
  backup: {
    enabled: process.env.BACKUP_ENABLED !== "false",
    /** เวลาสำรองทุกวัน (เวลาไทย HH:mm) */
    time: /^\d{2}:\d{2}$/.test(process.env.BACKUP_TIME ?? "") ? process.env.BACKUP_TIME! : "02:30",
    /** โฟลเดอร์เก็บไฟล์สำรองในเครื่อง (ควรเป็นคนละดิสก์กับฐานข้อมูล) */
    dir: backupDir,
    /** กุญแจ AES-256 (base64 32 ไบต์) — สร้างด้วย npm run backup -- keygen · ไม่ตั้ง = ใช้ไฟล์ในเครื่อง (ไม่ปลอดภัย ใช้ตอนพัฒนาเท่านั้น) */
    key: process.env.BACKUP_KEY || "",
    /** ชื่อระบบ (อยู่ในชื่อไฟล์) */
    name: (process.env.BACKUP_NAME || "dbdente").replace(/[^a-zA-Z0-9_-]/g, "-"),
    /** อีเมลแจ้งเตือนเมื่อสำรองไม่สำเร็จ */
    alertEmail: process.env.BACKUP_ALERT_EMAIL || "",
    s3: {
      endpoint: process.env.BACKUP_S3_ENDPOINT || "",
      bucket: process.env.BACKUP_S3_BUCKET || "",
      region: process.env.BACKUP_S3_REGION || "auto",
      accessKey: process.env.BACKUP_S3_ACCESS_KEY || "",
      secretKey: process.env.BACKUP_S3_SECRET_KEY || "",
      prefix: (process.env.BACKUP_S3_PREFIX ?? "dbdente/").replace(/^\/+/, ""),
    },
    /** สำรองภาพใน PACS (เฉพาะ IMAGE_SOURCE=dcm4chee) — ดึงเฉพาะภาพใหม่ผ่าน DICOMweb ทุก N นาที · ใช้กุญแจ + Cloud ชุดเดียวกับข้างบน */
    pacs: {
      enabled: process.env.PACS_BACKUP_ENABLED !== "false",
      intervalMin: Math.max(5, Number(process.env.PACS_BACKUP_INTERVAL_MIN) || 60),
      /** โฟลเดอร์เก็บภาพสำรองในเครื่อง (ใหญ่ — ควรเป็นดิสก์แยก) */
      dir: process.env.PACS_BACKUP_DIR || path.join(backupDir, "pacs"),
      /** ดาวน์โหลดพร้อมกันกี่ไฟล์ (อย่าตั้งสูง เดี๋ยว PACS ช้าระหว่างคลินิกใช้งาน) */
      concurrency: Math.min(8, Math.max(1, Number(process.env.PACS_BACKUP_CONCURRENCY) || 3)),
    },
  },
  /** ค่าเริ่มต้น = PostgreSQL สำหรับพัฒนาใน infra/postgres-dev */
  databaseUrl: process.env.DATABASE_URL || "postgres://dbdente:dbdente@localhost:5434/dbdente",
  imageSource: (process.env.IMAGE_SOURCE ?? "local") as "local" | "dcm4chee",
  dcm4chee: {
    rsUrl,
    wadoUrl: (process.env.DCM4CHEE_WADO_URL || rsUrl.replace(/\/rs$/, "/wado")).replace(/\/+$/, ""),
    // ค่าเริ่มต้น = อ่านอย่างเดียว ต้องตั้ง DCM4CHEE_READ_ONLY=false เองถึงจะเขียน (STOW) ลง PACS ได้
    readOnly: process.env.DCM4CHEE_READ_ONLY !== "false",
    token: process.env.DCM4CHEE_TOKEN || "",
    kc: {
      tokenUrl: process.env.DCM4CHEE_KC_TOKEN_URL || "",
      clientId: process.env.DCM4CHEE_KC_CLIENT_ID || "",
      clientSecret: process.env.DCM4CHEE_KC_CLIENT_SECRET || "",
    },
  },
};
