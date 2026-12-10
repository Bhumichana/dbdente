// โมเดลข้อมูล — เก็บใน PostgreSQL (ตารางอยู่ที่ src/db/schema.ts ชื่อฟิลด์ตรงกับที่นี่)

export type Role = "owner" | "dentist" | "receptionist" | "assistant";

export interface Clinic {
  id: string;
  code: string; // ใช้เป็น prefix ของ DICOM PatientID เช่น DEMO01-HN000123
  name: string;
  /** ข้อมูลบนหัวใบเสร็จ */
  address?: string;
  taxId?: string;
  phone?: string;
  /** จดทะเบียนภาษีมูลค่าเพิ่ม → ใบเสร็จที่มีรายการ VAT เป็นใบเสร็จรับเงิน/ใบกำกับภาษี (ต้องมี taxId) */
  vatRegistered?: boolean;
  /** เลขสาขา 5 หลัก (ไม่มีค่า = สำนักงานใหญ่) */
  branchNo?: string;
  /** เลข 50 ทวิ ล่าสุดที่ออก (กันเลขซ้ำแม้รอบถูกลบ) */
  whtCertLast?: string;
  /** เครื่องรูดบัตร (EDC) ของคลินิก — ใช้บันทึกว่ารูดเครื่องไหน + คิดค่าธรรมเนียม + กระทบยอดตอนปิดยอด */
  edcTerminals?: EdcTerminal[];
  /** SHA-256 ของ PIN ออกจากโหมด Kiosk (แท็บเล็ตเซ็นเอกสาร) */
  kioskPinHash?: string;
  /**
   * สถานะการใช้งาน (ไม่มีค่า = active — คลินิกที่ทีม DBD สร้างเอง)
   * trial = ทดลองใช้ถึง trialEndsAt · active = ใช้งานปกติ (ถ้ามี paidUntil ใช้ได้ถึงวันนั้น) · suspended = ระงับ
   * หมดอายุ/ระงับ → ดูข้อมูลและส่งออกได้ แต่บันทึกใหม่ไม่ได้ (ข้อมูลผู้ป่วยไม่ถูกลบ)
   */
  status?: ClinicStatus;
  trialEndsAt?: string;
  paidUntil?: string;
  createdAt?: string;
  /** สมัครเองผ่านหน้าเว็บ (signup) */
  selfSignup?: boolean;
}

export type ClinicStatus = "trial" | "active" | "suspended";

/**
 * สาขาของคลินิก — ผู้ป่วย/ผังฟัน/แผน/เอกสารใช้ร่วมกันทุกสาขา
 * แยกตามสาขา: เก้าอี้ นัด/คิว เวร บิล/ใบเสร็จ/ปิดยอด สต็อก เครื่อง EDC งานแล็บ Local Bridge
 * สาขาหลัก (main) มีเสมอ 1 สาขา · ที่อยู่/เบอร์/เลขสาขาที่ว่าง = ใช้ของคลินิก
 */
export interface Branch {
  id: string;
  clinicId: string;
  name: string;
  /** รหัสสั้นในเลขที่เอกสาร เช่น "B2" → RCB2-6912-0001 (สาขาหลัก = ว่าง → RC6912-0001) */
  code: string;
  main?: boolean;
  /** ข้อมูลบนหัวใบเสร็จของสาขา (ว่าง = ใช้ของคลินิก) */
  address?: string;
  phone?: string;
  /** เลขสาขาตามทะเบียน VAT 5 หลัก (ว่าง = สำนักงานใหญ่) */
  branchNo?: string;
  active?: boolean;
  createdAt: string;
}

/** คำขอสมัครใช้งานที่รอยืนยันอีเมล (เก็บ hash ของ token และรหัสผ่าน) */
export interface Signup {
  id: string;
  email: string;
  clinicName: string;
  ownerName: string;
  phone?: string;
  username: string;
  passwordHash: string;
  tokenHash: string;
  createdAt: string;
  expiresAt: string;
  acceptedTermsAt: string;
  ip?: string;
  usedAt?: string;
  /** คลินิกที่สร้างจากคำขอนี้ */
  clinicId?: string;
}

export interface User {
  id: string;
  clinicId: string;
  name: string;
  role: Role;
  /** false = ปิดใช้งาน (ไม่ลบ เพราะเอกสารเก่ายังอ้างถึง) */
  active?: boolean;
  /** ชื่อเข้าระบบ (ตัวพิมพ์เล็ก) ไม่ซ้ำภายในคลินิก — เข้าระบบด้วย รหัสคลินิก + username */
  username?: string;
  /** อีเมลกู้รหัสผ่าน (ใช้กับเจ้าของคลินิก) */
  email?: string;
  /** เจ้าของสั่งบังคับ MFA (เจ้าของคลินิกถูกบังคับเสมอ) */
  mfaRequired?: boolean;
  /** สาขาที่ทำงานได้ (เจ้าของ = ทุกสาขาเสมอ · ว่าง = สาขาหลัก) */
  branchIds?: string[];
}

