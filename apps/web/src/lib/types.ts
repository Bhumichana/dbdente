export type Role = "owner" | "dentist" | "receptionist" | "assistant";
export type Surface = "M" | "O" | "D" | "B" | "L";
export type ToothStatus = "existing" | "planned" | "completed";
export type FilmType = "PA" | "BW" | "PANO" | "CEPH" | "OTHER";

export interface User {
  id: string;
  clinicId: string;
  name: string;
  role: Role;
  clinicName?: string;
  username?: string;
  email?: string;
  mfaRequired?: boolean;
}

export interface Patient {
  id: string;
  hn: string;
  fullName: string;
  birthDate: string;
  sex: "M" | "F";
  phone?: string;
  allergies: string[];
  medicalAlerts: string[];
  dicomPatientId?: string;
  citizenId?: string;
  address?: string;
  emergencyContact?: { name: string; phone: string; relation?: string };
  /** ผูก LINE OA ของคลินิกแล้ว (รับแจ้งเตือนนัด/ใบเสร็จ) */
  lineUserId?: string;
  lineLinkedAt?: string;
}

export type ChairStatus = "available" | "preparing" | "in_use" | "maintenance";
export interface Chair {
  id: string;
  name: string;
  status: ChairStatus;
  updatedAt: string;
}

/** เวรทันตแพทย์ 1 ช่วง (เวลาท้องถิ่น) */
export interface Shift {
  id: string;
  dentistId: string;
  dentistName?: string;
  /** YYYY-MM-DD */
  date: string;
  /** HH:mm */
  start: string;
  end: string;
  chairId?: string;
  chairName?: string;
  note?: string;
}

export interface Dentist {
  id: string;
  name: string;
}

export type AppointmentStatus = "booked" | "arrived" | "in_room" | "awaiting_payment" | "done" | "cancelled" | "no_show";
export interface Appointment {
  id: string;
  patientId: string;
  dentistId: string;
  chairId?: string;
  /** เวลาไทย YYYY-MM-DDTHH:mm */
  start: string;
  end: string;
  durationMin: number;
  procedure: string;
  note?: string;
  status: AppointmentStatus;
  walkIn?: boolean;
  queueNo?: string;
  arrivedAt?: string;
  calledAt?: string;
  finishedAt?: string;
  patient?: Pick<Patient, "id" | "hn" | "fullName" | "allergies" | "medicalAlerts">;
  dentistName?: string;
  chairName?: string;
  /** แนบมาเฉพาะเจ้าของ/เคาน์เตอร์ */
  invoice?: { id: string; status: InvoiceStatus; total: number; receiptNo?: string };
}

export const APPT_STATUS: Record<AppointmentStatus, { label: string; tone: "neutral" | "navy" | "warning" | "success" | "danger" }> = {
  booked: { label: "นัดไว้", tone: "neutral" },
  arrived: { label: "มาถึงแล้ว", tone: "warning" },
  in_room: { label: "ในห้องตรวจ", tone: "navy" },
  awaiting_payment: { label: "รอชำระเงิน", tone: "warning" },
  done: { label: "เสร็จแล้ว", tone: "success" },
  cancelled: { label: "ยกเลิก", tone: "neutral" },
  no_show: { label: "ไม่มาตามนัด", tone: "danger" },
};

export const CHAIR_STATUS: Record<ChairStatus, { label: string; dot: string }> = {
  available: { label: "ว่าง", dot: "bg-success" },
  preparing: { label: "กำลังเตรียมห้อง", dot: "bg-warning" },
  in_use: { label: "กำลังรักษา", dot: "bg-navy-600" },
  maintenance: { label: "ปิดซ่อม", dot: "bg-ink-400" },
};

export interface ToothRecord {
  tooth: number;
  surfaces: Partial<Record<Surface, ToothStatus>>;
  whole?: ToothStatus | "missing";
  procedure?: string;
  note?: string;
  updatedAt?: string;
}

export interface XrayImage {
  studyInstanceUid: string;
  seriesInstanceUid: string;
  sopInstanceUid: string;
  modality: string;
  studyDate: string;
  seriesDescription: string;
  rows: number;
  columns: number;
  filmType: FilmType;
  teeth: number[];
}

export interface AuditEntry {
  at: string;
  action: string;
  userName?: string;
  patientName?: string;
  target?: string;
  ip?: string;
}

