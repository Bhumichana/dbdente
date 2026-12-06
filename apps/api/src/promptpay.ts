/**
 * QR พร้อมเพย์ (มาตรฐาน EMVCo / Thai QR Payment) สำหรับโอนค่ามือหมอ
 * สแกนด้วยแอปธนาคารแล้วชื่อผู้รับ + ยอดเงินขึ้นให้ตรวจก่อนกดโอน (ระบบไม่ได้โอนเงินเอง)
 */
import QRCode from "qrcode";

const tlv = (id: string, value: string) => `${id}${String(value.length).padStart(2, "0")}${value}`;

/** CRC-16/CCITT-FALSE (poly 0x1021, init 0xFFFF) ตามสเปก EMVCo */
export function crc16(s: string) {
  let crc = 0xffff;
  for (const b of Buffer.from(s, "utf8")) {
    crc ^= b << 8;
    for (let i = 0; i < 8; i++) crc = crc & 0x8000 ? ((crc << 1) ^ 0x1021) & 0xffff : (crc << 1) & 0xffff;
  }
  return crc.toString(16).toUpperCase().padStart(4, "0");
}

export type PromptPayKind = "mobile" | "id" | "ewallet";

/** ตรวจรูปแบบพร้อมเพย์: เบอร์มือถือ 10 หลัก · เลขบัตรประชาชน/นิติบุคคล 13 หลัก · e-Wallet 15 หลัก */
export function promptPayKind(target: string): PromptPayKind | null {
  if (/^0[689]\d{8}$/.test(target)) return "mobile";
  if (/^\d{13}$/.test(target)) return "id";
  if (/^\d{15}$/.test(target)) return "ewallet";
  return null;
}

/** payload ของ QR · amount สตางค์ (ไม่ใส่ = ผู้โอนกรอกยอดเอง) */
export function promptPayPayload(target: string, amount?: number) {
  const kind = promptPayKind(target);
  if (!kind) throw new Error("invalid PromptPay target");
  const account =
    kind === "mobile" ? tlv("01", `0066${target.slice(1)}`.padStart(13, "0")) : kind === "id" ? tlv("02", target) : tlv("03", target);
  const body = [
    tlv("00", "01"),
    tlv("01", amount ? "12" : "11"), // 12 = ใช้ครั้งเดียว (มียอด) · 11 = ใช้ซ้ำได้
    tlv("29", tlv("00", "A000000677010111") + account),
    tlv("53", "764"), // THB
    ...(amount ? [tlv("54", (amount / 100).toFixed(2))] : []),
    tlv("58", "TH"),
  ].join("");
  const withCrcTag = `${body}6304`;
  return withCrcTag + crc16(withCrcTag);
}

export const promptPaySvg = (payload: string) => QRCode.toString(payload, { type: "svg", errorCorrectionLevel: "M", margin: 2 });
