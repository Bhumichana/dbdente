import "dotenv/config";
import { defineConfig } from "drizzle-kit";

// สร้างไฟล์ migration จาก src/db/schema.ts → npm run db:generate (API รัน migration เองตอนเริ่ม)
export default defineConfig({
  dialect: "postgresql",
  schema: "./src/db/schema.ts",
  out: "./drizzle",
  dbCredentials: { url: process.env.DATABASE_URL || "postgres://dbdente:dbdente@localhost:5434/dbdente" },
});
