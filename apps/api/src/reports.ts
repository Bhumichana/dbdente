/**
 * Dashboard รายได้และการดำเนินงาน (Phase 3)
 * เจ้าของเห็นทั้งคลินิก · ทันตแพทย์เห็นเฉพาะรายได้/นัดของตัวเอง · เคาน์เตอร์ใช้รายงานปิดยอดแทน
 */
import type { Express, Response } from "express";
import { requireRole, type AuthedRequest } from "./auth.js";
import { depositBalance } from "./billing.js";
import { localDate, revenueLines } from "./df.js";
import { onHand } from "./stock.js";
import { getDb } from "./store.js";
import { branchHeader, branchOf } from "./branches.js";

const bad = (res: Response, status: number, error: string) => void res.status(status).json({ error });
const isDate = (v: unknown): v is string => typeof v === "string" && /^\d{4}-\d{2}-\d{2}$/.test(v) && !Number.isNaN(Date.parse(v));
const addDays = (d: string, n: number) => {
  const x = new Date(`${d}T00:00:00Z`);
  x.setUTCDate(x.getUTCDate() + n);
  return x.toISOString().slice(0, 10);
};
const daysBetween = (a: string, b: string) => Math.round((Date.parse(b) - Date.parse(a)) / 864e5);

/**
 * สาขาของรายงาน: เจ้าของเลือก ?branch=all (ค่าเริ่มต้น) หรือ id สาขา · บทบาทอื่นเห็นเฉพาะสาขาที่ทำงานอยู่
 * คืน undefined = ทุกสาขา
 */
function reportBranch(req: AuthedRequest): string | undefined {
  if (req.user!.role !== "owner") return branchOf(req);
  const q = String(req.query.branch ?? "all");
  if (q === "all") return undefined;
  return getDb().branches.some((b) => b.id === q && b.clinicId === req.user!.clinicId) ? q : undefined;
}
const inBranch = (branchId: string | undefined) => <T extends { branchId: string }>(x: T) => !branchId || x.branchId === branchId;

