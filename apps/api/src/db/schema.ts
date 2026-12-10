/**
 * Schema PostgreSQL (Drizzle)
 *
 * ชื่อ property ของแต่ละตาราง = ชื่อฟิลด์ใน domain.ts ทุกตัว (ชื่อคอลัมน์จริงเป็น snake_case)
 * → แถวที่อ่านจาก DB ใช้เป็นออบเจกต์ domain ได้ตรง ๆ (ค่า null แปลงเป็น undefined ใน store)
 * มีการเช็กตอน compile ท้ายไฟล์ว่าทุกฟิลด์ใน domain มีคอลัมน์รองรับ
 *
 * ชนิดข้อมูล
 * - เงิน = สตางค์ (bigint, อ่านกลับเป็น number)
 * - เวลา ISO (createdAt ฯลฯ) = timestamptz อ่านกลับเป็นสตริง ISO แบบเดิม
 * - วันที่ YYYY-MM-DD = date · เวลานัดท้องถิ่น "YYYY-MM-DDTHH:mm" = text
 * - เอกสารยินยอมใช้ json (ไม่ใช่ jsonb) เพื่อเก็บลำดับคีย์ตามที่เซ็นจริง — hash ต้องคำนวณได้ค่าเดิม
 */
import { sql } from "drizzle-orm";
import {
  bigint,
  bigserial,
  boolean,
  customType,
  date,
  doublePrecision,
  index,
  integer,
  json,
  jsonb,
  pgSchema,
  pgTable,
  primaryKey,
  text,
  timestamp,
  uniqueIndex,
} from "drizzle-orm/pg-core";
import type * as D from "../domain.js";

/** timestamptz ↔ สตริง ISO 8601 (เช่น 2026-11-29T03:00:00.000Z) */
const isoTs = customType<{ data: string; driverData: string | Date }>({
  dataType: () => "timestamp(3) with time zone",
  toDriver: (v) => v,
  fromDriver: (v) => new Date(v).toISOString(),
});
const money = (name: string) => bigint(name, { mode: "number" });
const day = (name: string) => date(name, { mode: "string" });
/** ลำดับการเพิ่มแถว — store ใช้เรียงตอนโหลด ให้ลำดับในอาร์เรย์เหมือนเดิม (ไม่ใช่ฟิลด์ใน domain) */
const seq = () => bigserial("seq", { mode: "number" });

const clinicId = () =>
  text("clinic_id")
    .notNull()
    .references(() => clinics.id);
const patientId = () =>
  text("patient_id")
    .notNull()
    .references(() => patients.id);

export const clinics = pgTable("clinics", {
  seq: seq(),
  id: text("id").primaryKey(),
  code: text("code").notNull().unique(),
  name: text("name").notNull(),
  address: text("address"),
  vatRegistered: boolean("vat_registered"),
  branchNo: text("branch_no"),
  whtCertLast: text("wht_cert_last"),
  edcTerminals: jsonb("edc_terminals").$type<D.EdcTerminal[]>(),
  taxId: text("tax_id"),
  phone: text("phone"),
  kioskPinHash: text("kiosk_pin_hash"),
  status: text("status").$type<D.ClinicStatus>(),
  trialEndsAt: isoTs("trial_ends_at"),
  paidUntil: isoTs("paid_until"),
  createdAt: isoTs("created_at"),
  selfSignup: boolean("self_signup"),
  /** เลขรุ่นข้อมูลของคลินิก (store จัดการเอง) — บันทึกทุกครั้ง +1 · ไม่ตรง = อีกเครื่องแก้ไปก่อน */
  rev: integer("rev").notNull().default(0),
});

/** สาขาของคลินิก — 1 คลินิกมีสาขาหลัก (main) เสมอ */
export const branches = pgTable("branches", {
  seq: seq(),
  id: text("id").primaryKey(),
  clinicId: clinicId(),
  name: text("name").notNull(),
  code: text("code").notNull(),
  main: boolean("main"),
  address: text("address"),
  phone: text("phone"),
  branchNo: text("branch_no"),
  active: boolean("active"),
  createdAt: isoTs("created_at").notNull(),
}, (t) => [uniqueIndex().on(t.clinicId, t.code)]);