export interface SoapNote {
  id: string;
  patientId: string;
  visitDate: string; // YYYY-MM-DD
  subjective: string;
  objective: string;
  assessment: string;
  plan: string;
  teeth: number[];
  authorId: string;
  authorName?: string;
  createdAt: string;
  updatedAt: string;
  signedAt?: string;
}

export const ROLE_LABEL: Record<Role, string> = {
  owner: "เจ้าของคลินิก",
  dentist: "ทันตแพทย์",
  receptionist: "เคาน์เตอร์/การเงิน",
  assistant: "ผู้ช่วยทันตแพทย์",
};

export const FILM_LABEL: Record<FilmType, string> = {
  PA: "PA",
  BW: "Bitewing",
  PANO: "Panoramic",
  CEPH: "Ceph",
  OTHER: "อื่น ๆ",
};

// ---------- การเงิน (จำนวนเงินเป็นสตางค์) ----------
export interface ProcedureItem {
  id: string;
  code: string;
  name: string;
  category: string;
  price: number;
  vat?: boolean;
}

export interface InvoiceItem {
  id: string;
  procedureId?: string;
  name: string;
  teeth: number[];
  qty: number;
  unitPrice: number;
  discount: number;
  dentistId?: string;
  dentistName?: string;
  /** มาจากรายการในแผนการรักษา */
  planItemId?: string;
  /** รายการนี้มี VAT (ร่าง: ตามหัตถการปัจจุบัน · ใบที่ออกแล้ว: ค่าที่บันทึกไว้) */
  vat?: boolean;
}

/** ผู้ซื้อ/ผู้ขายบนใบเสร็จ-ใบกำกับภาษี */
export interface InvoiceParty {
  name: string;
  address?: string;
  taxId?: string;
  branchNo?: string;
}
export interface InvoiceVat {
  rate: number;
  taxable: number;
  base: number;
  amount: number;
  exempt: number;
}
/** "สำนักงานใหญ่" / "สาขาที่ 00001" */
export const branchLabel = (branchNo?: string) => (branchNo ? `สาขาที่ ${branchNo}` : "สำนักงานใหญ่");

export type PaymentMethod = "cash" | "transfer" | "card" | "deposit";
export type CardBrand = "visa" | "mastercard" | "jcb" | "unionpay" | "amex" | "thai" | "other";
export type CardType = "credit" | "debit";
export const CARD_BRAND: Record<CardBrand, string> = {
  visa: "Visa",
  mastercard: "Mastercard",
  jcb: "JCB",
  unionpay: "UnionPay",
  amex: "Amex",
  thai: "บัตรเดบิตไทย (TPN)",
  other: "อื่น ๆ",
};
export const CARD_TYPE: Record<CardType, string> = { credit: "เครดิต", debit: "เดบิต" };
export interface CardInfo {
  terminalId?: string;
  brand: CardBrand;
  type: CardType;
  last4: string;
  approval: string;
  fee: number;
}
export interface Payment {
  method: PaymentMethod;
  amount: number;
  received?: number;
  ref?: string;
  card?: CardInfo;
}
/** เครื่องรูดบัตร · mdr หน่วย 0.01% (160 = 1.60%) */
export interface EdcTerminal {
  id: string;
  name: string;
  bank: string;
  tid?: string;
  mdrCredit: number;
  mdrDebit: number;
  /** สาขาที่ตั้งเครื่อง (ไม่ระบุ = สาขาหลัก) */
  branchId?: string;
  active?: boolean;
}
/** "Visa เครดิต ••4242 · อนุมัติ A1B2C3 · KBank 1" */
export function cardText(c: CardInfo, terminals?: Pick<EdcTerminal, "id" | "name">[]) {
  const t = terminals?.find((x) => x.id === c.terminalId)?.name;
  return `${CARD_BRAND[c.brand]} ${CARD_TYPE[c.type]} ••${c.last4} · อนุมัติ ${c.approval}${t ? ` · ${t}` : ""}`;
}
export interface CardSettlement {
  terminalId?: string;
  name: string;
  count: number;
  expected: number;
  settled: number;
  fee: number;
}
export interface CardReport {
  /** "all" = ทุกสาขา */
  branchId?: string;
  month: string;
  rows: {
    invoiceId: string;
    paidAt: string;
    receiptNo?: string;
    terminalId?: string;
    terminalName: string;
    brand?: CardBrand;
    type?: CardType;
    last4?: string;
    approval?: string;
    amount: number;
    fee: number;
  }[];
  terminals: { terminalId?: string; name: string; count: number; amount: number; fee: number; net: number; credit: number; debit: number }[];
  totals: { count: number; amount: number; fee: number; net: number };
}
export const PAYMENT_METHOD: Record<PaymentMethod, string> = { cash: "เงินสด", transfer: "โอน / PromptPay", card: "บัตรเครดิต/เดบิต", deposit: "ตัดมัดจำ" };
export type InvoiceKind = "service" | "deposit" | "installment";