export function registerReportRoutes(app: Express) {
  /**
   * รายงานบัตรเครดิต/เดบิตรายเดือน: ยอดรูด − ค่าธรรมเนียม (MDR) = ยอดที่ธนาคารโอนเข้า
   * แยกตามเครื่อง EDC · ใบที่ยกเลิกไม่นับ · รายการทีละใบใช้ตามหาเวลาลูกค้าโต้แย้งรายการ
   */
  app.get("/api/reports/cards", requireRole("owner", "receptionist"), (req: AuthedRequest, res) => {
    const month = String(req.query.month ?? "");
    if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) return bad(res, 400, "ระบุเดือน YYYY-MM");
    const db = getDb();
    const clinic = db.clinics.find((c) => c.id === req.user!.clinicId)!;
    const terminals = clinic.edcTerminals ?? [];
    const branchId = reportBranch(req);
    const rows = db.invoices
      .filter(inBranch(branchId))
      .filter((i) => i.clinicId === clinic.id && i.status === "paid" && i.paidAt && localDate(i.paidAt).startsWith(month))
      .sort((a, b) => a.paidAt!.localeCompare(b.paidAt!))
      .flatMap((i) =>
        i.payments
          .filter((p) => p.method === "card")
          .map((p) => ({
            invoiceId: i.id,
            paidAt: i.paidAt!,
            receiptNo: i.receiptNo,
            terminalId: p.card?.terminalId,
            terminalName: terminals.find((t) => t.id === p.card?.terminalId)?.name ?? "ไม่ระบุเครื่อง",
            brand: p.card?.brand,
            type: p.card?.type,
            last4: p.card?.last4 ?? p.ref,
            approval: p.card?.approval,
            amount: p.amount,
            fee: p.card?.fee ?? 0,
          })),
      );
    const byTerminal = new Map<string, { terminalId?: string; name: string; count: number; amount: number; fee: number; credit: number; debit: number }>();
    for (const r of rows) {
      const k = r.terminalId ?? "";
      const g = byTerminal.get(k) ?? { ...(r.terminalId ? { terminalId: r.terminalId } : {}), name: r.terminalName, count: 0, amount: 0, fee: 0, credit: 0, debit: 0 };
      g.count++;
      g.amount += r.amount;
      g.fee += r.fee;
      if (r.type === "debit") g.debit += r.amount;
      else g.credit += r.amount;
      byTerminal.set(k, g);
    }
    const terminalsOut = [...byTerminal.values()].map((g) => ({ ...g, net: g.amount - g.fee }));
    const amount = rows.reduce((s, r) => s + r.amount, 0);
    const fee = rows.reduce((s, r) => s + r.fee, 0);
    res.json({ month, branchId: branchId ?? "all", rows, terminals: terminalsOut, totals: { count: rows.length, amount, fee, net: amount - fee } });
  });

  /**
   * รายงานภาษีขายรายเดือน (คลินิกจด VAT): ใบกำกับภาษีที่ออกในเดือน เรียงตามเลขที่
   * ใบที่ยกเลิกยังแสดง (คงเลขไว้ในชุด) แต่ไม่นับยอด
   */
  app.get("/api/reports/sales-tax", requireRole("owner", "receptionist"), (req: AuthedRequest, res) => {
    const month = String(req.query.month ?? "");
    if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) return bad(res, 400, "ระบุเดือน YYYY-MM");
    const db = getDb();
    const clinic = db.clinics.find((c) => c.id === req.user!.clinicId)!;
    const branchId = reportBranch(req);
    const head = branchHeader(clinic, branchId);
    const rows = db.invoices
      .filter(inBranch(branchId))
      .filter((i) => i.clinicId === clinic.id && i.taxInvoiceNo && i.paidAt && localDate(i.paidAt).startsWith(month))
      .sort((a, b) => a.taxInvoiceNo!.localeCompare(b.taxInvoiceNo!))
      .map((i) => {
        const counted = i.status !== "void";
        return {
          id: i.id,
          date: localDate(i.paidAt!),
          taxInvoiceNo: i.taxInvoiceNo!,
          receiptNo: i.receiptNo,
          buyerName: i.buyer?.name ?? "",
          buyerTaxId: i.buyer?.taxId,
          buyerBranchNo: i.buyer?.branchNo,
          status: i.status,
          base: counted ? i.vat!.base : 0,
          vat: counted ? i.vat!.amount : 0,
          exempt: counted ? i.vat!.exempt : 0,
          total: counted ? i.total : 0,
        };
      });
    const sum = (k: "base" | "vat" | "exempt" | "total") => rows.reduce((s, r) => s + r[k], 0);
    res.json({
      month,
      vatRegistered: !!clinic.vatRegistered,
      branchId: branchId ?? "all",
      // ทุกสาขา = ใช้หัวสำนักงานใหญ่ · รายงานรายสาขา = ที่อยู่/เลขสาขาของสาขานั้น
      seller: { name: clinic.name, taxId: clinic.taxId, branchNo: head.branchNo, address: head.address, branchName: branchId ? head.branchName : undefined },
      rows,
      totals: { base: sum("base"), vat: sum("vat"), exempt: sum("exempt"), total: sum("total"), count: rows.filter((r) => r.status !== "void").length, voided: rows.filter((r) => r.status === "void").length },
    });
  });

  app.get("/api/reports/summary", requireRole("owner", "dentist"), (req: AuthedRequest, res) => {
    const { from, to } = req.query;
    if (!isDate(from) || !isDate(to) || to < from || daysBetween(from, to) > 366) return bad(res, 400, "ช่วงวันที่ไม่ถูกต้อง (ไม่เกิน 1 ปี)");
    const db = getDb();
    const clinicId = req.user!.clinicId;
    const own = req.user!.role === "dentist" ? req.user!.id : undefined;
    const mine = <T extends { dentistId?: string }>(x: T) => !own || x.dentistId === own;
    // ทันตแพทย์เห็นรายได้ของตัวเองทุกสาขา
    const branchId = own ? undefined : reportBranch(req);
    const here = inBranch(branchId);

    const lines = revenueLines(clinicId, from, to).filter(mine).filter(here);
    const len = daysBetween(from, to) + 1;
    const prevTo = addDays(from, -1);
    const prev = revenueLines(clinicId, addDays(prevTo, -(len - 1)), prevTo).filter(mine).filter(here);

    const byDay = Array.from({ length: len }, (_, i) => ({ date: addDays(from, i), revenue: 0 }));
    for (const l of lines) byDay[daysBetween(from, l.date)].revenue += l.net;

    const group = (key: (l: (typeof lines)[number]) => string) => {
      const m = new Map<string, number>();
      for (const l of lines) m.set(key(l), (m.get(key(l)) ?? 0) + l.net);
      return [...m].map(([label, revenue]) => ({ label, revenue })).sort((a, b) => b.revenue - a.revenue);
    };
    const userName = (id?: string) => db.users.find((u) => u.id === id)?.name ?? "ไม่ระบุ";

    const appts = db.appointments.filter((a) => a.clinicId === clinicId && mine(a) && here(a) && a.start.slice(0, 10) >= from && a.start.slice(0, 10) <= to);
    const done = appts.filter((a) => a.status === "done").length;
    const noShow = appts.filter((a) => a.status === "no_show").length;
    const visitPatients = new Set(appts.filter((a) => a.status === "done").map((a) => a.patientId));
    const newPatients = db.patients.filter(
      (p) => p.clinicId === clinicId && p.createdAt && localDate(p.createdAt) >= from && localDate(p.createdAt) <= to && (!own || visitPatients.has(p.id)),
    ).length;
    const revenue = lines.reduce((s, l) => s + l.net, 0);

    res.json({
      from,
      to,
      scope: own ? "self" : "clinic",
      branchId: branchId ?? "all",
      byBranch: own || branchId ? [] : (() => {
        const m = new Map<string, number>();
        for (const l of lines) m.set(l.branchId, (m.get(l.branchId) ?? 0) + l.net);
        return db.branches
          .filter((b) => b.clinicId === clinicId && (m.has(b.id) || b.active !== false))
          .map((b) => ({ id: b.id, label: b.name, revenue: m.get(b.id) ?? 0 }))
          .sort((a, b) => b.revenue - a.revenue);
      })(),
      kpis: {
        revenue,
        prevRevenue: prev.reduce((s, l) => s + l.net, 0),
        visits: done,
        avgPerVisit: done ? Math.round(revenue / done) : 0,
        newPatients,
        noShow,
        showRate: done + noShow ? done / (done + noShow) : null,
      },
      byDay,
      byDentist: own ? [] : group((l) => userName(l.dentistId)),
      byCategory: group((l) => l.category),
      topProcedures: group((l) => l.name).slice(0, 8),
      // สิ่งที่ต้องติดตาม (เจ้าของเท่านั้น)
      watch: own
        ? undefined
        : {
            outstanding: db.invoices.filter((i) => i.clinicId === clinicId && here(i) && i.status === "draft").reduce((s, i) => s + i.total, 0),
            deposits: [...new Set(db.invoices.filter((i) => i.clinicId === clinicId && i.kind === "deposit").map((i) => i.patientId))].reduce(
              (s, pid) => s + Math.max(0, depositBalance(pid)),
              0,
            ),
            labOverdue: db.labCases.filter((c) => c.clinicId === clinicId && here(c) && (c.status === "sent" || c.status === "remake") && c.dueDate < localDate(new Date().toISOString())).length,
            stockLow: db.stockItems.filter((i) => i.clinicId === clinicId && i.active !== false && onHand(i, branchId) <= i.reorderPoint).length,
          },
    });
  });
}