export const users = pgTable("users", {
  seq: seq(),
  id: text("id").primaryKey(),
  clinicId: clinicId(),
  name: text("name").notNull(),
  role: text("role").$type<D.Role>().notNull(),
  active: boolean("active"),
  username: text("username"),
  email: text("email"),
  mfaRequired: boolean("mfa_required"),
  branchIds: text("branch_ids").array(),
}, (t) => [uniqueIndex().on(t.clinicId, t.username)]);

export const credentials = pgTable("credentials", {
  seq: seq(),
  userId: text("user_id")
    .primaryKey()
    .references(() => users.id),
  clinicId: clinicId(),
  passwordHash: text("password_hash"),
  mustChangePassword: boolean("must_change_password"),
  passwordChangedAt: isoTs("password_changed_at"),
  mfaSecret: text("mfa_secret"),
  mfaPendingSecret: text("mfa_pending_secret"),
  mfaLastStep: bigint("mfa_last_step", { mode: "number" }),
  recoveryCodes: text("recovery_codes").array(),
  failedLogins: integer("failed_logins"),
  lockedUntil: isoTs("locked_until"),
  tokenVersion: integer("token_version").notNull(),
  lastLoginAt: isoTs("last_login_at"),
});

export const passwordResets = pgTable("password_resets", {
  seq: seq(),
  id: text("id").primaryKey(),
  clinicId: clinicId(),
  userId: text("user_id")
    .notNull()
    .references(() => users.id),
  tokenHash: text("token_hash").notNull().unique(),
  createdAt: isoTs("created_at").notNull(),
  expiresAt: isoTs("expires_at").notNull(),
  usedAt: isoTs("used_at"),
});

export const signups = pgTable("signups", {
  seq: seq(),
  id: text("id").primaryKey(),
  email: text("email").notNull(),
  clinicName: text("clinic_name").notNull(),
  ownerName: text("owner_name").notNull(),
  phone: text("phone"),
  username: text("username").notNull(),
  passwordHash: text("password_hash").notNull(),
  tokenHash: text("token_hash").notNull().unique(),
  createdAt: isoTs("created_at").notNull(),
  expiresAt: isoTs("expires_at").notNull(),
  acceptedTermsAt: isoTs("accepted_terms_at").notNull(),
  ip: text("ip"),
  usedAt: isoTs("used_at"),
  clinicId: text("clinic_id").references(() => clinics.id),
}, (t) => [index().on(t.email)]);

export const patients = pgTable("patients", {
  seq: seq(),
  id: text("id").primaryKey(),
  clinicId: clinicId(),
  hn: text("hn").notNull(),
  fullName: text("full_name").notNull(),
  birthDate: day("birth_date").notNull(),
  sex: text("sex").$type<D.Patient["sex"]>().notNull(),
  phone: text("phone"),
  allergies: text("allergies").array().notNull(),
  medicalAlerts: text("medical_alerts").array().notNull(),
  citizenId: text("citizen_id"),
  address: text("address"),
  emergencyContact: jsonb("emergency_contact").$type<D.Patient["emergencyContact"]>(),
  createdAt: isoTs("created_at"),
  pacsPatientId: text("pacs_patient_id"),
  lineUserId: text("line_user_id"),
  lineLinkedAt: isoTs("line_linked_at"),
}, (t) => [uniqueIndex().on(t.clinicId, t.hn)]);

/** ผังฟัน: 1 แถวต่อ 1 ซี่ที่มีข้อมูล (ใน domain คือ charts[patientId][tooth]) */
export const toothRecords = pgTable("tooth_records", {
  seq: seq(),
  patientId: patientId(),
  tooth: integer("tooth").notNull(),
  surfaces: jsonb("surfaces").$type<D.ToothRecord["surfaces"]>().notNull(),
  whole: text("whole").$type<D.ToothRecord["whole"]>(),
  procedure: text("procedure"),
  note: text("note"),
  updatedAt: isoTs("updated_at").notNull(),
  updatedBy: text("updated_by").notNull(),
}, (t) => [primaryKey({ columns: [t.patientId, t.tooth] })]);