export type InvoiceStatus = "draft" | "paid" | "void";
export const INVOICE_STATUS: Record<InvoiceStatus, { label: string; tone: "warning" | "success" | "neutral" }> = {
  draft: { label: "รอชำระ", tone: "warning" },
  paid: { label: "ชำระแล้ว", tone: "success" },
  void: { label: "ยกเลิก", tone: "neutral" },
};

export interface InvoiceSummary {
  id: string;
  status: InvoiceStatus;
  kind: InvoiceKind;
  total: number;
  receiptNo?: string;
  taxInvoiceNo?: string;
  buyerName?: string;
  paidAt?: string;
  createdAt: string;
  closed: boolean;
  methods: PaymentMethod[];
  patient?: Pick<Patient, "id" | "hn" | "fullName" | "allergies">;
  queueNo?: string;
  visitDate: string;
  procedure?: string;
  dentistName?: string;
}

export interface Invoice extends InvoiceSummary {
  patientId: string;
  appointmentId?: string;
  items: InvoiceItem[];
  payments: Payment[];
  paidByName?: string;
  voidReason?: string;
  voidedAt?: string;
  voidedByName?: string;
  replaces?: string;
  buyer?: InvoiceParty;
  vat?: InvoiceVat;
  seller?: InvoiceParty;
  patientAddress?: string;
  clinic?: {
    name: string;
    address?: string;
    taxId?: string;
    phone?: string;
    branchNo?: string;
    vatRegistered?: boolean;
    edcTerminals?: Pick<EdcTerminal, "id" | "name" | "bank" | "active">[];
  };
}

export interface SalesTaxRow {
  id: string;
  date: string;
  taxInvoiceNo: string;
  receiptNo?: string;
  buyerName: string;
  buyerTaxId?: string;
  buyerBranchNo?: string;
  status: InvoiceStatus;
  base: number;
  vat: number;
  exempt: number;
  total: number;
}
export interface SalesTaxReport {
  /** "all" = ทุกสาขา */
  branchId?: string;
  month: string;
  vatRegistered: boolean;
  seller: InvoiceParty;
  rows: SalesTaxRow[];
  totals: { base: number; vat: number; exempt: number; total: number; count: number; voided: number };
}

export interface DayClose {
  id: string;
  closedAt: string;
  closedByName?: string;
  receiptCount: number;
  voidCount: number;
  total: number;
  byMethod: Partial<Record<PaymentMethod, number>> & { cash: number; transfer: number };
  float: number;
  cashCounted: number;
  diff: number;
  cardSettlements?: CardSettlement[];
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
  title: string;
  body: string[];
  checks: ConsentCheck[];
  active?: boolean;
}
/** เทมเพลตในหน้าตั้งค่า (มีจำนวนเอกสารที่ออกไปแล้ว) */
export interface SettingsConsentTemplate extends ConsentTemplate {
  used: number;
  updatedAt?: string;
  updatedByName?: string;
}
export type ConsentStatus = "pending" | "signed" | "cancelled";
export const CONSENT_STATUS: Record<ConsentStatus, { label: string; tone: "warning" | "success" | "neutral" }> = {
  pending: { label: "รอเซ็น", tone: "warning" },
  signed: { label: "เซ็นแล้ว", tone: "success" },
  cancelled: { label: "ยกเลิก", tone: "neutral" },
};
export interface Consent {
  id: string;
  patientId: string;
  title: string;
  procedure: string;
  teeth: number[];
  body: string[];
  checks: ConsentCheck[];
  status: ConsentStatus;
  createdAt: string;
  createdByName?: string;
  dentistName?: string;
  clinicName?: string;
  patient?: Pick<Patient, "id" | "hn" | "fullName" | "birthDate">;
  accepted?: Record<string, boolean>;
  signerName?: string;
  signerRelation?: "self" | "parent" | "guardian";
  signature?: string;
  signedAt?: string;
  hash?: string;
  verified?: boolean;
}
export const SIGNER_RELATION = { self: "ผู้รับการรักษา", parent: "บิดา/มารดา", guardian: "ผู้ปกครองตามกฎหมาย" } as const;

