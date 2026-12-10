"use client";

import { Banknote, Download, FileText, HandCoins, Landmark, Lock, LockOpen, Printer, Settings2, TrendingUp, Undo2, Users } from "lucide-react";
import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { MoneyInput } from "@/components/billing/inputs";
import { Badge } from "@/components/ui/badge";
import { Button, buttonClass } from "@/components/ui/button";
import { Card, CardHeader, SURFACE } from "@/components/ui/card";
import { Dialog, DialogContent } from "@/components/ui/dialog";
import { Alert, EmptyState, Skeleton } from "@/components/ui/feedback";
import { PageHero } from "@/components/ui/page-hero";
import { StatCard } from "@/components/ui/stat-card";
import { Field, Input, Select } from "@/components/ui/input";
import { toast } from "@/components/ui/toast";
import { api, ApiError, downloadFile } from "@/lib/api";
import { cn } from "@/lib/cn";
import { thaiDate, todayTH } from "@/lib/format";
import { baht } from "@/lib/money";
import { useRole } from "@/lib/session";
import { DF_PAY_METHOD, type DfPayMethod, type DfPayoutMeta, type DfPeriod, type DfRule, type DfSummary, type DfWht, type PayeeAccount, WHT_FORM, type WhtForm } from "@/lib/types";
import { AccountLines, AccountsDialog, MyAccountCard } from "./PayeeAccounts";

const monthLabel = (m: string) => thaiDate(`${m}-01`, { month: "long", year: "numeric" });