export const imageLinks = pgTable("image_links", {
  seq: seq(),
  sopInstanceUid: text("sop_instance_uid").primaryKey(),
  patientId: patientId(),
  filmType: text("film_type").$type<D.FilmType>().notNull(),
  teeth: integer("teeth").array().notNull(),
}, (t) => [index().on(t.patientId)]);

export const notes = pgTable("soap_notes", {
  seq: seq(),
  id: text("id").primaryKey(),
  clinicId: clinicId(),
  patientId: patientId(),
  visitDate: day("visit_date").notNull(),
  subjective: text("subjective").notNull(),
  objective: text("objective").notNull(),
  assessment: text("assessment").notNull(),
  plan: text("plan").notNull(),
  teeth: integer("teeth").array().notNull(),
  authorId: text("author_id").notNull(),
  createdAt: isoTs("created_at").notNull(),
  updatedAt: isoTs("updated_at").notNull(),
  signedAt: isoTs("signed_at"),
}, (t) => [index().on(t.patientId)]);

export const chairs = pgTable("chairs", {
  seq: seq(),
  id: text("id").primaryKey(),
  clinicId: clinicId(),
  branchId: text("branch_id").notNull(),
  name: text("name").notNull(),
  status: text("status").$type<D.ChairStatus>().notNull(),
  updatedAt: isoTs("updated_at").notNull(),
  active: boolean("active"),
}, (t) => [index().on(t.clinicId)]);

export const appointments = pgTable("appointments", {
  seq: seq(),
  id: text("id").primaryKey(),
  clinicId: clinicId(),
  branchId: text("branch_id").notNull(),
  patientId: patientId(),
  dentistId: text("dentist_id").notNull(),
  chairId: text("chair_id"),
  /** เวลาท้องถิ่น Asia/Bangkok "YYYY-MM-DDTHH:mm" */
  start: text("start").notNull(),
  durationMin: integer("duration_min").notNull(),
  procedure: text("procedure").notNull(),
  note: text("note"),
  status: text("status").$type<D.AppointmentStatus>().notNull(),
  walkIn: boolean("walk_in"),
  queueNo: text("queue_no"),
  arrivedAt: isoTs("arrived_at"),
  calledAt: isoTs("called_at"),
  finishedAt: isoTs("finished_at"),
  createdBy: text("created_by").notNull(),
  createdAt: isoTs("created_at").notNull(),
  updatedAt: isoTs("updated_at").notNull(),
  lineRemindedAt: isoTs("line_reminded_at"),
}, (t) => [index().on(t.clinicId, t.start), index().on(t.patientId)]);

/** LINE OA ของคลินิก — 1 แถวต่อคลินิก */
export const lineChannels = pgTable("line_channels", {
  seq: seq(),
  clinicId: clinicId().primaryKey(),
  channelSecret: text("channel_secret").notNull(),
  accessToken: text("access_token").notNull(),
  botUserId: text("bot_user_id"),
  basicId: text("basic_id"),
  displayName: text("display_name"),
  pictureUrl: text("picture_url"),
  reminderTime: text("reminder_time").notNull(),
  notify: jsonb("notify").$type<D.LineChannel["notify"]>().notNull(),
  updatedAt: isoTs("updated_at").notNull(),
  updatedBy: text("updated_by").notNull(),
});

export const procedures = pgTable("procedures", {
  seq: seq(),
  id: text("id").primaryKey(),
  clinicId: clinicId(),
  code: text("code").notNull(),
  name: text("name").notNull(),
  category: text("category").notNull(),
  price: money("price").notNull(),
  keywords: text("keywords").array().notNull(),
  materialCost: money("material_cost"),
  materials: jsonb("materials").$type<D.ProcedureItem["materials"]>(),
  branchPrices: jsonb("branch_prices").$type<Record<string, number>>(),
  vat: boolean("vat"),
  active: boolean("active"),
}, (t) => [index().on(t.clinicId)]);