// ---------- แผนการรักษา / ใบเสนอราคา ----------
export type TreatmentPlanStatus = "draft" | "accepted" | "completed" | "cancelled";
export const TREATMENT_STATUS: Record<TreatmentPlanStatus, { label: string; tone: "warning" | "navy" | "success" | "neutral" }> = {
  draft: { label: "ร่าง · รอผู้ป่วยตกลง", tone: "warning" },
  accepted: { label: "ผู้ป่วยตกลงแล้ว", tone: "navy" },
  completed: { label: "รักษาครบแล้ว", tone: "success" },
  cancelled: { label: "ยกเลิก", tone: "neutral" },
};
export interface TreatmentPlanItem {
  id: string;
  procedureId?: string;
  name: string;
  teeth: number[];
  visit: number;
  qty: number;
  unitPrice: number;
  discount: number;
  status: "planned" | "done";
  doneAt?: string;
  doneByName?: string;
  total?: number;
  billing?: { invoiceId: string; status: InvoiceStatus; receiptNo?: string };
}
export interface TreatmentPlan {
  id: string;
  patientId: string;
  dentistId: string;
  dentistName?: string;
  quoteNo: string;
  title: string;
  status: TreatmentPlanStatus;
  items: TreatmentPlanItem[];
  total: number;
  validUntil: string;
  note?: string;
  replaces?: string;
  replacesQuoteNo?: string;
  replacedBy?: string;
  createdAt: string;
  updatedAt: string;
  createdByName?: string;
  acceptedVia?: "kiosk" | "paper";
  acceptedAt?: string;
  acceptedByName?: string;
  signerName?: string;
  signerRelation?: "self" | "parent" | "guardian";
  signature?: string;
  hasSignature?: boolean;
  hash?: string;
  verified?: boolean;
  cancelReason?: string;
  cancelledAt?: string;
  cancelledByName?: string;
  /** แผนผ่อนที่ผูกอยู่ (ยังไม่ยกเลิก) */
  installment?: { id: string; title: string; total: number; count: number; status: "active" | "completed" | "cancelled" };
  doneTotal: number;
  doneCount: number;
  paidTotal: number;
  expired: boolean;
  patient?: Pick<Patient, "id" | "hn" | "fullName" | "birthDate" | "phone">;
  clinic?: { name: string; address?: string; taxId?: string; phone?: string };
}

// ---------- Phase 2–3 ----------
export type PlanRowStatus = "paid" | "billed" | "overdue" | "due" | "upcoming";
export interface PlanRow {
  no: number;
  due: string;
  amount: number;
  status: PlanRowStatus;
  invoiceId?: string;
  receiptNo?: string;
  paidAt?: string;
}
export interface InstallmentPlan {
  id: string;
  patientId: string;
  dentistId: string;
  procedureId?: string;
  title: string;
  total: number;
  downPayment: number;
  count: number;
  firstDue: string;
  status: "active" | "completed" | "cancelled";
  note?: string;
  treatmentPlanId?: string;
  treatmentQuoteNo?: string;
  createdAt: string;
  patient?: Pick<Patient, "id" | "hn" | "fullName" | "phone">;
  dentistName?: string;
  rows: PlanRow[];
  paid: number;
  paidCount: number;
  overdue: PlanRow[];
  next?: PlanRow;
}
export const PLAN_ROW: Record<PlanRowStatus, { label: string; tone: "success" | "navy" | "danger" | "warning" | "neutral" }> = {
  paid: { label: "ชำระแล้ว", tone: "success" },
  billed: { label: "ออกบิลแล้ว", tone: "navy" },
  overdue: { label: "ค้างชำระ", tone: "danger" },
  due: { label: "ครบกำหนดวันนี้", tone: "warning" },
  upcoming: { label: "ยังไม่ถึงกำหนด", tone: "neutral" },
};