/** ค่ามือหมอ: เจ้าของเห็นทุกคน + ตั้งกฎ · ทันตแพทย์เห็นของตัวเอง */
export function DfPage() {
  const role = useRole();
  const owner = role === "owner";
  const [month, setMonth] = useState(todayTH().slice(0, 7));
  const [list, setList] = useState<DfSummary[] | null>(null);
  const [selected, setSelected] = useState<string | null>(null);
  const [detail, setDetail] = useState<DfSummary | null>(null);
  const [rulesOpen, setRulesOpen] = useState(false);
  const [period, setPeriod] = useState<DfPeriod | null>(null);
  const [closeOpen, setCloseOpen] = useState(false);
  const [accountsOpen, setAccountsOpen] = useState(false);

  // เพิ่มค่าเพื่อโหลดใหม่ (หลังปิดรอบ/บันทึกจ่าย/แก้กฎ)
  const [tick, setTick] = useState(0);
  const load = useCallback(() => setTick((t) => t + 1), []);
  const reload = useCallback(() => {
    setDetail(null);
    setTick((t) => t + 1);
  }, []);
  // เปลี่ยนเดือนเร็วๆ: คำตอบของเดือนก่อนที่มาถึงทีหลังต้องไม่ทับเดือนที่เลือกอยู่
  useEffect(() => {
    let alive = true;
    api<{ dentists: DfSummary[]; period?: DfPeriod }>(`/api/df?month=${month}`).then((r) => {
      if (!alive) return;
      setList(r.dentists);
      setPeriod(r.period ?? null);
    });
    return () => {
      alive = false;
    };
  }, [month, tick]);
  // ทันตแพทย์: รายละเอียดของตัวเองมาในคำขอเดียว · เจ้าของ: โหลดเมื่อเลือกทันตแพทย์
  const shownId = owner ? selected : (list?.[0]?.dentistId ?? null);
  useEffect(() => {
    if (!owner || !selected) return;
    let alive = true;
    api<{ dentists: DfSummary[] }>(`/api/df?month=${month}&dentistId=${selected}`).then((r) => alive && setDetail(r.dentists[0]));
    return () => {
      alive = false;
    };
  }, [owner, selected, month, tick]);
  const current = owner ? (detail?.dentistId === selected ? detail : null) : (list?.[0] ?? null);

  async function exportCsv() {
    try {
      await downloadFile(`/api/df/export?month=${month}${owner && selected ? `&dentistId=${selected}` : ""}`, `df-${month}.csv`);
    } catch (e) {
      toast((e as ApiError).message, "error");
    }
  }

  const sum = (k: keyof Pick<DfSummary, "revenue" | "materialCost" | "labCost" | "df" | "topUp" | "total">) => (list ?? []).reduce((s, d) => s + d[k], 0);

  return (
    <div>
      <PageHero title="ค่ามือหมอ (DF)">
        <span className="text-ink-700">{owner ? "สรุปค่าตอบแทนทันตแพทย์ทุกคนประจำ" : "ค่าตอบแทนของฉันประจำ"}{monthLabel(month)}</span>
      </PageHero>
    <div className="mx-auto grid max-w-6xl gap-5 p-4 sm:p-6">
      <div className={cn(SURFACE, "flex flex-wrap items-end gap-3 p-3.5")}>
        <Field label="เดือน" className="w-44">
          {(p) => (
            <Input
              {...p}
              type="month"
              value={month}
              max={todayTH().slice(0, 7)}
              onChange={(e) => {
                if (!e.target.value) return;
                setMonth(e.target.value);
                setDetail(null); // รายละเอียดของเดือนเดิมไม่ค้าง
              }}
            />
          )}
        </Field>
        <p className="flex-1 pb-2 text-sm text-ink-500">
          คิดจากใบเสร็จที่ชำระแล้วใน{monthLabel(month)} · ฐาน = ยอดสุทธิ − ค่าวัสดุ − ค่าแล็บที่ผูกกับรายการ
        </p>
        {owner && (
          <Link href="/df/wht" className={buttonClass("secondary")}>
            <FileText />
            ภาษีหัก ณ ที่จ่าย
          </Link>
        )}
        {owner && (
          <Button variant="secondary" onClick={() => setAccountsOpen(true)}>
            <Landmark />
            บัญชีรับเงิน
          </Button>
        )}
        {owner && (
          <Button variant="secondary" onClick={() => setRulesOpen(true)}>
            <Settings2 />
            ตั้งกฎ DF
          </Button>
        )}
        <Button variant="secondary" onClick={exportCsv}>
          <Download />
          ส่งออก CSV
        </Button>
      </div>

      {!list && <Skeleton className="h-40" />}
      {!owner && list?.[0] && <MyAccountCard dentistId={list[0].dentistId} />}

      {owner && period && <PeriodBar period={period} onClose={() => setCloseOpen(true)} />}

      {owner && list && list.length > 0 && (
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <StatCard icon={Users} tone="blue" label="ทันตแพทย์" value={list.length} unit="คน" />
          <StatCard icon={TrendingUp} tone="green" label="รายได้จากเคส" value={`฿${baht(sum("revenue"))}`} />
          <StatCard icon={HandCoins} tone="violet" label="รวม DF" value={`฿${baht(sum("total"))}`} />
          <StatCard icon={Banknote} tone="amber" label="โอนสุทธิ" value={`฿${baht(list.reduce((t, d) => t + (d.net ?? d.total), 0))}`} />
        </div>
      )}

      {owner && list && (
        <div className={cn(SURFACE, "overflow-x-auto")}>
          <table className="w-full min-w-[900px] text-sm">
            <thead className="border-b border-navy-100 bg-navy-50/70 text-left text-xs text-navy-800">
              <tr>
                <th className="px-4 py-2.5 font-medium">ทันตแพทย์</th>
                <th className="px-4 py-2.5 text-right font-medium">รายได้</th>
                <th className="px-4 py-2.5 text-right font-medium">ค่าวัสดุ</th>
                <th className="px-4 py-2.5 text-right font-medium">ค่าแล็บ</th>
                <th className="px-4 py-2.5 text-right font-medium">DF ตาม %</th>
                <th className="px-4 py-2.5 text-right font-medium">ประกันขั้นต่ำ (จ่ายเพิ่ม)</th>
                <th className="px-4 py-2.5 text-right font-medium">รวม DF</th>
                <th className="px-4 py-2.5 text-right font-medium">หัก ณ ที่จ่าย</th>
                <th className="px-4 py-2.5 text-right font-medium">โอนสุทธิ</th>
                <th className="px-4 py-2.5 font-medium">สถานะ</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-navy-50">
              {list.map((d) => (
                <tr
                  key={d.dentistId}
                  onClick={() => setSelected(d.dentistId === selected ? null : d.dentistId)}
                  aria-selected={d.dentistId === selected}
                  className={cn("cursor-pointer hover:bg-navy-50/60", d.dentistId === selected && "bg-navy-50")}
                >
                  <td className="px-4 py-2.5">
                    <button className="text-left font-medium text-navy-800 hover:underline">{d.name}</button>
                  </td>
                  <td className="px-4 py-2.5 text-right font-mono">{baht(d.revenue)}</td>
                  <td className="px-4 py-2.5 text-right font-mono text-ink-500">{baht(d.materialCost)}</td>
                  <td className="px-4 py-2.5 text-right font-mono text-ink-500">{baht(d.labCost)}</td>
                  <td className="px-4 py-2.5 text-right font-mono">{baht(d.df)}</td>
                  <td className="px-4 py-2.5 text-right font-mono">{d.topUp ? baht(d.topUp) : "—"}</td>
                  <td className="px-4 py-2.5 text-right font-mono">{baht(d.total)}</td>
                  <td className="px-4 py-2.5 text-right font-mono text-ink-500">{d.wht?.amount ? baht(d.wht.amount) : "—"}</td>
                  <td className="px-4 py-2.5 text-right font-mono font-semibold text-navy-900">{baht(d.net ?? d.total)}</td>
                  <td className="px-4 py-2.5">
                    <PayoutBadge payout={d.payout} />
                  </td>
                </tr>
              ))}
            </tbody>
            <tfoot className="border-t border-ink-200 bg-navy-50/50">
              <tr>
                <td className="px-4 py-2.5 text-ink-500">รวม</td>
                <td className="px-4 py-2.5 text-right font-mono">{baht(sum("revenue"))}</td>
                <td className="px-4 py-2.5 text-right font-mono text-ink-500">{baht(sum("materialCost"))}</td>
                <td className="px-4 py-2.5 text-right font-mono text-ink-500">{baht(sum("labCost"))}</td>
                <td className="px-4 py-2.5 text-right font-mono">{baht(sum("df"))}</td>
                <td className="px-4 py-2.5 text-right font-mono">{baht(sum("topUp"))}</td>
                <td className="px-4 py-2.5 text-right font-mono">{baht(sum("total"))}</td>
                <td className="px-4 py-2.5 text-right font-mono text-ink-500">{baht(list.reduce((t, d) => t + (d.wht?.amount ?? 0), 0))}</td>
                <td className="px-4 py-2.5 text-right font-mono font-semibold text-navy-900">{baht(list.reduce((t, d) => t + (d.net ?? d.total), 0))}</td>
                <td />
              </tr>
            </tfoot>
          </table>
        </div>
      )}
      {owner && list && !selected && <p className="text-sm text-ink-500">แตะชื่อทันตแพทย์เพื่อดูรายวันและรายเคส</p>}

      {shownId && !current && <Skeleton className="h-64" />}
      {current && <DfDetail d={current} self={!owner} onChanged={reload} />}

      <Dialog open={rulesOpen} onOpenChange={setRulesOpen}>
        {rulesOpen && (
          <RulesDialog
            month={month}
            onSaved={() => {
              load();
              setDetail(null);
            }}
          />
        )}
      </Dialog>

      <Dialog open={accountsOpen} onOpenChange={setAccountsOpen}>
        {accountsOpen && <AccountsDialog />}
      </Dialog>

      <Dialog open={closeOpen} onOpenChange={setCloseOpen}>
        {closeOpen && period && (
          <CloseDialog
            period={period}
            onDone={() => {
              setCloseOpen(false);
              reload();
            }}
          />
        )}
      </Dialog>
    </div>
    </div>
  );
}

