/**
 * ค่ามือหมอ (DF) — Phase 2
 * ต่อรายการในใบเสร็จ: ฐาน = ยอดสุทธิ − ค่าวัสดุ − ค่าแล็บที่ผูกกับรายการ · DF = ฐาน × % ตามหมวดหัตถการ
 * ต่อวัน: ถ้า DF รวมของวันที่เข้าเวรต่ำกว่าประกันขั้นต่ำ → จ่ายเพิ่มให้ถึงขั้นต่ำ
 * ทันตแพทย์เห็นเฉพาะของตัวเอง
 *
 * รอบจ่าย (รายเดือน): เดือนที่ยังไม่ปิดรอบ = คำนวณสดจากข้อมูลปัจจุบัน
 * ปิดรอบ = เก็บตัวเลขทั้งชุดไว้ (DfPayout) → แก้กฎ/ค่าวัสดุ/ค่าแล็บภายหลังไม่กระทบ → บันทึกจ่ายแล้ว (วันที่ วิธีจ่าย)
 * ปิดได้เมื่อจบเดือนแล้ว และใบเสร็จทุกใบของเดือนนั้นปิดยอดประจำวันแล้ว — หลังปิดยอดยกเลิกใบเสร็จไม่ได้ ตัวเลขจึงไม่มีทางเปลี่ยน
 */
import type { Express, Response } from "express";
import { requireRole, type AuthedRequest } from "./auth.js";
import crypto from "node:crypto";
import type { DfPayout, DfRule, PayeeAccount, PayeeDetails, WhtForm } from "./domain.js";
import { promptPayKind, promptPayPayload, promptPaySvg } from "./promptpay.js";
import { audit, getDb, save } from "./store.js";

const TZ = "Asia/Bangkok";
export const localDate = (iso: string) => new Date(iso).toLocaleDateString("sv-SE", { timeZone: TZ });
const ctx = (req: AuthedRequest) => ({ userId: req.user!.id, clinicId: req.user!.clinicId, ip: req.ip });
const bad = (res: Response, status: number, error: string) => void res.status(status).json({ error });

export interface RevenueLine {
  branchId: string;
  date: string;
  invoiceId: string;
  receiptNo?: string;
  itemId: string;
  patientId: string;
  patientName?: string;
  dentistId?: string;
  procedureId?: string;
  category: string;
  name: string;
  net: number;
  materialCost: number;
  labCost: number;
}

/** รายการรายได้จากใบเสร็จที่ชำระแล้ว (ไม่รวมใบรับมัดจำ — มัดจำนับเป็นรายได้ตอนถูกใช้จ่ายบิล) */
export function revenueLines(clinicId: string, from: string, to: string): RevenueLine[] {
  const db = getDb();
  const labByItem = new Map<string, number>();
  for (const c of db.labCases) if (c.clinicId === clinicId && c.invoiceItemId && c.status !== "cancelled") labByItem.set(c.invoiceItemId, (labByItem.get(c.invoiceItemId) ?? 0) + c.cost);
  const out: RevenueLine[] = [];
  for (const inv of db.invoices) {
    if (inv.clinicId !== clinicId || inv.status !== "paid" || inv.kind === "deposit" || !inv.paidAt) continue;
    const date = localDate(inv.paidAt);
    if (date < from || date > to) continue;
    const patientName = db.patients.find((p) => p.id === inv.patientId)?.fullName;
    for (const i of inv.items) {
      const p = db.procedures.find((x) => x.id === i.procedureId);
      out.push({
        date,
        branchId: inv.branchId,
        invoiceId: inv.id,
        receiptNo: inv.receiptNo,
        itemId: i.id,
        patientId: inv.patientId,
        patientName,
        dentistId: i.dentistId,
        procedureId: i.procedureId,
        category: p?.category ?? "อื่นๆ",
        name: i.name,
        net: i.qty * i.unitPrice - i.discount,
        materialCost: (p?.materialCost ?? 0) * i.qty,
        labCost: labByItem.get(i.id) ?? 0,
      });
    }
  }
  return out;
}

export const defaultRule = (clinicId: string, dentistId: string): DfRule => ({
  clinicId,
  dentistId,
  defaultPercent: 40,
  byCategory: {},
  dailyMinimum: 0,
  updatedAt: "",
  updatedBy: "",
});

export const ruleOf = (clinicId: string, dentistId: string) =>
  getDb().dfRules.find((r) => r.clinicId === clinicId && r.dentistId === dentistId) ?? defaultRule(clinicId, dentistId);

/**
 * ภาษีหัก ณ ที่จ่ายของค่ามือหมอ: ค่าวิชาชีพอิสระ 40(6) หัก 3% (ภ.ง.ด.3) — หมอรับเป็นบริษัท ใช้ ภ.ง.ด.53
 * เจ้าของคลินิกไม่หัก (จ่ายตัวเอง) · ตั้งต่อคนในกฎ DF
 */