export const invoices = pgTable("invoices", {
  seq: seq(),
  id: text("id").primaryKey(),
  clinicId: clinicId(),
  branchId: text("branch_id").notNull(),
  patientId: patientId(),
  kind: text("kind").$type<D.Invoice["kind"]>(),
  planId: text("plan_id"),
  installmentNo: integer("installment_no"),
  appointmentId: text("appointment_id"),
  status: text("status").$type<D.Invoice["status"]>().notNull(),
  items: jsonb("items").$type<D.InvoiceItem[]>().notNull(),
  payments: jsonb("payments").$type<D.Payment[]>().notNull(),
  total: money("total").notNull(),
  receiptNo: text("receipt_no"),
  paidAt: isoTs("paid_at"),
  paidBy: text("paid_by"),
  voidReason: text("void_reason"),
  voidedAt: isoTs("voided_at"),
  voidedBy: text("voided_by"),
  closeId: text("close_id"),
  replaces: text("replaces"),
  buyer: jsonb("buyer").$type<D.InvoiceParty>(),
  taxInvoiceNo: text("tax_invoice_no"),
  vat: jsonb("vat").$type<D.InvoiceVat>(),
  seller: jsonb("seller").$type<D.InvoiceParty>(),
  createdBy: text("created_by").notNull(),
  createdAt: isoTs("created_at").notNull(),
  updatedAt: isoTs("updated_at").notNull(),
}, (t) => [
  // เลขใบเสร็จห้ามซ้ำภายในคลินิก (ใบที่ยังไม่ออกเลขเป็น null ได้หลายใบ)
  uniqueIndex().on(t.clinicId, t.receiptNo),
  uniqueIndex().on(t.clinicId, t.taxInvoiceNo),
  index().on(t.clinicId, t.paidAt),
  index().on(t.patientId),
]);

export const closes = pgTable("day_closes", {
  seq: seq(),
  id: text("id").primaryKey(),
  clinicId: clinicId(),
  branchId: text("branch_id").notNull(),
  closedAt: isoTs("closed_at").notNull(),
  closedBy: text("closed_by").notNull(),
  receiptCount: integer("receipt_count").notNull(),
  voidCount: integer("void_count").notNull(),
  total: money("total").notNull(),
  byMethod: jsonb("by_method").$type<D.DayClose["byMethod"]>().notNull(),
  float: money("float").notNull(),
  cashCounted: money("cash_counted").notNull(),
  diff: money("diff").notNull(),
  cardSettlements: jsonb("card_settlements").$type<D.CardSettlement[]>(),
  cardDiff: money("card_diff"),
  note: text("note"),
}, (t) => [index().on(t.clinicId, t.closedAt)]);

export const consentTemplates = pgTable("consent_templates", {
  seq: seq(),
  id: text("id").primaryKey(),
  clinicId: clinicId(),
  title: text("title").notNull(),
  body: json("body").$type<string[]>().notNull(),
  checks: json("checks").$type<D.ConsentCheck[]>().notNull(),
  active: boolean("active"),
  updatedAt: isoTs("updated_at"),
  updatedBy: text("updated_by"),
}, (t) => [index().on(t.clinicId)]);

export const consents = pgTable("consents", {
  seq: seq(),
  id: text("id").primaryKey(),
  clinicId: clinicId(),
  patientId: patientId(),
  templateId: text("template_id").notNull(),
  title: text("title").notNull(),
  procedure: text("procedure").notNull(),
  teeth: integer("teeth").array().notNull(),
  dentistId: text("dentist_id").notNull(),
  body: json("body").$type<string[]>().notNull(),
  checks: json("checks").$type<D.ConsentCheck[]>().notNull(),
  status: text("status").$type<D.Consent["status"]>().notNull(),
  createdBy: text("created_by").notNull(),
  createdAt: isoTs("created_at").notNull(),
  accepted: json("accepted").$type<Record<string, boolean>>(),
  signerName: text("signer_name"),
  signerRelation: text("signer_relation").$type<D.Consent["signerRelation"]>(),
  signature: text("signature"),
  signedAt: isoTs("signed_at"),
  hash: text("hash"),
}, (t) => [index().on(t.patientId)]);