export interface DfRule {
  dentistId: string;
  name?: string;
  defaultPercent: number;
  byCategory: Record<string, number>;
  dailyMinimum: number;
  updatedAt: string;
  role?: Role;
  /** ภาษีหัก ณ ที่จ่าย (%) ที่ใช้จริง (รวมค่าเริ่มต้น) */
  whtPercent?: number;
  whtForm?: WhtForm;
}
export type WhtForm = "pnd3" | "pnd53";
export const WHT_FORM: Record<WhtForm, string> = { pnd3: "ภ.ง.ด.3", pnd53: "ภ.ง.ด.53" };
export interface DfWht {
  /** หน่วย 0.01% */
  rate: number;
  form: WhtForm;
  amount: number;
}
export interface WhtParty {
  name: string;
  taxId?: string;
  address?: string;
}
export interface WhtReport {
  month: string;
  payer: WhtParty;
  rows: { payoutId: string; certNo: string; form: WhtForm; month: string; paidAt: string; payee: WhtParty; income: number; rate: number; tax: number }[];
  totals: Record<WhtForm, { count: number; income: number; tax: number }>;
}
export interface DfLine {
  date: string;
  invoiceId: string;
  receiptNo?: string;
  itemId: string;
  patientName?: string;
  category: string;
  name: string;
  net: number;
  materialCost: number;
  labCost: number;
  base: number;
  percent: number;
  df: number;
}
export interface DfSummary {
  dentistId: string;
  name?: string;
  rule: DfRule;
  revenue: number;
  materialCost: number;
  labCost: number;
  df: number;
  topUp: number;
  total: number;
  /** ภาษีหัก ณ ที่จ่าย · net = ยอดโอนสุทธิ */
  wht?: DfWht;
  net?: number;
  days: { date: string; revenue: number; df: number; topUp: number }[];
  lines?: DfLine[];
  /** null = ยังไม่ปิดรอบ (ตัวเลขคำนวณสด) */
  payout?: DfPayoutMeta | null;
}

export type DfPayMethod = "cash" | "transfer";
export const DF_PAY_METHOD: Record<DfPayMethod, string> = { cash: "เงินสด", transfer: "โอนเงิน" };
export interface DfPayoutMeta {
  id: string;
  status: "closed" | "paid";
  closedAt: string;
  closedByName?: string;
  paidAt?: string;
  payMethod?: DfPayMethod;
  payRef?: string;
  paidByName?: string;
}
/** สถานะการปิดรอบของเดือน (เจ้าของ) */
export interface DfPeriod {
  month: string;
  canClose: boolean;
  reason?: string;
  unclosedReceipts: number;
  pending: number;
  closed: number;
  paid: number;
}
/** รอบจ่ายที่ปิดแล้ว (ใบสรุปค่ามือหมอ) */
export interface DfPayout extends Omit<DfSummary, "payout"> {
  id: string;
  month: string;
  status: "closed" | "paid";
  closedAt: string;
  closedByName?: string;
  paidAt?: string;
  paidByName?: string;
  payMethod?: DfPayMethod;
  payRef?: string;
  note?: string;
  /** บัญชีที่โอนเข้า ณ วันบันทึกจ่าย */
  paidTo?: PayeeDetails;
  whtCert?: { no: string; payer: WhtParty; payee: WhtParty };
  clinic?: { name: string; address?: string; taxId?: string; phone?: string };
  /** บัญชีปัจจุบันของทันตแพทย์ */
  account?: PayeeDetails;
  accountUpdatedAt?: string;
  accountSelfEdited?: boolean;
}

/** บัญชีรับค่ามือหมอ */
export interface PayeeDetails {
  bank?: string;
  accountNo?: string;
  accountName?: string;
  /** เบอร์มือถือ 10 หลัก / เลขบัตรประชาชน 13 หลัก / e-Wallet 15 หลัก */
  promptpay?: string;
}
export interface PayeeAccount extends PayeeDetails {
  dentistId: string;
  taxId?: string;
  address?: string;
  name: string;
  updatedAt?: string;
  updatedByName?: string;
  selfEdited?: boolean;
}
/** 123-4-56789-0 (บัญชี 10 หลัก) · 081-234-5678 · 1-2345-67890-12-3 */
export function formatAccountNo(n: string) {
  return n.length === 10 ? `${n.slice(0, 3)}-${n.slice(3, 4)}-${n.slice(4, 9)}-${n.slice(9)}` : n;
}
export function formatPromptPay(n: string) {
  if (n.length === 10) return `${n.slice(0, 3)}-${n.slice(3, 6)}-${n.slice(6)}`;
  if (n.length === 13) return `${n[0]}-${n.slice(1, 5)}-${n.slice(5, 10)}-${n.slice(10, 12)}-${n[12]}`;
  return n;
}