/**
 * ข้อมูลลับของการเข้าระบบ — แยกจาก User เพื่อไม่ให้หลุดไปกับ API ที่ส่ง User ออกไป
 * ห้ามส่งออกนอก auth/account
 */
export interface Credential {
  userId: string;
  clinicId: string;
  /** scrypt$N$r$p$salt$hash */
  passwordHash?: string;
  /** รหัสชั่วคราวที่เจ้าของตั้งให้ ต้องเปลี่ยนตอนเข้าระบบครั้งถัดไป */
  mustChangePassword?: boolean;
  passwordChangedAt?: string;
  /** TOTP secret (เข้ารหัส AES-GCM) */
  mfaSecret?: string;
  /** secret ระหว่างตั้งค่า MFA (ยังไม่ยืนยันรหัส) */
  mfaPendingSecret?: string;
  /** ช่วงเวลา TOTP ล่าสุดที่ใช้แล้ว (กันใช้รหัสซ้ำ) */
  mfaLastStep?: number;
  /** SHA-256 ของรหัสสำรอง (ใช้ได้ครั้งเดียว) */
  recoveryCodes?: string[];
  failedLogins?: number;
  lockedUntil?: string;
  /** เพิ่มทุกครั้งที่เปลี่ยนรหัส/รีเซ็ต/ออกจากทุกเครื่อง → token เก่าใช้ไม่ได้ */
  tokenVersion: number;
  lastLoginAt?: string;
}

/** ลิงก์รีเซ็ตรหัสผ่านทางอีเมล (เก็บ hash ของ token) */
export interface PasswordReset {
  id: string;
  clinicId: string;
  userId: string;
  tokenHash: string;
  createdAt: string;
  expiresAt: string;
  usedAt?: string;
}

export interface Patient {
  id: string;
  clinicId: string;
  hn: string;
  fullName: string;
  birthDate: string; // YYYY-MM-DD
  sex: "M" | "F";
  phone?: string;
  allergies: string[];
  medicalAlerts: string[];
  /** เลขบัตรประชาชน 13 หลัก (จาก Smart Card / กรอกเอง) */
  citizenId?: string;
  address?: string;
  emergencyContact?: { name: string; phone: string; relation?: string };
  createdAt?: string;
  /** PatientID ที่มีอยู่แล้วใน PACS (ใช้แทนรูปแบบ {clinic}-{HN} เช่น ตอนผูกกับข้อมูลเดิม) */
  pacsPatientId?: string;
  /** LINE userId ที่ผูกผ่าน QR (ต่อ OA ของคลินิก) — การผูกนับเป็นความยินยอมรับข้อความ */
  lineUserId?: string;
  lineLinkedAt?: string;
}

export type Surface = "M" | "O" | "D" | "B" | "L";
export type ToothStatus = "existing" | "planned" | "completed";

export interface ToothRecord {
  tooth: number; // FDI
  surfaces: Partial<Record<Surface, ToothStatus>>;
  whole?: ToothStatus | "missing"; // หัตถการทั้งซี่ เช่น ครอบฟัน / RCT / ถอน
  procedure?: string;
  note?: string;
  updatedAt: string;
  updatedBy: string;
}

export type FilmType = "PA" | "BW" | "PANO" | "CEPH" | "OTHER";

export interface ImageLink {
  sopInstanceUid: string;
  patientId: string;
  filmType: FilmType;
  teeth: number[];
}

