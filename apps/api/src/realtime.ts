import type { Server as HttpServer } from "node:http";
import { Server } from "socket.io";
import { verifyAccessToken } from "./auth.js";

/**
 * Real-time ของคิว/เก้าอี้ (Socket.io)
 *  - ต้องส่ง JWT ตอนเชื่อมต่อ (auth.token) — ไม่มี token เชื่อมไม่ได้
 *  - แยกห้องตามคลินิก ข้อมูลไม่ข้ามคลินิก
 *  - ส่งเฉพาะ "สัญญาณ" ว่ามีการเปลี่ยนแปลง ข้อมูลจริงให้ client ดึงผ่าน REST (ตรวจสิทธิ์ตามบทบาท)
 */
let io: Server | null = null;

export function attachRealtime(server: HttpServer, origin: boolean | string[]) {
  io = new Server(server, { cors: { origin } });
  io.use((socket, next) => {
    void verifyAccessToken(String(socket.handshake.auth?.token ?? "")).then((user) => {
      if (!user) return next(new Error("unauthorized"));
      socket.data.clinicId = user.clinicId;
      next();
    });
  });
  io.on("connection", (socket) => socket.join(`clinic:${socket.data.clinicId}`));
}

export type RealtimeEvent =
  | { type: "queue:changed" }
  /** เรียกคิวขึ้นจอ: เลขคิว + ห้อง (ไม่มีชื่อเต็ม) */
  | { type: "queue:call"; branchId: string; queueNo: string; chairName: string; maskedName: string }
  /** บิล/ใบเสร็จ/ปิดยอดเปลี่ยน */
  | { type: "billing:changed" }
  | { type: "schedule:changed" }
  /** เอกสารยินยอมของผู้ป่วยเปลี่ยน (สร้าง/เซ็น/ยกเลิก) */
  | { type: "consent:changed"; patientId: string }
  /** ผู้ป่วยผูก/ยกเลิก LINE (ปิดหน้าต่าง QR อัตโนมัติ) */
  | { type: "line:changed"; patientId: string }
  /** ส่งเอกสารไปเปิดบนแท็บเล็ต Kiosk (ส่งแค่ id — แท็บเล็ตดึงเนื้อหาผ่าน API) */
  | { type: "kiosk:open"; branchId: string; consentId: string }
  | { type: "kiosk:open"; branchId: string; planId: string }
  /** แผนการรักษาเปลี่ยน · chart = ผังฟันถูกปรับตาม (บันทึกว่าทำเสร็จ) */
  | { type: "treatment:changed"; patientId: string; planId: string; chart?: boolean };

export function notify(clinicId: string, e: RealtimeEvent) {
  io?.to(`clinic:${clinicId}`).emit(e.type, e);
}