export type LabStatus = "sent" | "received" | "fitted" | "remake" | "cancelled";
export const LAB_STATUS: Record<LabStatus, { label: string; tone: "navy" | "success" | "warning" | "neutral" }> = {
  sent: { label: "ส่งแล็บแล้ว", tone: "navy" },
  received: { label: "รับงานแล้ว รอใส่", tone: "warning" },
  fitted: { label: "ใส่ให้ผู้ป่วยแล้ว", tone: "success" },
  remake: { label: "ส่งแก้", tone: "warning" },
  cancelled: { label: "ยกเลิก", tone: "neutral" },
};
export interface Lab {
  id: string;
  name: string;
  phone?: string;
}
export interface LabCase {
  id: string;
  patientId: string;
  dentistId: string;
  labId: string;
  work: string;
  teeth: number[];
  shade?: string;
  sentAt: string;
  dueDate: string;
  receivedAt?: string;
  fittedAt?: string;
  status: LabStatus;
  cost: number;
  invoiceItemId?: string;
  note?: string;
  patient?: Pick<Patient, "id" | "hn" | "fullName">;
  dentistName?: string;
  labName?: string;
  linkedItem?: string;
  linkedReceipt?: string;
  overdue: boolean;
  dueSoon: boolean;
}

export interface StockLot {
  id: string;
  lot: string;
  expiry?: string;
  qty: number;
}
export interface StockItem {
  id: string;
  code: string;
  name: string;
  unit: string;
  category: string;
  reorderPoint: number;
  lots: StockLot[];
  onHand: number;
  low: boolean;
  expired: number;
  expiringSoon: number;
  nextExpiry?: string;
}
export interface StockMove {
  id: string;
  itemId: string;
  itemName?: string;
  type: "in" | "out" | "adjust";
  qty: number;
  lot?: string;
  reason: string;
  shortage?: number;
  byName?: string;
  at: string;
}

export interface BridgeConfig {
  watchFolders: { path: string; modality: string }[];
  dicom: { enabled: boolean; aeTitle: string; port: number };
}
export interface BridgeInput {
  kind: "folder" | "dicom";
  target: string;
  ok: boolean;
  error?: string;
  lastFileAt?: string;
}
export interface Bridge {
  id: string;
  name: string;
  device: string;
  lastSeenAt?: string;
  version?: string;
  queue?: number;
  online: boolean;
  sentToday: number;
  paired: boolean;
  pairingPending: boolean;
  pairingExpiresAt?: string;
  pairedAt?: string;
  hostname?: string;
  config: BridgeConfig;
  inputs?: BridgeInput[];
  lastError?: string;
  active?: boolean;
}
export type BridgeFileStatus = "unmatched" | "matched" | "retry" | "sent" | "failed";
export const BRIDGE_FILE: Record<BridgeFileStatus, { label: string; tone: "warning" | "navy" | "success" | "danger" }> = {
  unmatched: { label: "รอจับคู่ผู้ป่วย", tone: "warning" },
  matched: { label: "กำลังส่ง", tone: "navy" },
  retry: { label: "รอส่งซ้ำอัตโนมัติ", tone: "navy" },
  sent: { label: "อยู่ใน PACS แล้ว", tone: "success" },
  failed: { label: "ส่งไม่สำเร็จ", tone: "danger" },
};
/** ชนิดภาพ (DICOM Modality) ของแต่ละโฟลเดอร์ */
export const BRIDGE_MODALITY: Record<string, string> = {
  IO: "ฟิล์มในปาก (IO)",
  PX: "พานอรามิก (PX)",
  DX: "เซฟ / ดิจิทัล (DX)",
  CR: "CR",
  XC: "กล้องถ่ายภาพ (XC)",
  OT: "อื่น ๆ (OT)",
};
export interface BridgeFile {
  id: string;
  bridgeId: string;
  bridgeName?: string;
  fileName: string;
  modality: string;
  receivedAt: string;
  status: BridgeFileStatus;
  patientHint?: string;
  patient?: Pick<Patient, "id" | "hn" | "fullName">;
  error?: string;
  attempts: number;
  updatedAt: string;
  kind?: "dicom" | "image";
  source?: "folder" | "dicom";
  sizeBytes?: number;
  sopInstanceUid?: string;
  nextAttemptAt?: string;
}