export interface AuditEntry {
  at: string;
  userId: string;
  clinicId: string;
  action:
    | "LOGIN"
    | "LOGIN_FAILED"
    | "ACCOUNT_LOCKED"
    | "PASSWORD_CHANGE"
    | "PASSWORD_RESET"
    | "PASSWORD_RESET_REQUEST"
    | "MFA_ENABLE"
    | "MFA_DISABLE"
    | "MFA_RECOVERY_USED"
    | "LOGOUT_ALL"
    | "VIEW_PATIENT"
    | "VIEW_IMAGE"
    | "UPLOAD_IMAGE"
    | "UPDATE_CHART"
    | "LINK_IMAGE"
    | "CREATE_NOTE"
    | "UPDATE_NOTE"
    | "SIGN_NOTE"
    | "CREATE_PATIENT"
    | "UPDATE_PATIENT"
    | "CREATE_APPOINTMENT"
    | "SHIFT"
    | "UPDATE_APPOINTMENT"
    | "QUEUE_STATUS"
    | "CHAIR_STATUS"
    | "UPDATE_INVOICE"
    | "PAYMENT"
    | "VOID_RECEIPT"
    | "VIEW_RECEIPT"
    | "DAY_CLOSE"
    | "CREATE_CONSENT"
    | "SIGN_CONSENT"
    | "VIEW_CONSENT"
    | "CANCEL_CONSENT"
    | "KIOSK_UNLOCK"
    | "DF_RULE"
    | "DF_PAYOUT"
    | "DF_ACCOUNT"
    | "VIEW_DF"
    | "CREATE_PLAN"
    | "CANCEL_PLAN"
    | "CREATE_TREATMENT_PLAN"
    | "UPDATE_TREATMENT_PLAN"
    | "ACCEPT_TREATMENT_PLAN"
    | "CANCEL_TREATMENT_PLAN"
    | "TREATMENT_DONE"
    | "TREATMENT_UNDONE"
    | "LAB_CASE"
    | "STOCK_MOVE"
    | "BRIDGE_MATCH"
    | "BRIDGE_PAIR"
    | "BRIDGE_CONFIG"
    | "BRIDGE_RETRY"
    | "SETTINGS"
    | "SIGNUP"
    | "SUBSCRIPTION"
    | "BRANCH"
    | "LINE_CONFIG"
    | "LINE_LINK"
    | "LINE_UNLINK"
    | "LINE_SEND";
  patientId?: string;
  target?: string;
  ip?: string;
}

/** บันทึกการรักษาแบบ SOAP — 1 รายการต่อ 1 visit ต่อทันตแพทย์ ลงนามแล้วแก้ไม่ได้ */
export interface SoapNote {
  id: string;
  clinicId: string;
  patientId: string;
  visitDate: string; // YYYY-MM-DD
  subjective: string;
  objective: string;
  assessment: string;
  plan: string;
  teeth: number[];
  authorId: string;
  createdAt: string;
  updatedAt: string;
  signedAt?: string;
}

/** เก้าอี้ทำฟัน (Dental Unit) */
export type ChairStatus = "available" | "preparing" | "in_use" | "maintenance";
export interface Chair {
  id: string;
  clinicId: string;
  branchId: string;
  name: string;
  status: ChairStatus;
  updatedAt: string;
  /** false = ปิดใช้งาน (ไม่ลบ เพราะเอกสารเก่ายังอ้างถึง) */
  active?: boolean;
}

/**
 * นัดหมาย = 1 visit · คิววันนี้คือนัดของวันนี้ที่มาถึงแล้ว (รวม walk-in)
 * booked → arrived (ได้เลขคิว) → in_room → awaiting_payment → done
 * booked → cancelled / no_show
 */
export type AppointmentStatus = "booked" | "arrived" | "in_room" | "awaiting_payment" | "done" | "cancelled" | "no_show";
export interface Appointment {
  id: string;
  clinicId: string;
  branchId: string;
  patientId: string;
  dentistId: string;
  chairId?: string;
  /** เวลาท้องถิ่น (Asia/Bangkok) YYYY-MM-DDTHH:mm */
  start: string;
  durationMin: number;
  procedure: string;
  note?: string;
  status: AppointmentStatus;
  walkIn?: boolean;
  queueNo?: string;
  arrivedAt?: string;
  calledAt?: string;
  finishedAt?: string;
  createdBy: string;
  createdAt: string;
  updatedAt: string;
  /** ส่ง LINE เตือนนัดแล้ว (หรือส่งยืนยัน/เลื่อนนัดภายใน 1 วันก่อนนัด ซึ่งนับเป็นการเตือนแล้ว) */
  lineRemindedAt?: string;
}

/** LINE OA ของคลินิก (Messaging API) — แยกตารางเพื่อไม่ให้ token ติดไปกับข้อมูลคลินิก */
export interface LineChannel {
  clinicId: string;
  channelSecret: string;
  /** Channel access token (เข้ารหัสด้วย encryptSecret) */
  accessToken: string;
  botUserId?: string;
  basicId?: string;
  displayName?: string;
  pictureUrl?: string;
  /** เวลาส่งเตือนนัดของวันพรุ่งนี้ HH:mm (เวลาไทย) */
  reminderTime: string;
  notify: { reminder: boolean; confirm: boolean; change: boolean; receipt: boolean };
  updatedAt: string;
  updatedBy: string;
}

/** เวรของทันตแพทย์ 1 ช่วงในวันหนึ่ง (วันเดียวมีได้หลายช่วง เช่น เช้า/เย็น) — เวลาท้องถิ่น */
export interface DentistShift {
  id: string;
  clinicId: string;
  branchId: string;
  dentistId: string;
  /** YYYY-MM-DD */
  date: string;
  /** HH:mm */
  start: string;
  end: string;
  /** ห้อง/เก้าอี้ประจำเวร (ถ้ามี) */
  chairId?: string;
  note?: string;
  createdBy: string;
  createdAt: string;
  updatedAt: string;
}