function DfDetail({ d, self, onChanged }: { d: DfSummary; self: boolean; onChanged: () => void }) {
  const lines = d.lines ?? [];
  return (
    <div className="grid gap-4">
      <PayoutPanel d={d} owner={!self} onChanged={onChanged} />
      {self && (
        <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
          <Stat label="รายได้จากเคสของฉัน" value={baht(d.revenue)} />
          <Stat label="หักค่าวัสดุ + ค่าแล็บ" value={baht(d.materialCost + d.labCost)} muted />
          <Stat label="DF รวมเดือนนี้" value={baht(d.total)} />
          <Stat label={d.wht?.amount ? `รับสุทธิ (หักภาษี ${d.wht.rate / 100}% ฿${baht(d.wht.amount)})` : "รับสุทธิ"} value={baht(d.net ?? d.total)} strong />
        </div>
      )}
      <p className="text-sm text-ink-600">
        กฎ: ค่าเริ่มต้น <b className="font-mono">{d.rule.defaultPercent}%</b>
        {Object.entries(d.rule.byCategory).map(([k, v]) => (
          <span key={k}>
            {" "}
            · {k} <b className="font-mono">{v}%</b>
          </span>
        ))}
        {d.rule.dailyMinimum > 0 && (
          <>
            {" "}
            · ประกันขั้นต่ำวันละ <b className="font-mono">{baht(d.rule.dailyMinimum)}</b>
          </>
        )}
        {d.wht && d.wht.rate > 0 && (
          <>
            {" "}
            · หักภาษี ณ ที่จ่าย <b className="font-mono">{d.wht.rate / 100}%</b> ({WHT_FORM[d.wht.form]})
          </>
        )}
      </p>

      <div className="grid gap-4 xl:grid-cols-[300px_minmax(0,1fr)] xl:items-start">
        <Card>
          <CardHeader title="รายวัน" description={`เข้าเวร ${d.days.length} วัน`} />
          <div className="max-h-[480px] overflow-y-auto">
            <table className="w-full text-sm">
              <thead className="sticky top-0 bg-white text-left text-xs text-ink-500">
                <tr>
                  <th className="px-4 py-2 font-medium">วันที่</th>
                  <th className="px-4 py-2 text-right font-medium">DF</th>
                  <th className="px-4 py-2 text-right font-medium">จ่ายเพิ่ม</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-navy-50">
                {d.days.map((x) => (
                  <tr key={x.date}>
                    <td className="px-4 py-1.5 whitespace-nowrap">{thaiDate(x.date, { day: "numeric", month: "short", weekday: "short" })}</td>
                    <td className="px-4 py-1.5 text-right font-mono">{baht(x.df)}</td>
                    <td className="px-4 py-1.5 text-right font-mono">{x.topUp ? <span className="text-navy-700">+{baht(x.topUp)}</span> : "—"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Card>

        {lines.length === 0 ? (
          <EmptyState title="ยังไม่มีเคสในเดือนนี้" />
        ) : (
          <div className={cn(SURFACE, "overflow-x-auto")}>
            <table className="w-full min-w-[720px] text-sm">
              <thead className="border-b border-navy-100 bg-navy-50/70 text-left text-xs text-navy-800">
                <tr>
                  <th className="px-3 py-2.5 font-medium">วันที่</th>
                  <th className="px-3 py-2.5 font-medium">ผู้ป่วย / รายการ</th>
                  <th className="px-3 py-2.5 text-right font-medium">สุทธิ</th>
                  <th className="px-3 py-2.5 text-right font-medium">หัก</th>
                  <th className="px-3 py-2.5 text-right font-medium">%</th>
                  <th className="px-3 py-2.5 text-right font-medium">DF</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-navy-50">
                {lines.map((l) => (
                  <tr key={l.itemId}>
                    <td className="px-3 py-2 whitespace-nowrap">{thaiDate(l.date, { day: "numeric", month: "short" })}</td>
                    <td className="px-3 py-2">
                      <div className="truncate">{l.name}</div>
                      <div className="text-xs text-ink-500">
                        {l.patientName} · <span className="font-mono">{l.receiptNo}</span>
                      </div>
                    </td>
                    <td className="px-3 py-2 text-right font-mono">{baht(l.net)}</td>
                    <td className="px-3 py-2 text-right font-mono text-ink-500">
                      {l.materialCost + l.labCost ? `−${baht(l.materialCost + l.labCost)}` : "—"}
                      {l.labCost > 0 && (
                        <Badge tone="navy" className="ml-1 px-1.5 py-0">
                          แล็บ
                        </Badge>
                      )}
                    </td>
                    <td className="px-3 py-2 text-right font-mono">{l.percent}</td>
                    <td className="px-3 py-2 text-right font-mono font-medium">{baht(l.df)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}

function Stat({ label, value, strong, muted }: { label: string; value: string; strong?: boolean; muted?: boolean }) {
  return (
    <Card className={cn("grid gap-1 px-4 py-3.5", strong && "bg-gradient-to-br from-white to-navy-50")}>
      <span className="text-sm text-ink-600">{label}</span>
      <span className={cn("text-2xl font-bold tabular-nums", strong ? "text-navy-700" : muted ? "text-ink-600" : "text-navy-950")}>฿{value}</span>
    </Card>
  );
}

/** ตั้งกฎ DF ต่อทันตแพทย์ + ทดลองคำนวณกับข้อมูลเดือนที่เลือกก่อนบันทึก */
function RulesDialog({ month, onSaved }: { month: string; onSaved: () => void }) {
  const [data, setData] = useState<{ categories: string[]; rules: DfRule[] } | null>(null);
  const [dentistId, setDentistId] = useState("");
  const [draft, setDraft] = useState<DfRule | null>(null);
  const [preview, setPreview] = useState<DfSummary | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    api<{ categories: string[]; rules: DfRule[] }>("/api/df/rules").then((r) => {
      setData(r);
      setDentistId(r.rules[0]?.dentistId ?? "");
      setDraft(r.rules[0] ?? null);
    });
  }, []);
  if (!data || !draft) return <DialogContent title="ตั้งกฎ DF">{<Skeleton className="m-5 h-40" />}</DialogContent>;
  const saved = data.rules.find((r) => r.dentistId === dentistId)!;
  const body = { defaultPercent: draft.defaultPercent, byCategory: draft.byCategory, dailyMinimum: draft.dailyMinimum, whtPercent: draft.whtPercent, whtForm: draft.whtForm };

  async function run(save: boolean) {
    setBusy(true);
    setError(null);
    try {
      if (save) {
        const r = await api<DfRule>(`/api/df/rules/${dentistId}`, { method: "PUT", body: JSON.stringify(body) });
        setData((d) => d && { ...d, rules: d.rules.map((x) => (x.dentistId === dentistId ? r : x)) });
        toast("บันทึกกฎ DF แล้ว");
        onSaved();
      } else {
        setPreview(await api<DfSummary>("/api/df/preview", { method: "POST", body: JSON.stringify({ dentistId, month, rule: body }) }));
      }
    } catch (e) {
      setError((e as ApiError).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <DialogContent title="ตั้งกฎค่ามือหมอ (DF)" description="% ตามหมวดหัตถการ (เว้นว่าง = ใช้ค่าเริ่มต้น) และประกันรายได้ขั้นต่ำต่อวันที่เข้าเวร" className="max-w-2xl">
      <div className="grid gap-4 overflow-y-auto p-5">
        <div className="grid gap-4 sm:grid-cols-3">
          <Field label="ทันตแพทย์" className="sm:col-span-3">
            {(p) => (
              <Select
                {...p}
                value={dentistId}
                onChange={(e) => {
                  setDentistId(e.target.value);
                  setDraft(data.rules.find((r) => r.dentistId === e.target.value)!);
                  setPreview(null);
                }}
              >
                {data.rules.map((r) => (
                  <option key={r.dentistId} value={r.dentistId}>
                    {r.name}
                  </option>
                ))}
              </Select>
            )}
          </Field>
          <Field label="% ค่าเริ่มต้น">
            {(p) => (
              <Input
                {...p}
                type="number"
                min={0}
                max={100}
                step={0.5}
                value={draft.defaultPercent}
                onChange={(e) => {
                  setDraft({ ...draft, defaultPercent: Number(e.target.value) });
                  setPreview(null);
                }}
                className="font-mono"
              />
            )}
          </Field>
          <Field label="ประกันขั้นต่ำต่อวัน (บาท)" hint="0 = ไม่มี" className="sm:col-span-2">
            {(p) => (
              <MoneyInput
                {...p}
                value={draft.dailyMinimum}
                onValue={(v) => {
                  setDraft({ ...draft, dailyMinimum: v });
                  setPreview(null);
                }}
              />
            )}
          </Field>
        </div>
        <div className="grid gap-4 rounded-lg border border-ink-200 p-3 sm:grid-cols-2">
          <Field label="ภาษีหัก ณ ที่จ่าย (%)" hint={draft.role === "owner" ? "เจ้าของคลินิก: ปกติไม่หัก (0%)" : "ค่าวิชาชีพอิสระ ปกติ 3% · 0 = ไม่หัก"}>
            {(p) => (
              <Input
                {...p}
                type="number"
                min={0}
                max={15}
                step={0.5}
                value={draft.whtPercent ?? 0}
                onChange={(e) => setDraft({ ...draft, whtPercent: Number(e.target.value) })}
                className="font-mono"
              />
            )}
          </Field>
          <Field label="แบบยื่น" hint="ทันตแพทย์รับในนามบริษัท → ภ.ง.ด.53">
            {(p) => (
              <Select {...p} value={draft.whtForm ?? "pnd3"} onChange={(e) => setDraft({ ...draft, whtForm: e.target.value as WhtForm })}>
                <option value="pnd3">ภ.ง.ด.3 (บุคคลธรรมดา)</option>
                <option value="pnd53">ภ.ง.ด.53 (นิติบุคคล)</option>
              </Select>
            )}
          </Field>
          <p className="text-xs text-ink-500 sm:col-span-2">คิดตอนปิดรอบ (รอบที่ปิดแล้วไม่เปลี่ยน) · ควรให้นักบัญชียืนยันอัตราและประเภทเงินได้</p>
        </div>
        <div className="grid gap-2 sm:grid-cols-2">
          {data.categories.map((c) => (
            <label key={c} className="flex items-center gap-2 text-sm">
              <span className="flex-1 text-ink-700">{c}</span>
              <Input
                aria-label={`% หมวด ${c}`}
                type="number"
                min={0}
                max={100}
                step={0.5}
                placeholder={String(draft.defaultPercent)}
                value={draft.byCategory[c] ?? ""}
                onChange={(e) => {
                  const byCategory = { ...draft.byCategory };
                  if (e.target.value === "") delete byCategory[c];
                  else byCategory[c] = Number(e.target.value);
                  setDraft({ ...draft, byCategory });
                  setPreview(null);
                }}
                className="h-9 w-24 text-right font-mono"
              />
              <span className="text-ink-400">%</span>
            </label>
          ))}
        </div>

        {preview && (
          <Alert tone="info">
            ทดลองคำนวณ{monthLabel(month)}: DF <b className="font-mono">{baht(preview.df)}</b> + จ่ายเพิ่ม <b className="font-mono">{baht(preview.topUp)}</b> = รวม{" "}
            <b className="font-mono">{baht(preview.total)}</b>
            <span className="block text-xs">ยังไม่บันทึก — ตัวเลขจริงตอนนี้ใช้กฎเดิม ({saved.defaultPercent}% ค่าเริ่มต้น)</span>
          </Alert>
        )}
        {error && <Alert>{error}</Alert>}
        <div className="flex flex-wrap justify-end gap-2">
          <Button variant="secondary" disabled={busy} onClick={() => run(false)}>
            ทดลองคำนวณ
          </Button>
          <Button disabled={busy} onClick={() => run(true)}>
            บันทึกกฎ
          </Button>
        </div>
      </div>
    </DialogContent>
  );
}

// ---------- รอบจ่าย ----------

function PayoutBadge({ payout }: { payout?: DfPayoutMeta | null }) {
  if (!payout) return <Badge>ยังไม่ปิดรอบ</Badge>;
  if (payout.status === "closed") return <Badge tone="warning">ปิดรอบแล้ว รอจ่าย</Badge>;
  return <Badge tone="success">จ่ายแล้ว {thaiDate(payout.paidAt!, { day: "numeric", month: "short" })}</Badge>;
}

/** แถบสถานะรอบของเดือน + ปุ่มปิดรอบ (เจ้าของ) */
function PeriodBar({ period, onClose }: { period: DfPeriod; onClose: () => void }) {
  const allClosed = period.closed > 0 && period.pending === 0;
  return (
    <div className={cn("flex flex-wrap items-center gap-3 rounded-xl border px-4 py-3 text-sm", allClosed ? "border-success/30 bg-success-soft/60" : "border-ink-200 bg-white")}>
      {allClosed ? <Lock className="size-4 text-success" /> : <LockOpen className="size-4 text-ink-500" />}
      <div className="min-w-0 flex-1">
        {allClosed ? (
          <p className="text-ink-800">
            ปิดรอบ{monthLabel(period.month)} แล้ว · ตัวเลขถูกล็อก แก้กฎหรือค่าวัสดุภายหลังไม่กระทบ · จ่ายแล้ว {period.paid}/{period.closed} คน
          </p>
        ) : (
          <>
            <p className="text-ink-800">
              {period.closed ? `ปิดรอบแล้ว ${period.closed} คน · ` : ""}ยังไม่ปิดรอบ{period.pending ? ` ${period.pending} คน` : ""} — ตัวเลขยังคำนวณสดและเปลี่ยนได้
            </p>
            {!period.canClose && period.reason && <p className="text-xs text-ink-500">{period.reason}</p>}
          </>
        )}
      </div>
      {!allClosed && (
        <Button onClick={onClose} disabled={!period.canClose}>
          <Lock />
          ปิดรอบเดือนนี้
        </Button>
      )}
    </div>
  );
}

function CloseDialog({ period, onDone }: { period: DfPeriod; onDone: () => void }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  return (
    <DialogContent title={`ปิดรอบค่ามือหมอ ${monthLabel(period.month)}`}>
      <div className="grid gap-4 p-5">
        <ul className="list-disc space-y-1 pl-5 text-sm text-ink-700">
          <li>ล็อกตัวเลขของทันตแพทย์ {period.pending} คน ตามกฎและข้อมูล ณ ตอนนี้</li>
          <li>หลังปิดรอบ แก้กฎ DF ค่าวัสดุ หรือค่าแล็บ จะไม่เปลี่ยนยอดของเดือนนี้</li>
          <li>ถ้าปิดผิด เปิดรอบใหม่ได้ทีละคน ตราบใดที่ยังไม่บันทึกจ่าย</li>
        </ul>
        {error && <Alert>{error}</Alert>}
        <div className="flex justify-end gap-2">
          <Button
            disabled={busy}
            onClick={async () => {
              setBusy(true);
              setError(null);
              try {
                const r = await api<{ closed: number }>("/api/df/close", { method: "POST", body: JSON.stringify({ month: period.month }) });
                toast(`ปิดรอบแล้ว ${r.closed} คน`);
                onDone();
              } catch (e) {
                setError((e as ApiError).message);
              } finally {
                setBusy(false);
              }
            }}
          >
            <Lock />
            {busy ? "กำลังปิดรอบ…" : "ยืนยันปิดรอบ"}
          </Button>
        </div>
      </div>
    </DialogContent>
  );
}

/** สถานะรอบของทันตแพทย์ 1 คน + บันทึกจ่าย / พิมพ์ใบสรุป / เปิดรอบใหม่ */
function PayoutPanel({ d, owner, onChanged }: { d: DfSummary; owner: boolean; onChanged: () => void }) {
  const p = d.payout;
  const [payOpen, setPayOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  if (!p) return owner ? null : <Alert tone="info">ยังไม่ปิดรอบ — ตัวเลขอาจเปลี่ยนได้จนกว่าเจ้าของคลินิกจะปิดรอบเดือนนี้</Alert>;

  async function act(path: "unpay" | "reopen", message: string) {
    setBusy(true);
    try {
      await api(`/api/df/payouts/${p!.id}/${path}`, { method: "POST", body: "{}" });
      toast(message);
      onChanged();
    } catch (e) {
      toast((e as ApiError).message, "error");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className={cn("flex flex-wrap items-center gap-3 rounded-xl border px-4 py-3 text-sm", p.status === "paid" ? "border-success/30 bg-success-soft/60" : "border-warning/30 bg-warning-soft/60")}>
      {p.status === "paid" ? <Banknote className="size-4 text-success" /> : <Lock className="size-4 text-warning" />}
      <p className="min-w-0 flex-1 text-ink-800">
        {p.status === "paid" ? (
          <>
            จ่ายแล้ว <b className="font-mono">฿{baht(d.net ?? d.total)}</b>
            {d.wht?.amount ? ` (DF ${baht(d.total)} หักภาษี ${baht(d.wht.amount)})` : ""} เมื่อ {thaiDate(p.paidAt!)} · {DF_PAY_METHOD[p.payMethod!]}
            {p.payRef ? ` (${p.payRef})` : ""}
            {p.paidByName ? ` · บันทึกโดย ${p.paidByName}` : ""}
          </>
        ) : (
          <>
            ปิดรอบแล้ว รอจ่าย <b className="font-mono">฿{baht(d.net ?? d.total)}</b>
            {d.wht?.amount ? ` (DF ${baht(d.total)} หักภาษี ${baht(d.wht.amount)})` : ""} · ปิดเมื่อ {thaiDate(p.closedAt.slice(0, 10))}
            {p.closedByName ? ` โดย ${p.closedByName}` : ""}
          </>
        )}
      </p>
      <Link href={`/df/payouts/${p.id}`} className={buttonClass("secondary", "sm")}>
        <Printer />
        ใบสรุปค่ามือหมอ
      </Link>
      {p.status === "paid" && !!d.wht?.amount && (
        <Link href={`/df/payouts/${p.id}/wht`} className={buttonClass("secondary", "sm")}>
          <FileText />
          50 ทวิ
        </Link>
      )}
      {owner && p.status === "closed" && (
        <>
          <Button size="sm" variant="ghost" disabled={busy} onClick={() => act("reopen", "เปิดรอบใหม่แล้ว — ตัวเลขกลับไปคำนวณสด")}>
            <LockOpen />
            เปิดรอบใหม่
          </Button>
          <Button size="sm" disabled={busy} onClick={() => setPayOpen(true)}>
            <Banknote />
            บันทึกจ่าย
          </Button>
        </>
      )}
      {owner && p.status === "paid" && (
        <Button size="sm" variant="ghost" disabled={busy} onClick={() => act("unpay", "ยกเลิกการบันทึกจ่ายแล้ว")}>
          <Undo2 />
          ยกเลิกการบันทึกจ่าย
        </Button>
      )}
      <Dialog open={payOpen} onOpenChange={setPayOpen}>
        {payOpen && (
          <PayDialog
            id={p.id}
            dentistId={d.dentistId}
            name={d.name}
            total={d.net ?? d.total}
            wht={d.wht}
            gross={d.total}
            onDone={() => {
              setPayOpen(false);
              onChanged();
            }}
          />
        )}
      </Dialog>
    </div>
  );
}

/** total = ยอดโอนสุทธิ (หลังหักภาษี ณ ที่จ่าย) */
function PayDialog({ id, dentistId, name, total, gross, wht, onDone }: { id: string; dentistId: string; name?: string; total: number; gross: number; wht?: DfWht; onDone: () => void }) {
  const [form, setForm] = useState<{ paidAt: string; method: DfPayMethod; ref: string; note: string }>({ paidAt: todayTH(), method: "transfer", ref: "", note: "" });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [account, setAccount] = useState<PayeeAccount | null>(null);
  const [qr, setQr] = useState<{ svg: string; promptpay: string } | null>(null);
  // หมอแก้บัญชีเองภายใน 30 วัน → เตือนให้ยืนยันก่อนโอน
  const [recentSelfEdit, setRecentSelfEdit] = useState(false);
  useEffect(() => {
    api<PayeeAccount>(`/api/df/accounts/${dentistId}`).then((a) => {
      setAccount(a);
      setRecentSelfEdit(!!a.selfEdited && !!a.updatedAt && Date.now() - Date.parse(a.updatedAt) < 30 * 864e5);
      if (a.promptpay && total > 0) api<{ svg: string; promptpay: string }>(`/api/df/payouts/${id}/promptpay`).then(setQr, () => undefined);
    }, () => undefined);
  }, [dentistId, id, total]);
  return (
    <DialogContent
      title="บันทึกจ่ายค่ามือหมอ"
      description={`${name ?? ""} · จ่ายสุทธิ ฿${baht(total)}${wht?.amount ? ` (DF ${baht(gross)} − ภาษีหัก ณ ที่จ่าย ${wht.rate / 100}% ${baht(wht.amount)})` : ""}`}
    >
      {!!wht?.amount && account && !account.taxId && (
        <Alert tone="warning" className="mx-5 mt-4">
          ทันตแพทย์ยังไม่มีเลขประจำตัวผู้เสียภาษีในระบบ — หนังสือรับรอง 50 ทวิ และ {WHT_FORM[wht.form]} ต้องใช้ (ใส่ได้ที่ “บัญชีรับเงิน” ก่อนบันทึกจ่าย)
        </Alert>
      )}
      {form.method === "transfer" && account && (
        <div className="grid gap-3 border-b border-ink-100 px-5 pt-4 pb-4">
          {account.accountNo || account.promptpay ? (
            <>
              <AccountLines a={account} copy />
              {qr && (
                <div className="flex flex-wrap items-center gap-4">
                  {/* SVG สร้างจาก API ของเราเอง (ไลบรารี qrcode) */}
                  <div className="size-44 shrink-0 rounded-lg border border-ink-200 bg-white p-1 [&>svg]:size-full" dangerouslySetInnerHTML={{ __html: qr.svg }} />
                  <p className="min-w-0 flex-1 text-xs text-ink-600">
                    สแกนด้วยแอปธนาคาร — ยอด <b className="font-mono">฿{baht(total)}</b> ใส่ไว้แล้ว ตรวจชื่อผู้รับในแอปให้ตรงกับ {name} ก่อนกดโอน แล้วกลับมาบันทึกจ่ายพร้อมเลขอ้างอิง
                  </p>
                </div>
              )}
              {recentSelfEdit && (
                <Alert tone="warning">
                  ทันตแพทย์แก้บัญชีเองเมื่อ {thaiDate(account.updatedAt!, { dateStyle: "medium", timeStyle: "short" })} — ยืนยันกับทันตแพทย์ก่อนโอน
                </Alert>
              )}
            </>
          ) : (
            <p className="text-sm text-ink-500">ทันตแพทย์ยังไม่ได้ใส่บัญชีรับเงิน (ใส่ได้ที่ปุ่ม “บัญชีรับเงิน”)</p>
          )}
        </div>
      )}
      <form
        className="grid gap-4 p-5"
        onSubmit={async (e) => {
          e.preventDefault();
          setBusy(true);
          setError(null);
          try {
            await api(`/api/df/payouts/${id}/pay`, { method: "POST", body: JSON.stringify(form) });
            toast("บันทึกจ่ายแล้ว");
            onDone();
          } catch (err) {
            setError((err as ApiError).message);
          } finally {
            setBusy(false);
          }
        }}
      >
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="วันที่จ่าย">{(p) => <Input {...p} type="date" value={form.paidAt} max={todayTH()} onChange={(e) => setForm({ ...form, paidAt: e.target.value })} />}</Field>
          <Field label="วิธีจ่าย">
            {(p) => (
              <Select {...p} value={form.method} onChange={(e) => setForm({ ...form, method: e.target.value as DfPayMethod })}>
                {Object.entries(DF_PAY_METHOD).map(([k, v]) => (
                  <option key={k} value={k}>
                    {v}
                  </option>
                ))}
              </Select>
            )}
          </Field>
        </div>
        <Field label="เลขอ้างอิง (ไม่บังคับ)" hint="เช่น เลขรายการโอน">
          {(p) => <Input {...p} value={form.ref} onChange={(e) => setForm({ ...form, ref: e.target.value })} maxLength={100} />}
        </Field>
        <Field label="หมายเหตุ (ไม่บังคับ)">{(p) => <Input {...p} value={form.note} onChange={(e) => setForm({ ...form, note: e.target.value })} maxLength={500} />}</Field>
        {error && <Alert>{error}</Alert>}
        <div className="flex justify-end">
          <Button type="submit" disabled={busy || !form.paidAt}>
            {busy ? "กำลังบันทึก…" : "บันทึกจ่าย"}
          </Button>
        </div>
      </form>
    </DialogContent>
  );
}
