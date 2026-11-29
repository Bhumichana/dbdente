/**
 * ส่งอีเมล (ใช้กับลิงก์รีเซ็ตรหัสผ่านของเจ้าของคลินิก)
 * ตั้ง SMTP_URL แล้วจึงส่งจริง · ไม่ตั้ง = พิมพ์เนื้อหาออก console (สำหรับพัฒนา)
 */
import nodemailer, { type Transporter } from "nodemailer";
import { config } from "./config.js";

let transport: Transporter | undefined;

export async function sendMail(to: string, subject: string, text: string) {
  if (!config.smtpUrl) {
    console.log(`[mail] (ไม่ได้ตั้ง SMTP_URL — แสดงแทนการส่ง)\n  ถึง: ${to}\n  เรื่อง: ${subject}\n${text.replace(/^/gm, "  | ")}`);
    return;
  }
  transport ??= nodemailer.createTransport(config.smtpUrl);
  await transport.sendMail({ from: config.mailFrom, to, subject, text });
}