export function whtRuleOf(clinicId: string, dentistId: string): { rate: number; form: WhtForm } {
  const r = ruleOf(clinicId, dentistId);
  const role = getDb().users.find((u) => u.id === dentistId)?.role;
  return { rate: r.whtRate ?? (role === "owner" ? 0 : 300), form: r.whtForm ?? "pnd3" };
}
export const whtAmount = (total: number, rate: number) => Math.round((total * rate) / 10000);
export const WHT_FORM: Record<WhtForm, string> = { pnd3: "ภ.ง.ด.3", pnd53: "ภ.ง.ด.53" };

const monthRange = (month: string) => {
  const [y, m] = month.split("-").map(Number);
  const last = new Date(Date.UTC(y, m, 0)).getUTCDate();
  return { from: `${month}-01`, to: `${month}-${String(last).padStart(2, "0")}` };
};

export function computeDf(clinicId: string, month: string, dentistId: string, rule = ruleOf(clinicId, dentistId)) {
  const db = getDb();
  const { from, to } = monthRange(month);
  const lines = revenueLines(clinicId, from, to)
    .filter((l) => l.dentistId === dentistId)
    .map((l) => {
      const base = Math.max(0, l.net - l.materialCost - l.labCost);
      const percent = rule.byCategory[l.category] ?? rule.defaultPercent;
      return { ...l, base, percent, df: Math.round((base * percent) / 100) };
    })
    .sort((a, b) => a.date.localeCompare(b.date));
  // วันที่เข้าเวร = มีใบเสร็จ หรือมีนัดที่รักษาเสร็จ
  const worked = new Set(lines.map((l) => l.date));
  for (const a of db.appointments)
    if (a.clinicId === clinicId && a.dentistId === dentistId && a.status === "done" && a.start.slice(0, 10) >= from && a.start.slice(0, 10) <= to) worked.add(a.start.slice(0, 10));
  const days = [...worked].sort().map((date) => {
    const ls = lines.filter((l) => l.date === date);
    const df = ls.reduce((s, l) => s + l.df, 0);
    return {
      date,
      revenue: ls.reduce((s, l) => s + l.net, 0),
      df,
      topUp: rule.dailyMinimum > df ? rule.dailyMinimum - df : 0,
    };
  });
  const sum = (k: "net" | "materialCost" | "labCost" | "df") => lines.reduce((s, l) => s + l[k], 0);
  const topUp = days.reduce((s, d) => s + d.topUp, 0);
  return {
    dentistId,
    name: db.users.find((u) => u.id === dentistId)?.name,
    rule,
    revenue: sum("net"),
    materialCost: sum("materialCost"),
    labCost: sum("labCost"),
    df: sum("df"),
    topUp,
    total: sum("df") + topUp,
    days,
    lines,
  };
}

const dentistsOf = (clinicId: string) => getDb().users.filter((u) => u.clinicId === clinicId && (u.role === "dentist" || u.role === "owner"));
const categories = (clinicId: string) => [...new Set(getDb().procedures.filter((p) => p.clinicId === clinicId).map((p) => p.category))];

function parseRule(body: Record<string, unknown>, clinicId: string): { ok: Pick<DfRule, "defaultPercent" | "byCategory" | "dailyMinimum" | "whtRate" | "whtForm"> } | { error: string } {
  const pct = (v: unknown) => {
    const n = Number(v);
    return Number.isFinite(n) && n >= 0 && n <= 100 ? Math.round(n * 10) / 10 : null;
  };
  const defaultPercent = pct(body.defaultPercent);
  if (defaultPercent === null) return { error: "% ต้องอยู่ระหว่าง 0–100" };
  const cats = categories(clinicId);
  const byCategory: Record<string, number> = {};
  for (const [k, v] of Object.entries((body.byCategory ?? {}) as Record<string, unknown>)) {
    if (!cats.includes(k) || v === "" || v == null) continue;
    const p = pct(v);
    if (p === null) return { error: `% ของหมวด ${k} ไม่ถูกต้อง` };
    byCategory[k] = p;
  }
  const dailyMinimum = Number(body.dailyMinimum ?? 0);
  if (!Number.isInteger(dailyMinimum) || dailyMinimum < 0 || dailyMinimum > 10_000_000) return { error: "ประกันขั้นต่ำไม่ถูกต้อง" };
  // ภาษีหัก ณ ที่จ่าย (%) · ไม่ส่งมา = ใช้ค่าเริ่มต้นตามบทบาท
  let whtRate: number | undefined;
  if (body.whtPercent !== undefined && body.whtPercent !== null && body.whtPercent !== "") {
    const n = Number(body.whtPercent);
    if (!Number.isFinite(n) || n < 0 || n > 15) return { error: "ภาษีหัก ณ ที่จ่ายต้องอยู่ระหว่าง 0–15%" };
    whtRate = Math.round(n * 100);
  }
  const whtForm = body.whtForm === "pnd53" ? "pnd53" : body.whtForm === "pnd3" ? "pnd3" : undefined;
  return { ok: { defaultPercent, byCategory, dailyMinimum, whtRate, whtForm } };
}