// ---------- การเงิน (จำนวนเงินทั้งหมดเป็นสตางค์ จำนวนเต็ม — กันปัญหาทศนิยม) ----------

/** รายการหัตถการและราคาของคลินิก */
export interface ProcedureItem {
  id: string;
  clinicId: string;
  code: string;
  name: string;
  category: string;
  price: number; // สตางค์
  /** คำที่ใช้จับคู่กับหัตถการในผังฟัน/นัด เพื่อดึงเข้าบิลอัตโนมัติ */
  keywords: string[];
  /** ค่าวัสดุต่อครั้ง (สตางค์) หักก่อนคิด DF */
  materialCost?: number;
  /** วัสดุที่ตัดสต็อกเมื่อรับชำระ (ต่อ 1 หน่วยของรายการ) */
  materials?: { itemId: string; qty: number }[];
  /** ราคาเฉพาะสาขา (สตางค์) — ไม่มี = ใช้ price */
  branchPrices?: Record<string, number>;
  /** ต้องเสีย VAT 7% (ราคารวม VAT แล้ว) · ไม่มีค่า = ยกเว้น VAT (ค่ารักษาพยาบาล) — มีผลเมื่อคลินิกจด VAT */
  vat?: boolean;
  /** false = ปิดใช้งาน (ไม่ลบ เพราะเอกสารเก่ายังอ้างถึง) */
  active?: boolean;
}

/** ผู้ซื้อ/ผู้รับใบเสร็จ (เช่น บริษัทที่เบิกค่ารักษา) — ไม่มีค่า = ผู้ป่วย */
export interface InvoiceParty {
  name: string;
  address?: string;
  /** เลขประจำตัวผู้เสียภาษี 13 หลัก */
  taxId?: string;
  /** เลขสาขา 5 หลัก (ไม่มีค่า = สำนักงานใหญ่ เมื่อมี taxId) */
  branchNo?: string;
}

/** สรุป VAT ของใบกำกับภาษี (สตางค์) — คำนวณตอนรับชำระ ราคารวม VAT แล้ว */
export interface InvoiceVat {
  rate: number;
  /** ยอดรายการที่ต้องเสีย VAT (รวม VAT) */
  taxable: number;
  /** มูลค่าก่อน VAT */
  base: number;
  /** ภาษีมูลค่าเพิ่ม */
  amount: number;
  /** ยอดรายการที่ยกเว้น VAT */
  exempt: number;
}

export interface InvoiceItem {
  id: string;
  procedureId?: string;
  name: string;
  teeth: number[];
  qty: number;
  unitPrice: number; // สตางค์
  discount: number; // สตางค์ (ทั้งบรรทัด)
  dentistId?: string;
  /** มาจากรายการในแผนการรักษา (กันออกบิลซ้ำ + แสดงสถานะการเงินในแผน) */
  planItemId?: string;
  /** รายการนี้ต้องเสีย VAT (ตั้งตอนรับชำระ จากหัตถการ หรือที่เคาน์เตอร์ติ๊กสำหรับรายการพิมพ์เอง) */
  vat?: boolean;
}

/** deposit = ตัดจากมัดจำคงเหลือของผู้ป่วย */
export type PaymentMethod = "cash" | "transfer" | "card" | "deposit";
export interface EdcTerminal {
  id: string;
  /** สาขาที่ตั้งเครื่อง (ไม่มีค่า = สาขาหลัก) */
  branchId?: string;
  /** ชื่อที่เคาน์เตอร์เห็น เช่น "KBank เคาน์เตอร์ 1" */
  name: string;
  bank: string;
  /** Terminal ID บนสลิป (ถ้ามี) */
  tid?: string;
  /** ค่าธรรมเนียม (MDR) หน่วย 0.01% เช่น 160 = 1.60% */
  mdrCredit: number;
  mdrDebit: number;
  active?: boolean;
}

export type CardBrand = "visa" | "mastercard" | "jcb" | "unionpay" | "amex" | "thai" | "other";
export type CardType = "credit" | "debit";

/** รายละเอียดการรูดบัตร (จากสลิป EDC) */
export interface CardInfo {
  terminalId?: string;
  brand: CardBrand;
  type: CardType;
  last4: string;
  /** Approval code บนสลิป */
  approval: string;
  /** ค่าธรรมเนียมที่ธนาคารหัก (สตางค์) ณ วันรับชำระ — ไม่กระทบยอดบิล */
  fee: number;
}

export interface Payment {
  method: PaymentMethod;
  amount: number; // สตางค์ ที่ตัดยอดบิล
  /** เงินสดที่รับมา (คำนวณเงินทอน) */
  received?: number;
  /** เลขอ้างอิงการโอน (บัตรรุ่นเก่า: 4 หลักท้าย) */
  ref?: string;
  card?: CardInfo;
}