export const dfRules = pgTable("df_rules", {
  seq: seq(),
  clinicId: clinicId(),
  dentistId: text("dentist_id").notNull(),
  defaultPercent: doublePrecision("default_percent").notNull(),
  byCategory: jsonb("by_category").$type<Record<string, number>>().notNull(),
  dailyMinimum: money("daily_minimum").notNull(),
  whtRate: integer("wht_rate"),
  whtForm: text("wht_form").$type<D.WhtForm>(),
  updatedAt: isoTs("updated_at").notNull(),
  updatedBy: text("updated_by").notNull(),
}, (t) => [primaryKey({ columns: [t.clinicId, t.dentistId] })]);

export const payeeAccounts = pgTable("payee_accounts", {
  seq: seq(),
  clinicId: clinicId(),
  dentistId: text("dentist_id").notNull(),
  bank: text("bank"),
  accountNo: text("account_no"),
  accountName: text("account_name"),
  promptpay: text("promptpay"),
  taxId: text("tax_id"),
  address: text("address"),
  updatedAt: isoTs("updated_at").notNull(),
  updatedBy: text("updated_by").notNull(),
}, (t) => [primaryKey({ columns: [t.clinicId, t.dentistId] })]);

export const dfPayouts = pgTable("df_payouts", {
  seq: seq(),
  id: text("id").primaryKey(),
  clinicId: clinicId(),
  dentistId: text("dentist_id")
    .notNull()
    .references(() => users.id),
  month: text("month").notNull(),
  status: text("status").$type<D.DfPayout["status"]>().notNull(),
  rule: jsonb("rule").$type<D.DfPayout["rule"]>().notNull(),
  revenue: money("revenue").notNull(),
  materialCost: money("material_cost").notNull(),
  labCost: money("lab_cost").notNull(),
  df: money("df").notNull(),
  topUp: money("top_up").notNull(),
  total: money("total").notNull(),
  days: jsonb("days").$type<D.DfPayout["days"]>().notNull(),
  lines: jsonb("lines").$type<D.DfPayoutLine[]>().notNull(),
  closedAt: isoTs("closed_at").notNull(),
  closedBy: text("closed_by").notNull(),
  paidAt: day("paid_at"),
  paidBy: text("paid_by"),
  payMethod: text("pay_method").$type<D.DfPayout["payMethod"]>(),
  payRef: text("pay_ref"),
  paidTo: jsonb("paid_to").$type<D.PayeeDetails>(),
  wht: jsonb("wht").$type<D.DfPayout["wht"]>(),
  whtCert: jsonb("wht_cert").$type<D.DfPayout["whtCert"]>(),
  note: text("note"),
}, (t) => [uniqueIndex().on(t.clinicId, t.dentistId, t.month)]);

export const plans = pgTable("installment_plans", {
  seq: seq(),
  id: text("id").primaryKey(),
  clinicId: clinicId(),
  patientId: patientId(),
  dentistId: text("dentist_id").notNull(),
  procedureId: text("procedure_id"),
  title: text("title").notNull(),
  total: money("total").notNull(),
  downPayment: money("down_payment").notNull(),
  count: integer("count").notNull(),
  firstDue: day("first_due").notNull(),
  treatmentPlanId: text("treatment_plan_id"),
  status: text("status").$type<D.InstallmentPlan["status"]>().notNull(),
  note: text("note"),
  createdBy: text("created_by").notNull(),
  createdAt: isoTs("created_at").notNull(),
}, (t) => [index().on(t.clinicId)]);

