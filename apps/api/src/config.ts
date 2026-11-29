import "dotenv/config";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

const rsUrl = (process.env.DCM4CHEE_RS_URL ?? "").replace(/\/+$/, "");

const jwtSecret = process.env.JWT_SECRET ?? "dev-secret";
const webOrigin = (process.env.WEB_ORIGIN ?? "http://localhost:3000").split(",");

export const config = {
  port: Number(process.env.PORT ?? 4000),
  jwtSecret,
  webOrigin,
  /** true = เปิดปุ่มเลือกผู้ใช้แบบเดโม (ไม่ต้องใช้รหัสผ่าน) — ห้ามเปิดในระบบที่มีข้อมูลคนไข้จริง */
  demoMode: process.env.DEMO_MODE === "true",
  /** กุญแจเข้ารหัส MFA secret (ไม่ตั้ง = ใช้ JWT_SECRET) — เปลี่ยนแล้ว MFA เดิมใช้ไม่ได้ */
  authSecretKey: process.env.AUTH_SECRET_KEY || jwtSecret,
  /** URL หน้าเว็บ ใช้สร้างลิงก์รีเซ็ตรหัสผ่านในอีเมล */
  appUrl: (process.env.APP_URL || webOrigin.find((o) => o !== "*") || "http://localhost:3000").replace(/\/+$/, ""),
  /** SMTP เช่น smtps://user:pass@smtp.example.com:465 (ไม่ตั้ง = พิมพ์อีเมลออก console แทนการส่ง) */
  smtpUrl: process.env.SMTP_URL || "",
  mailFrom: process.env.MAIL_FROM || "DBDenté <no-reply@dbdente.local>",
  dataDir: path.join(root, "data"),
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