/** ยอดบัตรต่อเครื่อง EDC ตอนปิดยอด: ระบบ vs สลิป settlement */
export interface CardSettlement {
  /** ไม่มี = รูดโดยไม่ระบุเครื่อง (ข้อมูลเก่า / คลินิกยังไม่ตั้งเครื่อง) */
  terminalId?: string;
  name: string;
  count: number;
  expected: number;
  settled: number;
  fee: number;
}

/** บิล 1 ใบต่อ 1 visit · draft → paid (ออกเลขใบเสร็จ) → void (เฉพาะเจ้าของ ก่อนปิดยอด) */
export interface Invoice {
  id: string;
  clinicId: string;
  branchId: string;
  patientId: string;
  /** service = ค่ารักษา · deposit = รับมัดจำ (ไม่นับเป็นรายได้) · installment = ค่างวดผ่อน */
  kind?: "service" | "deposit" | "installment";
  planId?: string;
  installmentNo?: number;
  appointmentId?: string;
  status: "draft" | "paid" | "void";
  items: InvoiceItem[];
  payments: Payment[];
  total: number;
  receiptNo?: string;
  paidAt?: string;
  paidBy?: string;
  voidReason?: string;
  voidedAt?: string;
  voidedBy?: string;
  /** ปิดยอดรอบไหน (หลังปิดยอดแล้วยกเลิกใบเสร็จไม่ได้) */
  closeId?: string;
  /** ออกแทนใบที่ถูกยกเลิก */
  replaces?: string;
  /** ออกใบเสร็จในนาม (ไม่มีค่า = ผู้ป่วย) · แก้ได้เฉพาะตอนเป็นร่าง — ใบที่ออกแล้วต้องยกเลิกแล้วออกใหม่ */
  buyer?: InvoiceParty;
  /** เลขที่ใบกำกับภาษี TX{ปี พ.ศ. 2 หลัก}{เดือน}-{ลำดับ} (เฉพาะคลินิกจด VAT และบิลมีรายการ VAT) */
  taxInvoiceNo?: string;
  vat?: InvoiceVat;
  /** ผู้ขาย ณ วันที่ออกใบกำกับภาษี (แก้ข้อมูลคลินิกทีหลังไม่กระทบ) */
  seller?: InvoiceParty;
  createdBy: string;
  createdAt: string;
  updatedAt: string;
}

/** ปิดยอด (ปิดกะ) — รวมใบเสร็จที่ยังไม่ถูกปิดยอดทั้งหมด */
export interface DayClose {
  id: string;
  clinicId: string;
  branchId: string;
  closedAt: string;
  closedBy: string;
  receiptCount: number;
  voidCount: number;
  total: number;
  byMethod: Partial<Record<PaymentMethod, number>> & { cash: number; transfer: number };
  /** เงินทอนตั้งต้นในลิ้นชัก */
  float: number;
  cashCounted: number;
  /** นับได้ − (เงินทอนตั้งต้น + รับเงินสด) */
  diff: number;
  /** กระทบยอดบัตรกับสลิป settlement ของแต่ละเครื่อง */
  cardSettlements?: CardSettlement[];
  /** รวม (settled − expected) ทุกเครื่อง */
  cardDiff?: number;
  note?: string;
}

// ---------- E-Consent ----------
export interface ConsentCheck {
  id: string;
  label: string;
  required: boolean;
}

export interface ConsentTemplate {
  id: string;
  clinicId: string;
  title: string;
  /** ย่อหน้า ใส่ตัวแปร {patient} {procedure} {teeth} {dentist} {clinic} ได้ */
  body: string[];
  checks: ConsentCheck[];
  /** false = ปิดใช้งาน (ไม่ลบ เพราะเอกสารที่ออกไปแล้วอ้างถึง) */
  active?: boolean;
  updatedAt?: string;
  updatedBy?: string;
}

/** เอกสารยินยอม: เก็บข้อความที่ผู้ป่วยเห็นจริงไว้ทั้งชุด (snapshot) แก้เทมเพลตภายหลังไม่กระทบฉบับที่เซ็นแล้ว */
export interface Consent {
  id: string;
  clinicId: string;
  patientId: string;
  templateId: string;
  title: string;
  procedure: string;
  teeth: number[];
  dentistId: string;
  body: string[];
  checks: ConsentCheck[];
  status: "pending" | "signed" | "cancelled";
  createdBy: string;
  createdAt: string;
  accepted?: Record<string, boolean>;
  signerName?: string;
  signerRelation?: "self" | "parent" | "guardian";
  /** PNG data URL */
  signature?: string;
  signedAt?: string;
  /** SHA-256 ของเนื้อหา + การติ๊ก + ลายเซ็น + เวลา ใช้ตรวจว่าเอกสารไม่ถูกแก้ */
  hash?: string;
}

