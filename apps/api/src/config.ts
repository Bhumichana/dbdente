import "dotenv/config";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

const rsUrl = (process.env.DCM4CHEE_RS_URL ?? "").replace(/\/+$/, "");

export const config = {
  port: Number(process.env.PORT ?? 4000),
  jwtSecret: process.env.JWT_SECRET ?? "dev-secret",
  webOrigin: (process.env.WEB_ORIGIN ?? "http://localhost:3000").split(","),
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