export const shifts = pgTable("dentist_shifts", {
  seq: seq(),
  id: text("id").primaryKey(),
  clinicId: clinicId(),
  branchId: text("branch_id").notNull(),
  dentistId: text("dentist_id").notNull(),
  date: text("date").notNull(),
  start: text("start").notNull(),
  end: text("end").notNull(),
  chairId: text("chair_id"),
  note: text("note"),
  createdBy: text("created_by").notNull(),
  createdAt: isoTs("created_at").notNull(),
  updatedAt: isoTs("updated_at").notNull(),
}, (t) => [index().on(t.clinicId, t.date)]);

export const treatmentPlans = pgTable("treatment_plans", {
  seq: seq(),
  id: text("id").primaryKey(),
  clinicId: clinicId(),
  patientId: patientId(),
  dentistId: text("dentist_id").notNull(),
  quoteNo: text("quote_no").notNull(),
  title: text("title").notNull(),
  status: text("status").$type<D.TreatmentPlan["status"]>().notNull(),
  items: jsonb("items").$type<D.TreatmentPlanItem[]>().notNull(),
  total: money("total").notNull(),
  validUntil: day("valid_until").notNull(),
  note: text("note"),
  replaces: text("replaces"),
  createdBy: text("created_by").notNull(),
  createdAt: isoTs("created_at").notNull(),
  updatedAt: isoTs("updated_at").notNull(),
  acceptedVia: text("accepted_via").$type<D.TreatmentPlan["acceptedVia"]>(),
  acceptedAt: isoTs("accepted_at"),
  acceptedBy: text("accepted_by"),
  signerName: text("signer_name"),
  signerRelation: text("signer_relation").$type<D.TreatmentPlan["signerRelation"]>(),
  signature: text("signature"),
  hash: text("hash"),
  cancelReason: text("cancel_reason"),
  cancelledAt: isoTs("cancelled_at"),
  cancelledBy: text("cancelled_by"),
}, (t) => [index().on(t.patientId), uniqueIndex().on(t.clinicId, t.quoteNo)]);

export const labs = pgTable("labs", {
  seq: seq(),
  id: text("id").primaryKey(),
  clinicId: clinicId(),
  name: text("name").notNull(),
  phone: text("phone"),
  active: boolean("active"),
}, (t) => [index().on(t.clinicId)]);

export const labCases = pgTable("lab_cases", {
  seq: seq(),
  id: text("id").primaryKey(),
  clinicId: clinicId(),
  branchId: text("branch_id").notNull(),
  patientId: patientId(),
  dentistId: text("dentist_id").notNull(),
  labId: text("lab_id").notNull(),
  work: text("work").notNull(),
  teeth: integer("teeth").array().notNull(),
  shade: text("shade"),
  sentAt: day("sent_at").notNull(),
  dueDate: day("due_date").notNull(),
  receivedAt: day("received_at"),
  fittedAt: day("fitted_at"),
  status: text("status").$type<D.LabStatus>().notNull(),
  cost: money("cost").notNull(),
  invoiceId: text("invoice_id"),
  invoiceItemId: text("invoice_item_id"),
  note: text("note"),
  createdBy: text("created_by").notNull(),
  createdAt: isoTs("created_at").notNull(),
  updatedAt: isoTs("updated_at").notNull(),
}, (t) => [index().on(t.clinicId, t.dueDate)]);

export const stockItems = pgTable("stock_items", {
  seq: seq(),
  id: text("id").primaryKey(),
  clinicId: clinicId(),
  code: text("code").notNull(),
  name: text("name").notNull(),
  unit: text("unit").notNull(),
  category: text("category").notNull(),
  reorderPoint: doublePrecision("reorder_point").notNull(),
  lots: jsonb("lots").$type<D.StockLot[]>().notNull(),
  active: boolean("active"),
}, (t) => [index().on(t.clinicId)]);