const userName = (id?: string) => (id ? getDb().users.find((u) => u.id === id)?.name : undefined);
const payoutOf = (clinicId: string, month: string, dentistId: string) =>
  getDb().dfPayouts.find((p) => p.clinicId === clinicId && p.month === month && p.dentistId === dentistId);
const payoutsIn = (clinicId: string, month: string) => getDb().dfPayouts.filter((p) => p.clinicId === clinicId && p.month === month);

function payoutView(p: DfPayout) {
  return { ...p, name: userName(p.dentistId), closedByName: userName(p.closedBy), paidByName: userName(p.paidBy) };
}

/** ข้อมูลรอบ (สถานะการจ่าย) ที่แนบไปกับสรุป DF */
const payoutMeta = (p?: DfPayout) =>
  p ? { id: p.id, status: p.status, closedAt: p.closedAt, closedByName: userName(p.closedBy), paidAt: p.paidAt, payMethod: p.payMethod, payRef: p.payRef, paidByName: userName(p.paidBy) } : null;

/** สรุป DF ของเดือน: ถ้าปิดรอบแล้วใช้ตัวเลขที่ล็อกไว้ ไม่งั้นคำนวณสด */
export function summaryOf(clinicId: string, month: string, dentistId: string) {
  const p = payoutOf(clinicId, month, dentistId);
  if (p) {
    const { rule, revenue, materialCost, labCost, df, topUp, total, days, lines } = p;
    // รอบที่ปิดก่อนมีระบบภาษี: ไม่มี wht = ไม่หัก
    const wht = p.wht ?? { rate: 0, form: "pnd3" as WhtForm, amount: 0 };
    return { dentistId, name: userName(dentistId), rule, revenue, materialCost, labCost, df, topUp, total, wht, net: total - wht.amount, days, lines, payout: payoutMeta(p) };
  }
  const r = computeDf(clinicId, month, dentistId);
  const w = whtRuleOf(clinicId, dentistId);
  const wht = { ...w, amount: whtAmount(r.total, w.rate) };
  return { ...r, wht, net: r.total - wht.amount, payout: null };
}

/** ปิดรอบได้หรือยัง: จบเดือนแล้ว + ใบเสร็จทุกใบของเดือนนั้นปิดยอดประจำวันแล้ว */
export function periodState(clinicId: string, month: string) {
  const thisMonth = localDate(new Date().toISOString()).slice(0, 7);
  const unclosedReceipts = getDb().invoices.filter((i) => i.clinicId === clinicId && i.receiptNo && !i.closeId && i.paidAt && localDate(i.paidAt).startsWith(month)).length;
  const payouts = payoutsIn(clinicId, month);
  const pending = dentistsOf(clinicId).filter((d) => {
    if (payouts.some((p) => p.dentistId === d.id)) return false;
    const r = computeDf(clinicId, month, d.id);
    return r.total > 0 || r.lines.length > 0;
  }).length;
  const reason =
    month >= thisMonth
      ? "ปิดรอบได้หลังจบเดือน"
      : unclosedReceipts
        ? `มีใบเสร็จ ${unclosedReceipts} ใบในเดือนนี้ที่ยังไม่ได้ปิดยอดประจำวัน — ปิดยอดที่หน้ารับชำระเงินก่อน`
        : !pending
          ? payouts.length
            ? "ปิดรอบเดือนนี้ครบทุกคนแล้ว"
            : "เดือนนี้ไม่มีค่ามือหมอให้ปิดรอบ"
          : undefined;
  return {
    month,
    canClose: !reason,
    reason,
    unclosedReceipts,
    /** ทันตแพทย์ที่ยังไม่ได้ปิดรอบ (มีค่ามือหมอ) */
    pending,
    closed: payouts.length,
    paid: payouts.filter((p) => p.status === "paid").length,
  };
}

// ---------- บัญชีรับค่ามือหมอ ----------
const accountOf = (clinicId: string, dentistId: string) => getDb().payeeAccounts.find((a) => a.clinicId === clinicId && a.dentistId === dentistId);
const taxOf = (a?: PayeeAccount) => ({ ...(a?.taxId ? { taxId: a.taxId } : {}), ...(a?.address ? { address: a.address } : {}) });
const detailsOf = (a?: PayeeAccount): PayeeDetails | undefined =>
  a && { ...(a.bank ? { bank: a.bank } : {}), ...(a.accountNo ? { accountNo: a.accountNo } : {}), ...(a.accountName ? { accountName: a.accountName } : {}), ...(a.promptpay ? { promptpay: a.promptpay } : {}) };