export interface ReportSummary {
  from: string;
  to: string;
  scope: "clinic" | "self";
  branchId?: string;
  /** เจ้าของ + ทุกสาขา: รายได้แยกสาขา */
  byBranch?: { id: string; label: string; revenue: number }[];
  kpis: {
    revenue: number;
    prevRevenue: number;
    visits: number;
    avgPerVisit: number;
    newPatients: number;
    noShow: number;
    showRate: number | null;
  };
  byDay: { date: string; revenue: number }[];
  byDentist: { label: string; revenue: number }[];
  byCategory: { label: string; revenue: number }[];
  topProcedures: { label: string; revenue: number }[];
  watch?: { outstanding: number; deposits: number; labOverdue: number; stockLow: number };
}

// ---------- ตั้งค่าคลินิก (เจ้าของเท่านั้น) ----------
/** active: false = ปิดใช้งาน (ไม่แสดงในตัวเลือกของหน้าอื่น แต่เอกสารเก่ายังอ้างถึงได้) */
export interface SettingsClinic {
  id: string;
  code: string;
  name: string;
  address?: string;
  taxId?: string;
  phone?: string;
  vatRegistered?: boolean;
  branchNo?: string;
  edcTerminals?: EdcTerminal[];
  hasKioskPin: boolean;
}
export interface SettingsProcedure {
  id: string;
  code: string;
  name: string;
  category: string;
  price: number;
  keywords: string[];
  materialCost?: number;
  materials?: { itemId: string; qty: number }[];
  vat?: boolean;
  /** ราคาเฉพาะสาขา (สตางค์) — สาขาที่ไม่มีในนี้ใช้ราคากลาง */
  branchPrices?: Record<string, number>;
  active?: boolean;
}
export interface SettingsMaterial {
  id: string;
  code: string;
  name: string;
  unit: string;
  category: string;
  reorderPoint: number;
  onHand: number;
  active?: boolean;
}
export interface SettingsLab {
  id: string;
  name: string;
  phone?: string;
  openCases: number;
  active?: boolean;
}
export interface SettingsChair {
  id: string;
  branchId: string;
  name: string;
  status: ChairStatus;
  upcoming: number;
  active?: boolean;
}
export interface SettingsUser {
  id: string;
  name: string;
  role: Role;
  /** สาขาที่ทำงานได้ (ว่าง = สาขาหลัก · เจ้าของเห็นทุกสาขา) */
  branchIds?: string[];
  active?: boolean;
  username?: string;
  email?: string;
  mfaRequired?: boolean;
  hasPassword: boolean;
  mustChangePassword: boolean;
  mfaEnabled: boolean;
  /** บังคับ MFA (เจ้าของ หรือถูกสั่งบังคับ) */
  mfaEnforced: boolean;
  locked: boolean;
  lastLoginAt?: string;
  /** มีเฉพาะตอนสร้างผู้ใช้ / ตั้งรหัสชั่วคราว — แสดงครั้งเดียว */
  tempPassword?: string;
}
export interface SettingsData {
  clinic: SettingsClinic;
  procedures: SettingsProcedure[];
  materials: SettingsMaterial[];
  labs: SettingsLab[];
  chairs: SettingsChair[];
  users: SettingsUser[];
  branches: Branch[];
}
export interface Branch {
  id: string;
  name: string;
  /** รหัสในเลขเอกสาร (สาขาหลัก = ว่าง) */
  code: string;
  main?: boolean;
  address?: string;
  phone?: string;
  /** เลขสาขา 5 หลักตามทะเบียน ภ.พ.20 */
  branchNo?: string;
  active?: boolean;
  createdAt: string;
  /** จาก /api/settings/branches */
  chairs?: number;
  staff?: number;
}
