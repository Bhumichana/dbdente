export interface InstanceMeta {
  studyInstanceUid: string;
  seriesInstanceUid: string;
  sopInstanceUid: string;
  patientId: string; // DICOM PatientID เช่น DEMO01-HN000123
  modality: string;
  studyDate: string; // YYYYMMDD
  seriesDescription: string;
  rows: number;
  columns: number;
}

/** ต่อเซิร์ฟเวอร์ภาพไม่ได้ (ปิดอยู่ / เน็ตหลุด / ตอบช้าเกินกำหนด) — API ตอบ 503 ให้หน้าเว็บแสดงแถบเตือนเฉพาะส่วนภาพ */
export class PacsUnavailableError extends Error {
  constructor(cause?: unknown) {
    super("เชื่อมต่อเซิร์ฟเวอร์ภาพ X-ray ไม่ได้", { cause });
  }
}

export class ReadOnlyError extends Error {
  constructor() {
    super("PACS ตั้งเป็นโหมดอ่านอย่างเดียว (DCM4CHEE_READ_ONLY) — ไม่อนุญาตให้อัปโหลด");
  }
}

export interface ImageSource {
  readonly name: string;
  readonly readOnly: boolean;
  listByPatient(dicomPatientId: string): Promise<InstanceMeta[]>;
  find(sopInstanceUid: string): Promise<InstanceMeta | null>;
  retrieve(meta: InstanceMeta): Promise<Buffer>;
  thumbnail(meta: InstanceMeta): Promise<{ contentType: string; body: Buffer } | null>;
  store(part10: Buffer): Promise<InstanceMeta>;
}