const accountView = (a: PayeeAccount | undefined, d: { id: string; name: string }) => ({
  dentistId: d.id,
  name: d.name,
  ...detailsOf(a),
  ...taxOf(a),
  updatedAt: a?.updatedAt,
  updatedByName: a ? userName(a.updatedBy) : undefined,
  /** หมอแก้บัญชีเอง (เจ้าของควรตรวจกับหมอก่อนโอนครั้งแรกหลังแก้) */
  selfEdited: a ? a.updatedBy === d.id : undefined,
});

function parseAccount(b: Record<string, unknown>): { ok: PayeeDetails & { taxId?: string; address?: string } } | { error: string } {
  const clean = (v: unknown, max: number) => String(v ?? "").trim().replace(/\s+/g, " ").slice(0, max);
  const bank = clean(b.bank, 60);
  const accountName = clean(b.accountName, 120);
  const accountNo = String(b.accountNo ?? "").replace(/[\s-]/g, "");
  const promptpay = String(b.promptpay ?? "").replace(/[\s-]/g, "");
  if (accountNo && !/^\d{10,15}$/.test(accountNo)) return { error: "เลขบัญชีต้องเป็นตัวเลข 10–15 หลัก" };
  if (accountNo && (!bank || accountName.length < 2)) return { error: "ใส่ธนาคารและชื่อบัญชีให้ครบ" };
  if (promptpay && !promptPayKind(promptpay)) return { error: "พร้อมเพย์ต้องเป็นเบอร์มือถือ 10 หลัก เลขบัตรประชาชน 13 หลัก หรือ e-Wallet 15 หลัก" };
  const taxId = String(b.taxId ?? "").replace(/[\s-]/g, "");
  if (taxId && !/^\d{13}$/.test(taxId)) return { error: "เลขประจำตัวผู้เสียภาษีต้องเป็นตัวเลข 13 หลัก" };
  const address = clean(b.address, 300);
  return {
    ok: {
      ...(accountNo ? { bank, accountNo, accountName } : {}),
      ...(promptpay ? { promptpay } : {}),
      ...(taxId ? { taxId } : {}),
      ...(address ? { address } : {}),
    },
  };
}

/** เลขที่ 50 ทวิ: {ปี พ.ศ.}-{ลำดับ 4 หลัก} เรียงต่อเนื่องทั้งปี · เก็บเลขล่าสุดไว้ที่คลินิก (รอบที่ถูกลบไม่ทำให้เลขซ้ำ) */
function nextWhtCertNo(clinic: { id: string; whtCertLast?: string }, paidAt: string) {
  const prefix = `${Number(paidAt.slice(0, 4)) + 543}-`;
  const seq = (no?: string) => (no?.startsWith(prefix) ? Number(no.slice(prefix.length)) || 0 : 0);
  // จ่ายย้อนปีก่อนได้: ดูทั้งเลขล่าสุดของคลินิกและเลขที่ออกไปแล้วในปีนั้น
  const last = Math.max(seq(clinic.whtCertLast), ...getDb().dfPayouts.filter((x) => x.clinicId === clinic.id).map((x) => seq(x.whtCert?.no)));
  const no = `${prefix}${String(last + 1).padStart(4, "0")}`;
  if (!clinic.whtCertLast || no.localeCompare(clinic.whtCertLast) > 0) clinic.whtCertLast = no;
  return no;
}

const validMonth = (m: unknown): m is string => typeof m === "string" && /^\d{4}-(0[1-9]|1[0-2])$/.test(m);