export const stockMoves = pgTable("stock_moves", {
  seq: seq(),
  id: text("id").primaryKey(),
  clinicId: clinicId(),
  branchId: text("branch_id").notNull(),
  itemId: text("item_id").notNull(),
  type: text("type").$type<D.StockMove["type"]>().notNull(),
  qty: doublePrecision("qty").notNull(),
  lot: text("lot"),
  reason: text("reason").notNull(),
  ref: text("ref"),
  shortage: doublePrecision("shortage"),
  by: text("by").notNull(),
  at: isoTs("at").notNull(),
}, (t) => [index().on(t.clinicId, t.at)]);

export const bridges = pgTable("bridges", {
  seq: seq(),
  id: text("id").primaryKey(),
  clinicId: clinicId(),
  branchId: text("branch_id").notNull(),
  name: text("name").notNull(),
  device: text("device").notNull(),
  tokenHash: text("token_hash").unique(),
  pairingCodeHash: text("pairing_code_hash"),
  pairingExpiresAt: isoTs("pairing_expires_at"),
  pairedAt: isoTs("paired_at"),
  hostname: text("hostname"),
  lastSeenAt: isoTs("last_seen_at"),
  version: text("version"),
  queue: integer("queue"),
  config: jsonb("config").$type<D.BridgeConfig>(),
  inputs: jsonb("inputs").$type<D.BridgeInputStatus[]>(),
  lastError: text("last_error"),
  active: boolean("active"),
}, (t) => [index().on(t.clinicId)]);

export const bridgeFiles = pgTable("bridge_files", {
  seq: seq(),
  id: text("id").primaryKey(),
  clinicId: clinicId(),
  bridgeId: text("bridge_id").notNull(),
  fileName: text("file_name").notNull(),
  modality: text("modality").notNull(),
  receivedAt: isoTs("received_at").notNull(),
  status: text("status").$type<D.BridgeFileStatus>().notNull(),
  patientHint: text("patient_hint"),
  patientId: text("patient_id").references(() => patients.id),
  error: text("error"),
  attempts: integer("attempts").notNull(),
  matchedBy: text("matched_by"),
  updatedAt: isoTs("updated_at").notNull(),
  kind: text("kind").$type<D.BridgeFile["kind"]>(),
  source: text("source").$type<D.BridgeFile["source"]>(),
  sha256: text("sha256"),
  sizeBytes: bigint("size_bytes", { mode: "number" }),
  sopInstanceUid: text("sop_instance_uid"),
  nextAttemptAt: isoTs("next_attempt_at"),
}, (t) => [index().on(t.clinicId, t.status), index().on(t.clinicId, t.sha256)]);

/** Audit log (PDPA): เพิ่มได้อย่างเดียว — migration ใส่ trigger กันแก้/ลบแถว */
export const auditLog = pgTable("audit_log", {
  seq: bigserial("seq", { mode: "number" }).primaryKey(),
  at: isoTs("at").notNull().default(sql`now()`),
  userId: text("user_id").notNull(),
  clinicId: text("clinic_id").notNull(),
  action: text("action").$type<D.AuditEntry["action"]>().notNull(),
  patientId: text("patient_id"),
  target: text("target"),
  ip: text("ip"),
}, (t) => [index().on(t.clinicId, t.at)]);