// ---------- Phase 2–3 ----------

/** กฎค่ามือหมอต่อทันตแพทย์ */
export interface DfRule {
  clinicId: string;
  dentistId: string;
  defaultPercent: number;
  /** % ตามหมวดหัตถการ (ProcedureItem.category) */
  byCategory: Record<string, number>;
  /** ประกันรายได้ขั้นต่ำต่อวันที่เข้าเวร (สตางค์) 0 = ไม่มี */
  dailyMinimum: number;
  /** ภาษีหัก ณ ที่จ่าย หน่วย 0.01% (300 = 3%) · ไม่มีค่า = ค่าเริ่มต้น (ทันตแพทย์ 3% · เจ้าของ 0%) */
  whtRate?: number;
  /** แบบยื่น: ภ.ง.ด.3 (บุคคลธรรมดา) / ภ.ง.ด.53 (นิติบุคคล) */
  whtForm?: WhtForm;
  updatedAt: string;
  updatedBy: string;
}

/** บัญชีรับค่ามือหมอ (เจ้าของเห็นทุกคน · หมอเห็น/แก้ของตัวเอง) — แยกจาก User เพื่อไม่ให้หลุดไปกับ API อื่น */
export interface PayeeAccount {
  clinicId: string;
  dentistId: string;
  bank?: string;
  /** เลขบัญชี (ตัวเลขล้วน) */
  accountNo?: string;
  accountName?: string;
  /** พร้อมเพย์: เบอร์มือถือ 10 หลัก / เลขบัตรประชาชน 13 หลัก / e-Wallet 15 หลัก */
  promptpay?: string;
  /** สำหรับหนังสือรับรองการหักภาษี (50 ทวิ) */
  taxId?: string;
  address?: string;
  updatedAt: string;
  updatedBy: string;
}
export type PayeeDetails = Pick<PayeeAccount, "bank" | "accountNo" | "accountName" | "promptpay">;

export type WhtForm = "pnd3" | "pnd53";
/** ผู้จ่าย/ผู้ถูกหักภาษีบนหนังสือรับรอง 50 ทวิ */
export interface WhtParty {
  name: string;
  taxId?: string;
  address?: string;
}

/** รายการในรอบ DF ที่ปิดแล้ว (เก็บตัวเลข ณ ตอนปิด) */
export interface DfPayoutLine {
  date: string;
  invoiceId: string;
  receiptNo?: string;
  itemId: string;
  patientId: string;
  patientName?: string;
  name: string;
  category: string;
  net: number;
  materialCost: number;
  labCost: number;
  base: number;
  percent: number;
  df: number;
}

/**
 * รอบจ่ายค่ามือหมอรายเดือน: ปิดรอบ = ล็อกตัวเลข (แก้กฎ/ค่าวัสดุ/ค่าแล็บทีหลังไม่กระทบ) → บันทึกจ่ายแล้ว
 * ปิดรอบได้เมื่อจบเดือนแล้ว และใบเสร็จทุกใบในเดือนนั้นถูกปิดยอดประจำวันแล้ว (ยกเลิกใบเสร็จไม่ได้อีก ตัวเลขจึงไม่เปลี่ยน)
 */
export interface DfPayout {
  id: string;
  clinicId: string;
  dentistId: string;
  /** YYYY-MM */
  month: string;
  status: "closed" | "paid";
  rule: Pick<DfRule, "defaultPercent" | "byCategory" | "dailyMinimum">;
  revenue: number;
  materialCost: number;
  labCost: number;
  df: number;
  topUp: number;
  total: number;
  days: { date: string; revenue: number; df: number; topUp: number }[];
  lines: DfPayoutLine[];
  closedAt: string;
  closedBy: string;
  /** YYYY-MM-DD */
  paidAt?: string;
  paidBy?: string;
  payMethod?: "cash" | "transfer";
  payRef?: string;
  /** บัญชีที่โอนเข้า ณ วันบันทึกจ่าย (แก้บัญชีทีหลังไม่กระทบ) */
  paidTo?: PayeeDetails;
  /** ภาษีหัก ณ ที่จ่าย (คิดตอนปิดรอบ) · ยอดโอนสุทธิ = total − amount */
  wht?: { rate: number; form: WhtForm; amount: number };
  /** หนังสือรับรองการหักภาษี ณ ที่จ่าย (ออกตอนบันทึกจ่าย) · ยกเลิกบันทึกจ่ายแล้วจ่ายใหม่ใช้เลขเดิม */
  whtCert?: { no: string; payer: WhtParty; payee: WhtParty };
  note?: string;
}