export function registerDfRoutes(app: Express) {
  app.get("/api/df/rules", requireRole("owner"), (req: AuthedRequest, res) => {
    const clinicId = req.user!.clinicId;
    res.json({
      categories: categories(clinicId),
      rules: dentistsOf(clinicId).map((d) => {
        const w = whtRuleOf(clinicId, d.id);
        return { ...ruleOf(clinicId, d.id), name: d.name, role: d.role, whtPercent: w.rate / 100, whtForm: w.form };
      }),
    });
  });

  app.put("/api/df/rules/:dentistId", requireRole("owner"), async (req: AuthedRequest, res) => {
    const clinicId = req.user!.clinicId;
    const d = dentistsOf(clinicId).find((u) => u.id === req.params.dentistId);
    if (!d) return bad(res, 404, "ไม่พบทันตแพทย์");
    const r = parseRule(req.body ?? {}, clinicId);
    if ("error" in r) return bad(res, 400, r.error);
    const db = getDb();
    const rule: DfRule = { clinicId, dentistId: d.id, ...r.ok, updatedAt: new Date().toISOString(), updatedBy: req.user!.id };
    db.dfRules = [...db.dfRules.filter((x) => !(x.clinicId === clinicId && x.dentistId === d.id)), rule];
    await save();
    const w = whtRuleOf(clinicId, d.id);
    audit({ ...ctx(req), action: "DF_RULE", target: `${d.id}:${r.ok.defaultPercent}:wht ${w.rate}` });
    res.json({ ...rule, name: d.name, role: d.role, whtPercent: w.rate / 100, whtForm: w.form });
  });

  /** บัญชีรับเงินของทันตแพทย์ทุกคน (เจ้าของ) */
  app.get("/api/df/accounts", requireRole("owner"), (req: AuthedRequest, res) => {
    const clinicId = req.user!.clinicId;
    res.json(dentistsOf(clinicId).filter((d) => d.active !== false).map((d) => accountView(accountOf(clinicId, d.id), d)));
  });

  /** บัญชีของคนเดียว: เจ้าของดู/แก้ได้ทุกคน · ทันตแพทย์ดู/แก้ของตัวเอง */
  const accountTarget = (req: AuthedRequest, res: Response) => {
    const d = dentistsOf(req.user!.clinicId).find((u) => u.id === req.params.dentistId);
    if (!d || (req.user!.role !== "owner" && d.id !== req.user!.id)) return bad(res, 404, "ไม่พบทันตแพทย์"), undefined;
    return d;
  };
  app.get("/api/df/accounts/:dentistId", requireRole("owner", "dentist"), (req: AuthedRequest, res) => {
    const d = accountTarget(req, res);
    if (d) res.json(accountView(accountOf(req.user!.clinicId, d.id), d));
  });
  app.put("/api/df/accounts/:dentistId", requireRole("owner", "dentist"), async (req: AuthedRequest, res) => {
    const d = accountTarget(req, res);
    if (!d) return;
    const r = parseAccount(req.body ?? {});
    if ("error" in r) return bad(res, 400, r.error);
    const clinicId = req.user!.clinicId;
    const db = getDb();
    db.payeeAccounts = db.payeeAccounts.filter((a) => !(a.clinicId === clinicId && a.dentistId === d.id));
    const empty = !r.ok.accountNo && !r.ok.promptpay && !r.ok.taxId && !r.ok.address;
    if (!empty) db.payeeAccounts.push({ clinicId, dentistId: d.id, ...r.ok, updatedAt: new Date().toISOString(), updatedBy: req.user!.id });
    await save();
    // ไม่เก็บเลขบัญชีเต็มใน audit — เก็บแค่ 4 หลักท้าย
    const tail = (v?: string) => (v ? `…${v.slice(-4)}` : "-");
    audit({ ...ctx(req), action: "DF_ACCOUNT", target: `${d.id}:acct ${tail(r.ok.accountNo)}:pp ${tail(r.ok.promptpay)}:tax ${tail(r.ok.taxId)}` });
    res.json(accountView(accountOf(clinicId, d.id), d));
  });

  /** ทดลองคำนวณด้วยกฎที่ยังไม่บันทึก */
  app.post("/api/df/preview", requireRole("owner"), (req: AuthedRequest, res) => {
    const clinicId = req.user!.clinicId;
    const d = dentistsOf(clinicId).find((u) => u.id === req.body?.dentistId);
    if (!d) return bad(res, 404, "ไม่พบทันตแพทย์");
    if (!validMonth(req.body?.month)) return bad(res, 400, "เดือนไม่ถูกต้อง");
    const r = parseRule(req.body?.rule ?? {}, clinicId);
    if ("error" in r) return bad(res, 400, r.error);
    const { lines: _lines, ...summary } = computeDf(clinicId, req.body.month, d.id, { ...ruleOf(clinicId, d.id), ...r.ok });
    res.json(summary);
  });

  /** สรุป DF รายเดือน · เจ้าของเห็นทุกคน (ระบุ dentistId เพื่อดูรายเคส) · ทันตแพทย์เห็นเฉพาะตัวเอง · เดือนที่ปิดรอบแล้วใช้ตัวเลขที่ล็อกไว้ */
  app.get("/api/df", requireRole("owner", "dentist"), (req: AuthedRequest, res) => {
    const clinicId = req.user!.clinicId;
    const month = req.query.month;
    if (!validMonth(month)) return bad(res, 400, "เดือนไม่ถูกต้อง");
    const self = req.user!.role === "dentist";
    const only = self ? req.user!.id : (req.query.dentistId as string | undefined);
    const list = dentistsOf(clinicId)
      .filter((d) => !only || d.id === only)
      .map((d) => {
        const r = summaryOf(clinicId, month, d.id);
        return only ? r : { ...r, lines: undefined };
      });
    audit({ ...ctx(req), action: "VIEW_DF", target: `${month}:${only ?? "all"}` });
    res.json({ month, dentists: list, period: self ? undefined : periodState(clinicId, month) });
  });

  /** ปิดรอบเดือน: ล็อกตัวเลขของทันตแพทย์ทุกคนที่มีค่ามือหมอในเดือนนั้น (ที่ยังไม่ได้ปิด) */
  app.post("/api/df/close", requireRole("owner"), async (req: AuthedRequest, res) => {
    const clinicId = req.user!.clinicId;
    const month = req.body?.month;
    if (!validMonth(month)) return bad(res, 400, "เดือนไม่ถูกต้อง");
    const st = periodState(clinicId, month);
    if (!st.canClose) return bad(res, 409, st.reason!);
    const db = getDb();
    const now = new Date().toISOString();
    const created: DfPayout[] = [];
    for (const d of dentistsOf(clinicId)) {
      if (payoutOf(clinicId, month, d.id)) continue;
      const r = computeDf(clinicId, month, d.id);
      if (r.total === 0 && r.lines.length === 0) continue;
      const p: DfPayout = {
        id: `dfp-${crypto.randomUUID().slice(0, 12)}`,
        clinicId,
        dentistId: d.id,
        month,
        status: "closed",
        rule: { defaultPercent: r.rule.defaultPercent, byCategory: { ...r.rule.byCategory }, dailyMinimum: r.rule.dailyMinimum },
        revenue: r.revenue,
        materialCost: r.materialCost,
        labCost: r.labCost,
        df: r.df,
        topUp: r.topUp,
        total: r.total,
        wht: (() => {
          const w = whtRuleOf(clinicId, d.id);
          return { ...w, amount: whtAmount(r.total, w.rate) };
        })(),
        days: r.days,
        lines: r.lines.map((l) => ({
          date: l.date,
          invoiceId: l.invoiceId,
          receiptNo: l.receiptNo,
          itemId: l.itemId,
          patientId: l.patientId,
          patientName: l.patientName,
          name: l.name,
          category: l.category,
          net: l.net,
          materialCost: l.materialCost,
          labCost: l.labCost,
          base: l.base,
          percent: l.percent,
          df: l.df,
        })),
        closedAt: now,
        closedBy: req.user!.id,
      };
      db.dfPayouts.push(p);
      created.push(p);
    }
    if (!created.length) return bad(res, 409, payoutsIn(clinicId, month).length ? "ปิดรอบเดือนนี้ครบทุกคนแล้ว" : "เดือนนี้ไม่มีค่ามือหมอให้ปิดรอบ");
    await save();
    audit({ ...ctx(req), action: "DF_PAYOUT", target: `${month}:close:${created.length}` });
    res.json({ closed: created.length, period: periodState(clinicId, month) });
  });

  const payoutFor = (req: AuthedRequest, res: Response) => {
    const p = getDb().dfPayouts.find((x) => x.id === req.params.id && x.clinicId === req.user!.clinicId);
    if (!p || (req.user!.role === "dentist" && p.dentistId !== req.user!.id)) return bad(res, 404, "ไม่พบรอบจ่าย"), undefined;
    return p;
  };

  /**
   * สรุปภาษีหัก ณ ที่จ่ายของค่ามือหมอตามเดือนที่จ่าย (ใช้ยื่น ภ.ง.ด.3 / ภ.ง.ด.53 ภายในวันที่ 7 ของเดือนถัดไป)
   */
  app.get("/api/df/wht", requireRole("owner"), (req: AuthedRequest, res) => {
    const month = req.query.month;
    if (!validMonth(month)) return bad(res, 400, "เดือนไม่ถูกต้อง");
    const clinicId = req.user!.clinicId;
    const clinic = getDb().clinics.find((c) => c.id === clinicId)!;
    const rows = getDb()
      .dfPayouts.filter((p) => p.clinicId === clinicId && p.status === "paid" && p.whtCert && p.paidAt?.startsWith(month))
      .sort((a, b) => a.whtCert!.no.localeCompare(b.whtCert!.no))
      .map((p) => ({
        payoutId: p.id,
        certNo: p.whtCert!.no,
        form: p.wht!.form,
        month: p.month,
        paidAt: p.paidAt!,
        payee: p.whtCert!.payee,
        income: p.total,
        rate: p.wht!.rate,
        tax: p.wht!.amount,
      }));
    const sum = (form: WhtForm) => {
      const r = rows.filter((x) => x.form === form);
      return { count: r.length, income: r.reduce((s, x) => s + x.income, 0), tax: r.reduce((s, x) => s + x.tax, 0) };
    };
    audit({ ...ctx(req), action: "VIEW_DF", target: `${month}:wht` });
    res.json({ month, payer: { name: clinic.name, taxId: clinic.taxId, address: clinic.address }, rows, totals: { pnd3: sum("pnd3"), pnd53: sum("pnd53") } });
  });

  /** รอบจ่ายย้อนหลัง (ไม่มีรายเคส) · ?year=YYYY */
  app.get("/api/df/payouts", requireRole("owner", "dentist"), (req: AuthedRequest, res) => {
    const year = String(req.query.year ?? "");
    const self = req.user!.role === "dentist";
    const list = getDb()
      .dfPayouts.filter((p) => p.clinicId === req.user!.clinicId && (!self || p.dentistId === req.user!.id) && (!/^\d{4}$/.test(year) || p.month.startsWith(`${year}-`)))
      .sort((a, b) => b.month.localeCompare(a.month))
      .map((p) => ({ ...payoutView(p), lines: undefined, days: undefined }));
    res.json(list);
  });

  /** ใบสรุปค่ามือหมอ (พิมพ์ให้ทันตแพทย์) */
  app.get("/api/df/payouts/:id", requireRole("owner", "dentist"), (req: AuthedRequest, res) => {
    const p = payoutFor(req, res);
    if (!p) return;
    const clinic = getDb().clinics.find((c) => c.id === p.clinicId)!;
    audit({ ...ctx(req), action: "VIEW_DF", target: `${p.month}:${p.dentistId}:slip` });
    const acct = accountOf(p.clinicId, p.dentistId);
    res.json({
      ...payoutView(p),
      clinic: { name: clinic.name, address: clinic.address, taxId: clinic.taxId, phone: clinic.phone },
      // บัญชีปัจจุบัน (จ่ายแล้วดู paidTo แทน)
      account: detailsOf(acct),
      accountUpdatedAt: acct?.updatedAt,
      accountSelfEdited: acct ? acct.updatedBy === p.dentistId : undefined,
    });
  });

  /** QR พร้อมเพย์ใส่ยอดของรอบนี้ — เจ้าของสแกนด้วยแอปธนาคารแล้วตรวจชื่อผู้รับก่อนโอน */
  app.get("/api/df/payouts/:id/promptpay", requireRole("owner"), async (req: AuthedRequest, res) => {
    const p = payoutFor(req, res);
    if (!p) return;
    if (p.status === "paid") return bad(res, 409, "รอบนี้บันทึกจ่ายแล้ว");
    // โอนยอดสุทธิหลังหักภาษี ณ ที่จ่าย
    const net = p.total - (p.wht?.amount ?? 0);
    if (net <= 0) return bad(res, 409, "รอบนี้ไม่มียอดต้องจ่าย");
    const target = accountOf(p.clinicId, p.dentistId)?.promptpay;
    if (!target) return bad(res, 409, "ทันตแพทย์ยังไม่ได้ตั้งพร้อมเพย์");
    const payload = promptPayPayload(target, net);
    audit({ ...ctx(req), action: "DF_PAYOUT", target: `${p.month}:${p.dentistId}:qr:${net}` });
    res.json({ payload, svg: await promptPaySvg(payload), amount: net, promptpay: target });
  });

  app.post("/api/df/payouts/:id/pay", requireRole("owner"), async (req: AuthedRequest, res) => {
    const p = payoutFor(req, res);
    if (!p) return;
    if (p.status === "paid") return bad(res, 409, "บันทึกจ่ายไปแล้ว");
    const paidAt = String(req.body?.paidAt ?? "");
    if (!/^\d{4}-\d{2}-\d{2}$/.test(paidAt) || Number.isNaN(Date.parse(paidAt)) || paidAt > localDate(new Date().toISOString())) return bad(res, 400, "วันที่จ่ายไม่ถูกต้อง (ห้ามเป็นวันในอนาคต)");
    if (paidAt < `${p.month}-01`) return bad(res, 400, "วันที่จ่ายต้องไม่ก่อนเดือนของรอบ");
    const method = req.body?.method;
    if (method !== "cash" && method !== "transfer") return bad(res, 400, "เลือกวิธีจ่าย");
    const ref = String(req.body?.ref ?? "").trim().slice(0, 100) || undefined;
    const note = String(req.body?.note ?? "").trim().slice(0, 500) || undefined;
    // โอน → เก็บบัญชีปลายทาง ณ วันจ่ายไว้ในรอบ (ใบสรุปจะแสดงบัญชีนี้แม้หมอเปลี่ยนบัญชีภายหลัง)
    const acct = accountOf(p.clinicId, p.dentistId);
    const paidTo = method === "transfer" ? detailsOf(acct) : undefined;
    // มีภาษีหัก ณ ที่จ่าย → ออกหนังสือรับรอง 50 ทวิ (จ่ายซ้ำหลังยกเลิกใช้เลขเดิม) · เก็บข้อมูลผู้จ่าย/ผู้ถูกหัก ณ วันจ่าย
    let whtCert = p.whtCert;
    if (p.wht && p.wht.amount > 0) {
      const clinic = getDb().clinics.find((c) => c.id === p.clinicId)!;
      const no = p.whtCert?.no ?? nextWhtCertNo(clinic, paidAt);
      whtCert = {
        no,
        payer: { name: clinic.name, ...(clinic.taxId ? { taxId: clinic.taxId } : {}), ...(clinic.address ? { address: clinic.address } : {}) },
        payee: { name: userName(p.dentistId) ?? "", ...taxOf(acct) },
      };
    }
    Object.assign(p, { status: "paid", paidAt, paidBy: req.user!.id, payMethod: method, payRef: ref, note, paidTo, whtCert });
    await save();
    audit({ ...ctx(req), action: "DF_PAYOUT", target: `${p.month}:${p.dentistId}:pay:${p.total}:${method}${p.whtCert ? `:wht ${p.wht!.amount}:${p.whtCert.no}` : ""}` });
    res.json(payoutView(p));
  });

  /** บันทึกจ่ายผิด → ยกเลิกการบันทึกจ่าย (ตัวเลขยังล็อกอยู่) */
  app.post("/api/df/payouts/:id/unpay", requireRole("owner"), async (req: AuthedRequest, res) => {
    const p = payoutFor(req, res);
    if (!p) return;
    if (p.status !== "paid") return bad(res, 409, "ยังไม่ได้บันทึกจ่าย");
    const was = `${p.paidAt}:${p.payMethod}`;
    Object.assign(p, { status: "closed", paidAt: undefined, paidBy: undefined, payMethod: undefined, payRef: undefined, note: undefined, paidTo: undefined });
    await save();
    audit({ ...ctx(req), action: "DF_PAYOUT", target: `${p.month}:${p.dentistId}:unpay:${was}` });
    res.json(payoutView(p));
  });

  /** เปิดรอบใหม่ (เช่น ลืมผูกค่าแล็บ) → กลับไปคำนวณสด · ทำได้เฉพาะที่ยังไม่บันทึกจ่าย */
  app.post("/api/df/payouts/:id/reopen", requireRole("owner"), async (req: AuthedRequest, res) => {
    const p = payoutFor(req, res);
    if (!p) return;
    if (p.status === "paid") return bad(res, 409, "บันทึกจ่ายแล้ว — ยกเลิกการบันทึกจ่ายก่อน");
    const db = getDb();
    db.dfPayouts = db.dfPayouts.filter((x) => x.id !== p.id);
    await save();
    audit({ ...ctx(req), action: "DF_PAYOUT", target: `${p.month}:${p.dentistId}:reopen:${p.total}` });
    res.json({ ok: true });
  });

  /** ส่งออก CSV (เปิดใน Excel ภาษาไทยได้ — มี BOM) · เดือนที่ปิดรอบแล้วใช้ตัวเลขที่ล็อกไว้ */
  app.get("/api/df/export", requireRole("owner", "dentist"), (req: AuthedRequest, res) => {
    const clinicId = req.user!.clinicId;
    const month = req.query.month;
    if (!validMonth(month)) return bad(res, 400, "เดือนไม่ถูกต้อง");
    const only = req.user!.role === "dentist" ? req.user!.id : (req.query.dentistId as string | undefined);
    const baht = (s: number) => (s / 100).toFixed(2);
    const esc = (v: unknown) => `"${String(v ?? "").replace(/"/g, '""')}"`;
    const rows = [["วันที่", "ทันตแพทย์", "ใบเสร็จ", "ผู้ป่วย", "รายการ", "หมวด", "ยอดสุทธิ", "ค่าวัสดุ", "ค่าแล็บ", "ฐานคำนวณ", "%", "DF", "สถานะรอบ"]];
    for (const d of dentistsOf(clinicId).filter((x) => !only || x.id === only)) {
      const r = summaryOf(clinicId, month, d.id);
      const status = r.payout ? (r.payout.status === "paid" ? `จ่ายแล้ว ${r.payout.paidAt}` : "ปิดรอบแล้ว") : "ยังไม่ปิดรอบ";
      for (const l of r.lines ?? [])
        rows.push([l.date, d.name, l.receiptNo ?? "", l.patientName ?? "", l.name, l.category, baht(l.net), baht(l.materialCost), baht(l.labCost), baht(l.base), String(l.percent), baht(l.df), status]);
      for (const day of r.days.filter((x) => x.topUp > 0))
        rows.push([day.date, d.name, "", "", "ประกันรายได้ขั้นต่ำ (จ่ายเพิ่ม)", "", "", "", "", "", "", baht(day.topUp), status]);
    }
    audit({ ...ctx(req), action: "VIEW_DF", target: `${month}:${only ?? "all"}:csv` });
    res.setHeader("Content-Type", "text/csv; charset=utf-8");
    res.setHeader("Content-Disposition", `attachment; filename="df-${month}.csv"`);
    res.send("\uFEFF" + rows.map((r) => r.map(esc).join(",")).join("\r\n"));
  });
}