// ---------- เช็กตอน compile: ทุกฟิลด์ใน domain ต้องมีคอลัมน์ ----------
type Cols<T extends { $inferSelect: object }> = keyof T["$inferSelect"];
type Covers<Dom, Tbl extends { $inferSelect: object }> = Exclude<keyof Dom, Cols<Tbl>> extends never ? true : Exclude<keyof Dom, Cols<Tbl>>;
const covered: {
  [K in keyof typeof checks]: (typeof checks)[K]; // ถ้าขาดคอลัมน์ จะ error ว่า true ใส่ในชื่อฟิลด์ที่ขาดไม่ได้
} = { clinics: true, users: true, credentials: true, passwordResets: true, signups: true, branches: true, patients: true, toothRecords: true, imageLinks: true, notes: true, chairs: true, appointments: true, procedures: true, invoices: true, closes: true, consentTemplates: true, consents: true, shifts: true, dfRules: true, payeeAccounts: true, dfPayouts: true, plans: true, treatmentPlans: true, labs: true, labCases: true, stockItems: true, stockMoves: true, bridges: true, bridgeFiles: true, lineChannels: true, auditLog: true };
declare const checks: {
  clinics: Covers<D.Clinic, typeof clinics>;
  users: Covers<D.User, typeof users>;
  credentials: Covers<D.Credential, typeof credentials>;
  passwordResets: Covers<D.PasswordReset, typeof passwordResets>;
  signups: Covers<D.Signup, typeof signups>;
  patients: Covers<D.Patient, typeof patients>;
  toothRecords: Covers<D.ToothRecord & { patientId: string }, typeof toothRecords>;
  imageLinks: Covers<D.ImageLink, typeof imageLinks>;
  notes: Covers<D.SoapNote, typeof notes>;
  chairs: Covers<D.Chair, typeof chairs>;
  appointments: Covers<D.Appointment, typeof appointments>;
  procedures: Covers<D.ProcedureItem, typeof procedures>;
  invoices: Covers<D.Invoice, typeof invoices>;
  closes: Covers<D.DayClose, typeof closes>;
  consentTemplates: Covers<D.ConsentTemplate, typeof consentTemplates>;
  consents: Covers<D.Consent, typeof consents>;
  branches: Covers<D.Branch, typeof branches>;
  lineChannels: Covers<D.LineChannel, typeof lineChannels>;
  shifts: Covers<D.DentistShift, typeof shifts>;
  dfRules: Covers<D.DfRule, typeof dfRules>;
  payeeAccounts: Covers<D.PayeeAccount, typeof payeeAccounts>;
  dfPayouts: Covers<D.DfPayout, typeof dfPayouts>;
  plans: Covers<D.InstallmentPlan, typeof plans>;
  treatmentPlans: Covers<D.TreatmentPlan, typeof treatmentPlans>;
  labs: Covers<D.Lab, typeof labs>;
  labCases: Covers<D.LabCase, typeof labCases>;
  stockItems: Covers<D.StockItem, typeof stockItems>;
  stockMoves: Covers<D.StockMove, typeof stockMoves>;
  bridges: Covers<D.Bridge, typeof bridges>;
  bridgeFiles: Covers<D.BridgeFile, typeof bridgeFiles>;
  auditLog: Covers<D.AuditEntry, typeof auditLog>;
};
void covered;

// ---------- สำรองภาพ PACS (schema แยก: ไม่อยู่ในไฟล์สำรองฐานข้อมูล .dbk และไม่โหลดเข้าหน่วยความจำ) ----------

export const pacsBackup = pgSchema("pacs_backup");

/** สารบัญภาพที่สำรองแล้ว 1 แถว = 1 DICOM instance · ไฟล์สำรองตั้งชื่อตาม sha256(sopUid) */
export const pacsInstances = pacsBackup.table(
  "instances",
  {
    sopUid: text("sop_uid").primaryKey(),
    studyUid: text("study_uid").notNull(),
    seriesUid: text("series_uid").notNull(),
    patientId: text("patient_id").notNull().default(""),
    studyDate: text("study_date").notNull().default(""),
    /** ขนาด + sha256 ของไฟล์ DICOM ต้นฉบับ (ไว้ตรวจตอนกู้คืน) */
    size: bigint("size", { mode: "number" }).notNull(),
    sha256: text("sha256").notNull(),
    storedSize: bigint("stored_size", { mode: "number" }).notNull(),
    local: boolean("local").notNull().default(false),
    offsite: boolean("offsite").notNull().default(false),
    addedAt: timestamp("added_at", { withTimezone: true, mode: "string" }).notNull().defaultNow(),
    /** เวลาที่พบว่าภาพหายไปจาก PACS (ไฟล์สำรองเก็บถาวร ไม่ลบ) · กลับมาเจออีก = ล้างค่า */
    deletedAt: timestamp("deleted_at", { withTimezone: true, mode: "string" }),
  },
  (t) => [index("pacs_instances_study_idx").on(t.studyUid), index("pacs_instances_patient_idx").on(t.patientId)],
);