/** แผนผ่อนชำระ (จัดฟัน / รากเทียม) — ตารางงวดคำนวณจากค่าในแผน */
export interface InstallmentPlan {
  id: string;
  clinicId: string;
  patientId: string;
  dentistId: string;
  procedureId?: string;
  title: string;
  total: number;
  downPayment: number;
  count: number;
  /** วันครบกำหนดงวดแรก YYYY-MM-DD งวดถัดไป +1 เดือน */
  firstDue: string;
  /** ผ่อนค่ารักษาของแผนการรักษานี้ → บันทึก "ทำเสร็จ" ในแผนไม่ออกบิลซ้ำ (ค่าตั้งต้น) */
  treatmentPlanId?: string;
  status: "active" | "completed" | "cancelled";
  note?: string;
  createdBy: string;
  createdAt: string;
}

/** รายการในแผนการรักษา · ราคาเป็นสตางค์ */
export interface TreatmentPlanItem {
  id: string;
  procedureId?: string;
  name: string;
  teeth: number[];
  /** ทำในครั้งที่ (visit) 1, 2, 3 … */
  visit: number;
  qty: number;
  unitPrice: number;
  discount: number;
  status: "planned" | "done";
  doneAt?: string;
  doneBy?: string;
}

/**
 * แผนการรักษา + ใบเสนอราคา
 * draft (แก้ได้) → accepted (ผู้ป่วยเซ็นรับ — ล็อกรายการและราคา เหลือแค่บันทึกว่าทำแล้ว) → completed (ทำครบ)
 * draft/accepted → cancelled · แก้แผนที่เซ็นแล้ว = สร้างฉบับแก้ไข (replaces) เซ็นฉบับใหม่แล้วฉบับเดิมถูกยกเลิก
 */
export interface TreatmentPlan {
  id: string;
  clinicId: string;
  patientId: string;
  dentistId: string;
  /** เลขใบเสนอราคา QT{ปี พ.ศ. 2 หลัก}{เดือน}-{ลำดับ} */
  quoteNo: string;
  title: string;
  status: "draft" | "accepted" | "completed" | "cancelled";
  items: TreatmentPlanItem[];
  total: number;
  /** ใบเสนอราคายืนราคาถึง YYYY-MM-DD (หลังจากนั้นเซ็นรับไม่ได้ ต้องออกฉบับใหม่) */
  validUntil: string;
  note?: string;
  /** ฉบับแก้ไขของแผนไหน */
  replaces?: string;
  createdBy: string;
  createdAt: string;
  updatedAt: string;
  /** kiosk = ผู้ป่วยเซ็นบนแท็บเล็ต · paper = เซ็นบนใบเสนอราคาที่พิมพ์ (เจ้าหน้าที่ยืนยัน) */
  acceptedVia?: "kiosk" | "paper";
  acceptedAt?: string;
  acceptedBy?: string;
  signerName?: string;
  signerRelation?: "self" | "parent" | "guardian";
  /** PNG data URL */
  signature?: string;
  /** SHA-256 ของรายการ/ราคา ณ ตอนเซ็น + ลายเซ็น ใช้ตรวจว่าไม่ถูกแก้ */
  hash?: string;
  cancelReason?: string;
  cancelledAt?: string;
  cancelledBy?: string;
}

export interface Lab {
  id: string;
  clinicId: string;
  name: string;
  phone?: string;
  /** false = ปิดใช้งาน (ไม่ลบ เพราะเอกสารเก่ายังอ้างถึง) */
  active?: boolean;
}

export type LabStatus = "sent" | "received" | "fitted" | "remake" | "cancelled";
export interface LabCase {
  id: string;
  clinicId: string;
  branchId: string;
  patientId: string;
  dentistId: string;
  labId: string;
  work: string;
  teeth: number[];
  shade?: string;
  sentAt: string; // YYYY-MM-DD
  dueDate: string; // YYYY-MM-DD
  receivedAt?: string;
  fittedAt?: string;
  status: LabStatus;
  cost: number; // สตางค์
  /** ผูกกับรายการในบิล → หักค่าแล็บก่อนคิด DF */
  invoiceId?: string;
  invoiceItemId?: string;
  note?: string;
  createdBy: string;
  createdAt: string;
  updatedAt: string;
}

export interface StockLot {
  id: string;
  branchId: string;
  lot: string;
  expiry?: string; // YYYY-MM-DD
  qty: number;
}
export interface StockItem {
  id: string;
  clinicId: string;
  code: string;
  name: string;
  unit: string;
  category: string;
  reorderPoint: number;
  lots: StockLot[];
  /** false = ปิดใช้งาน (ไม่ลบ เพราะเอกสารเก่ายังอ้างถึง) */
  active?: boolean;
}
export interface StockMove {
  id: string;
  clinicId: string;
  branchId: string;
  itemId: string;
  type: "in" | "out" | "adjust";
  /** + เพิ่ม / − ลด */
  qty: number;
  lot?: string;
  reason: string;
  /** อ้างอิงบิล (ตัดตามหัตถการ) */
  ref?: string;
  /** ตัดไม่ครบเพราะของไม่พอ */
  shortage?: number;
  by: string;
  at: string;
}

/** ช่องทางรับภาพของ Local Bridge (ตั้งจากหน้าเว็บ เครื่องดึงไปใช้ตอน heartbeat) */
export interface BridgeConfig {
  /** โฟลเดอร์ที่โปรแกรมเครื่อง X-ray export ไฟล์ออกมา (DICOM / JPG / PNG / TIFF) */
  watchFolders: { path: string; modality: string }[];
  /** รับ DICOM ทางเครือข่าย (C-STORE) จากเครื่อง Panoramic / CBCT */
  dicom: { enabled: boolean; aeTitle: string; port: number };
}

/** สถานะที่เครื่องรายงานมา */
export interface BridgeInputStatus {
  kind: "folder" | "dicom";
  target: string;
  ok: boolean;
  error?: string;
  lastFileAt?: string;
}

/** Local Bridge: โปรแกรมที่ติดตั้งในคลินิก รับไฟล์จากเครื่อง X-ray แล้วส่งให้ API (API ส่งเข้า PACS) */
export interface Bridge {
  id: string;
  clinicId: string;
  branchId: string;
  name: string;
  device: string;
  /** SHA-256 ของ token ประจำเครื่อง (ว่าง = ยังไม่ได้จับคู่เครื่อง) */
  tokenHash?: string;
  /** รหัสจับคู่ 6 หลัก (SHA-256) ใช้ครั้งเดียว อายุ 15 นาที */
  pairingCodeHash?: string;
  pairingExpiresAt?: string;
  pairedAt?: string;
  hostname?: string;
  lastSeenAt?: string;
  version?: string;
  queue?: number;
  config?: BridgeConfig;
  inputs?: BridgeInputStatus[];
  lastError?: string;
  /** false = ปิดใช้งาน (เครื่องเลิกใช้) — token ใช้ไม่ได้ */
  active?: boolean;
}

/**
 * unmatched = รอเจ้าหน้าที่จับคู่ผู้ป่วย · matched = จับคู่แล้ว กำลังส่ง · retry = ส่งไม่สำเร็จชั่วคราว รอส่งซ้ำอัตโนมัติ
 * sent = อยู่ใน PACS แล้ว · failed = ส่งไม่ได้ (ต้องให้คนดู)
 */
export type BridgeFileStatus = "unmatched" | "matched" | "retry" | "sent" | "failed";
export interface BridgeFile {
  id: string;
  clinicId: string;
  bridgeId: string;
  fileName: string;
  modality: string;
  receivedAt: string;
  status: BridgeFileStatus;
  /** ชื่อ/ID ที่อ่านได้จากไฟล์ (ใช้ช่วยจับคู่) */
  patientHint?: string;
  patientId?: string;
  error?: string;
  attempts: number;
  matchedBy?: string;
  updatedAt: string;
  /** dicom = ไฟล์ DICOM · image = JPG/PNG/TIFF ที่ต้องแปลง */
  kind?: "dicom" | "image";
  /** folder = จากโฟลเดอร์ · dicom = รับทาง C-STORE */
  source?: "folder" | "dicom";
  sha256?: string;
  sizeBytes?: number;
  /** หลังส่งเข้า PACS */
  sopInstanceUid?: string;
  nextAttemptAt?: string;
}

export interface Db {
  branches: Branch[];
  clinics: Clinic[];
  users: User[];
  credentials: Credential[];
  passwordResets: PasswordReset[];
  signups: Signup[];
  patients: Patient[];
  charts: Record<string, Record<number, ToothRecord>>; // patientId -> tooth -> record
  imageLinks: Record<string, ImageLink>; // sopInstanceUid -> link
  notes: SoapNote[];
  chairs: Chair[];
  appointments: Appointment[];
  procedures: ProcedureItem[];
  invoices: Invoice[];
  closes: DayClose[];
  consentTemplates: ConsentTemplate[];
  consents: Consent[];
  shifts: DentistShift[];
  dfRules: DfRule[];
  payeeAccounts: PayeeAccount[];
  dfPayouts: DfPayout[];
  plans: InstallmentPlan[];
  treatmentPlans: TreatmentPlan[];
  labs: Lab[];
  labCases: LabCase[];
  stockItems: StockItem[];
  stockMoves: StockMove[];
  bridges: Bridge[];
  bridgeFiles: BridgeFile[];
  lineChannels: LineChannel[];
}

export const dicomPatientId = (clinic: Clinic, p: Patient) => p.pacsPatientId || `${clinic.code}-${p.hn}`;
