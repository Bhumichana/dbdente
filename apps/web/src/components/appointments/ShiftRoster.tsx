"use client";

import { SURFACE } from "@/components/ui/card";
import { CalendarCheck, CalendarDays, CalendarRange, CalendarX2, ChevronLeft, ChevronRight, Clock, Copy, Info, Plus, UserRound } from "lucide-react";
import Link from "next/link";
import { useCallback, useEffect, useState, type FormEvent } from "react";
import { Button, buttonClass } from "@/components/ui/button";
import { Dialog, DialogContent } from "@/components/ui/dialog";
import { Alert } from "@/components/ui/feedback";
import { PageHero } from "@/components/ui/page-hero";
import { StatCard } from "@/components/ui/stat-card";
import { Field, Input, Select } from "@/components/ui/input";
import { toast } from "@/components/ui/toast";
import { api } from "@/lib/api";
import { addDays, dentistColor, hhmm, nowLocal, toMin, useClinicRefs, weekStart } from "@/lib/clinic";
import { cn } from "@/lib/cn";
import { thaiDate } from "@/lib/format";
import { useSocketEvent } from "@/lib/realtime";
import { useRole, useSession } from "@/lib/session";
import type { Chair, Dentist, Shift } from "@/lib/types";

/** เวลาที่ลงเวรได้ 07:00–22:00 ทีละ 15 นาที (ตรงกับ API) */
const TIMES = Array.from({ length: (22 - 7) * 4 + 1 }, (_, i) => hhmm(7 * 60 + i * 15));
const hours = (list: Shift[]) => list.reduce((m, s) => m + toMin(s.end) - toMin(s.start), 0) / 60;
const fmtHours = (h: number) => `${Number.isInteger(h) ? h : h.toFixed(1)} ชม.`;

type Edit = { shift?: Shift; dentistId?: string; date: string };

export function ShiftRoster() {
  const role = useRole();
  const me = useSession((s) => s.user?.id);
  const canEdit = role === "owner" || role === "receptionist";
  const { dentists, chairs } = useClinicRefs();
  const [from, setFrom] = useState(() => weekStart(nowLocal().slice(0, 10)));
  const [shifts, setShifts] = useState<Shift[] | null>(null);
  const [edit, setEdit] = useState<Edit | null>(null);
  const [copying, setCopying] = useState(false);
  const today = nowLocal().slice(0, 10);

  const load = useCallback(() => api<Shift[]>(`/api/shifts?from=${from}&days=7`).then(setShifts), [from]);
  useEffect(() => {
    load();
  }, [load]);
  useSocketEvent("schedule:changed", load, load);

  const days = Array.from({ length: 7 }, (_, i) => addDays(from, i));
  // หมอที่ปิดใช้งานแล้วแต่ยังมีเวรในสัปดาห์นี้ → แสดงด้วย
  const rows: Dentist[] = [
    ...dentists,
    ...[...new Map((shifts ?? []).filter((s) => !dentists.some((d) => d.id === s.dentistId)).map((s) => [s.dentistId, { id: s.dentistId, name: s.dentistName ?? "—" }])).values()],
  ];
  const range = `${thaiDate(from, { day: "numeric", month: "short" })} – ${thaiDate(addDays(from, 6), { day: "numeric", month: "short", year: "numeric" })}`;
  const cell = (dentistId: string, d: string) => (shifts ?? []).filter((s) => s.dentistId === dentistId && s.date === d);

  async function copyLastWeek() {
    if (!confirm(`คัดลอกเวรจากสัปดาห์ ${thaiDate(addDays(from, -7), { day: "numeric", month: "short" })} – ${thaiDate(addDays(from, -1), { day: "numeric", month: "short" })} มาสัปดาห์นี้?\nเวรที่ชนกับของเดิมจะถูกข้าม`)) return;
    setCopying(true);
    try {
      const r = await api<{ created: number; skipped: number }>("/api/shifts/copy-week", { method: "POST", body: JSON.stringify({ from: addDays(from, -7), to: from }) });
      toast(`คัดลอก ${r.created} เวร${r.skipped ? ` · ข้าม ${r.skipped} เวรที่ชนกัน` : ""}`);
      load();
    } catch (e) {
      toast((e as Error).message, "error");
    } finally {
      setCopying(false);
    }
  }

  const list = shifts ?? [];
  const onDuty = new Set(list.map((s) => s.dentistId)).size;
  const todayList = list.filter((s) => s.date === today);
  const emptyDays = shifts ? days.filter((d) => !list.some((s) => s.date === d)).length : 0;
  const thisWeek = days.includes(today);

  return (
    <div className="flex min-h-full flex-col">
      <PageHero
        title="ตารางเวรทันตแพทย์"
        compact
        actions={
          <Link href="/appointments" className={cn(buttonClass("secondary"), "rounded-xl")}>
            <CalendarDays />
            ปฏิทินนัด
          </Link>
        }
      >
        <span className="flex items-center gap-1.5 text-ink-700">
          <CalendarRange className="size-4 text-navy-700" />
          {range}
        </span>
        <span className="rounded-full bg-navy-50 px-3 py-0.5 text-sm font-medium text-navy-700 ring-1 ring-navy-100">
          <span className="tabular-nums">{list.length}</span> เวร
        </span>
      </PageHero>

      <div className="mx-auto grid w-full max-w-7xl gap-4 p-4 sm:p-6">
        <div className={cn(SURFACE, "flex flex-wrap items-center gap-2 p-2.5")}>
          <div className="flex items-center gap-1">
            <Button variant="secondary" size="icon" className="rounded-xl" aria-label="สัปดาห์ก่อน" onClick={() => setFrom(addDays(from, -7))}>
              <ChevronLeft />
            </Button>
            <Button variant="secondary" size="icon" className="rounded-xl" aria-label="สัปดาห์ถัดไป" onClick={() => setFrom(addDays(from, 7))}>
              <ChevronRight />
            </Button>
          </div>
          <span className="px-2 font-semibold text-navy-950">{range}</span>
          {thisWeek ? (
            <span className="rounded-full bg-navy-50 px-2.5 py-0.5 text-xs font-medium text-navy-700">สัปดาห์นี้</span>
          ) : (
            <Button variant="secondary" className="rounded-xl" onClick={() => setFrom(weekStart(today))}>
              กลับสัปดาห์นี้
            </Button>
          )}
          <span className="flex-1" />
          {canEdit && (
            <Button variant="secondary" className="rounded-xl" onClick={copyLastWeek} disabled={copying}>
              <Copy />
              คัดลอกจากสัปดาห์ก่อน
            </Button>
          )}
        </div>

        <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
          <StatCard
            compact
            icon={UserRound}
            tone={onDuty ? "blue" : "gray"}
            label="ทันตแพทย์เข้าเวร"
            value={shifts ? onDuty : null}
            unit={`/ ${rows.length} คน`}
          />
          <StatCard compact icon={Clock} tone={list.length ? "violet" : "gray"} label="รวมชั่วโมงเวร" value={shifts ? (list.length ? hours(list).toLocaleString("th-TH", { maximumFractionDigits: 1 }) : 0) : null} unit="ชม." />
          <StatCard
            compact
            icon={CalendarCheck}
            tone={thisWeek && todayList.length ? "green" : "gray"}
            label="เวรวันนี้"
            value={shifts ? (thisWeek ? todayList.length : "—") : null}
            unit={thisWeek ? "เวร" : undefined}
            note={thisWeek ? (todayList.length ? [...new Set(todayList.map((s) => s.dentistName ?? ""))].filter(Boolean).join(", ") : "ไม่มีหมอลงเวร") : "ไม่ใช่สัปดาห์นี้"}
          />
          <StatCard
            compact
            icon={CalendarX2}
            tone={emptyDays ? "amber" : "green"}
            label="วันที่ยังไม่มีเวร"
            value={shifts ? emptyDays : null}
            unit="วัน"
            note={emptyDays ? "นัดวันนั้นจะไม่ถูกเตือนเรื่องเวร" : "ลงเวรครบทุกวัน"}
          />
        </div>

        <p className="flex items-start gap-2 rounded-2xl bg-white/60 px-4 py-2.5 text-sm text-ink-600 ring-1 ring-navy-100">
          <Info className="mt-0.5 size-4 shrink-0 text-navy-600" />
          <span>
            วันที่ลงเวรไว้แล้ว การนัดผู้ป่วยนอกเวรของหมอจะถูกถามยืนยันก่อน · วันที่ยังไม่มีเวรของใครเลยจะไม่เตือน
            {canEdit ? " · คลิกช่องว่างเพื่อลงเวร คลิกเวรเพื่อแก้ไข" : ""}
          </span>
        </p>

        <div className={cn(SURFACE, "overflow-x-auto")}>
          <table className="w-full min-w-[880px] table-fixed border-collapse text-sm">
            <thead>
              <tr className="border-b border-navy-100 bg-navy-50/60 text-left">
                <th className="w-48 px-4 py-2.5 font-semibold text-navy-900">ทันตแพทย์</th>
                {days.map((d) => (
                  <th key={d} className="px-2 py-2.5 font-medium text-ink-600">
                    <span className={cn("inline-flex flex-col leading-tight", d === today && "rounded-lg bg-gradient-to-b from-navy-500 to-navy-700 px-2.5 py-1 text-white shadow-sm")}>
                      <span className="text-xs opacity-80">{thaiDate(d, { weekday: "short" })}</span>
                      <span className="font-semibold">{thaiDate(d, { day: "numeric", month: "short" })}</span>
                    </span>
                  </th>
                ))}
                <th className="w-20 px-3 py-2.5 text-right font-semibold text-navy-900">รวม</th>
              </tr>
            </thead>
            <tbody>
              {shifts === null ? (
                <tr>
                  <td colSpan={9} className="px-3 py-8 text-center text-ink-500">
                    กำลังโหลด…
                  </td>
                </tr>
              ) : rows.length === 0 ? (
                <tr>
                  <td colSpan={9} className="px-3 py-8 text-center text-ink-500">
                    ยังไม่มีทันตแพทย์ในระบบ — เพิ่มได้ที่หน้าตั้งค่า
                  </td>
                </tr>
              ) : (
                rows.map((d) => {
                  const week = list.filter((s) => s.dentistId === d.id);
                  return (
                    <tr key={d.id} className={cn("border-b border-navy-50 align-top last:border-0", d.id === me && "bg-navy-50/40")}>
                      <td className="px-4 py-2.5">
                        <span className="flex items-center gap-2.5 font-medium text-navy-950">
                          <span className={cn("size-3 shrink-0 rounded-full ring-2 ring-white shadow", dentistColor(dentists, d.id).dot)} />
                          <span className="truncate">{d.name}</span>
                        </span>
                        {d.id === me && <span className="ml-5.5 rounded-full bg-navy-100 px-2 py-px text-[11px] font-medium text-navy-700">เวรของฉัน</span>}
                      </td>
                      {days.map((day) => {
                        const cellList = cell(d.id, day);
                        return (
                          <td
                            key={day}
                            className={cn("group h-16 px-1.5 py-1.5", day === today && "bg-navy-50/70", canEdit && "cursor-cell hover:bg-navy-50")}
                            onClick={(e) => canEdit && e.target === e.currentTarget && setEdit({ dentistId: d.id, date: day })}
                          >
                            <div className="grid gap-1">
                              {cellList.map((s) => (
                                <button
                                  key={s.id}
                                  type="button"
                                  disabled={!canEdit}
                                  onClick={() => setEdit({ shift: s, date: s.date })}
                                  title={s.note}
                                  className={cn("rounded-lg border-l-[3px] px-2 py-1 text-left text-xs leading-tight", dentistColor(dentists, d.id).block, canEdit && "hover:shadow-md")}
                                >
                                  <span className="block font-semibold tabular-nums">
                                    {s.start}–{s.end}
                                  </span>
                                  {(s.chairName || s.note) && <span className="block truncate opacity-75">{[s.chairName, s.note].filter(Boolean).join(" · ")}</span>}
                                </button>
                              ))}
                              {canEdit && (
                                <button
                                  type="button"
                                  aria-label={`ลงเวร ${d.name} ${thaiDate(day)}`}
                                  onClick={() => setEdit({ dentistId: d.id, date: day })}
                                  className="flex h-6 items-center justify-center rounded-lg border border-dashed border-navy-200 text-navy-500 opacity-0 group-hover:opacity-100 hover:bg-white hover:text-navy-700 focus-visible:opacity-100"
                                >
                                  <Plus className="size-3.5" />
                                </button>
                              )}
                            </div>
                          </td>
                        );
                      })}
                      <td className="px-3 py-2.5 text-right">
                        {week.length ? <span className="font-semibold text-navy-950 tabular-nums">{fmtHours(hours(week))}</span> : <span className="text-ink-400">—</span>}
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>

      <Dialog open={!!edit} onOpenChange={(o) => !o && setEdit(null)}>
        {edit && (
          <ShiftDialog
            key={edit.shift?.id ?? `${edit.dentistId}:${edit.date}`}
            edit={edit}
            dentists={dentists}
            chairs={chairs}
            onDone={() => {
              setEdit(null);
              load();
            }}
          />
        )}
      </Dialog>
    </div>
  );
}

function ShiftDialog({ edit, dentists, chairs, onDone }: { edit: Edit; dentists: Dentist[]; chairs: Chair[]; onDone: () => void }) {
  const s = edit.shift;
  const [f, setF] = useState({
    dentistId: s?.dentistId ?? edit.dentistId ?? dentists[0]?.id ?? "",
    date: s?.date ?? edit.date,
    start: s?.start ?? "09:00",
    end: s?.end ?? "18:00",
    chairId: s?.chairId ?? "",
    note: s?.note ?? "",
    repeatWeeks: 0,
  });
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const set = <K extends keyof typeof f>(k: K, v: (typeof f)[K]) => setF((x) => ({ ...x, [k]: v }));

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (toMin(f.end) <= toMin(f.start)) return setError("เวลาเลิกต้องหลังเวลาเริ่ม");
    setBusy(true);
    setError(null);
    try {
      const body = { dentistId: f.dentistId, date: f.date, start: f.start, end: f.end, chairId: f.chairId, note: f.note };
      if (s) await api(`/api/shifts/${s.id}`, { method: "PUT", body: JSON.stringify(body) });
      else await api("/api/shifts", { method: "POST", body: JSON.stringify({ ...body, repeatWeeks: f.repeatWeeks }) });
      toast(s ? "แก้ไขเวรแล้ว" : `ลงเวร ${f.start}–${f.end}${f.repeatWeeks ? ` ${f.repeatWeeks + 1} สัปดาห์` : ""}`);
      onDone();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  async function remove() {
    if (!s || !confirm(`ลบเวร ${s.dentistName} ${thaiDate(s.date)} ${s.start}–${s.end}?`)) return;
    setBusy(true);
    try {
      const r = await api<{ affectedAppointments: number }>(`/api/shifts/${s.id}`, { method: "DELETE" });
      toast(r.affectedAppointments ? `ลบเวรแล้ว · มีนัด ${r.affectedAppointments} รายการในช่วงนี้ — ตรวจสอบ/เลื่อนนัดในปฏิทิน` : "ลบเวรแล้ว", r.affectedAppointments ? "error" : undefined);
      onDone();
    } catch (err) {
      setError((err as Error).message);
      setBusy(false);
    }
  }

  const h = Math.max(0, toMin(f.end) - toMin(f.start)) / 60;
  return (
    <DialogContent title={s ? "แก้ไขเวร" : "ลงเวร"} description={thaiDate(f.date, { weekday: "long", day: "numeric", month: "long", year: "numeric" })}>
      <form onSubmit={submit} className="grid gap-3 overflow-y-auto px-5 pt-3 pb-5">
        {error && <Alert tone="danger">{error}</Alert>}
        <Field label="ทันตแพทย์">
          {(p) => (
            <Select {...p} value={f.dentistId} onChange={(e) => set("dentistId", e.target.value)} required>
              {dentists.map((d) => (
                <option key={d.id} value={d.id}>
                  {d.name}
                </option>
              ))}
              {s && !dentists.some((d) => d.id === s.dentistId) && <option value={s.dentistId}>{s.dentistName}</option>}
            </Select>
          )}
        </Field>
        <div className="grid grid-cols-3 gap-3">
          <Field label="วันที่">{(p) => <Input {...p} type="date" value={f.date} onChange={(e) => e.target.value && set("date", e.target.value)} required />}</Field>
          <Field label="เริ่ม">
            {(p) => (
              <Select {...p} value={f.start} onChange={(e) => set("start", e.target.value)}>
                {TIMES.slice(0, -1).map((t) => (
                  <option key={t}>{t}</option>
                ))}
              </Select>
            )}
          </Field>
          <Field label="เลิก" hint={h ? fmtHours(h) : undefined}>
            {(p) => (
              <Select {...p} value={f.end} onChange={(e) => set("end", e.target.value)}>
                {TIMES.slice(1).map((t) => (
                  <option key={t}>{t}</option>
                ))}
              </Select>
            )}
          </Field>
        </div>
        <div className="flex flex-wrap gap-1.5">
          {(
            [
              ["เช้า", "09:00", "12:00"],
              ["บ่าย", "13:00", "17:00"],
              ["เย็น", "17:00", "20:00"],
              ["ทั้งวัน", "09:00", "18:00"],
            ] as const
          ).map(([l, a, b]) => (
            <button
              key={l}
              type="button"
              onClick={() => setF((x) => ({ ...x, start: a, end: b }))}
              className={cn("rounded-full border px-2.5 py-0.5 text-xs", f.start === a && f.end === b ? "border-navy-700 bg-navy-700 text-white" : "border-ink-200 text-ink-600 hover:bg-navy-50")}
            >
              {l} {a}–{b}
            </button>
          ))}
        </div>
        <Field label="เก้าอี้ประจำเวร" hint="ไม่บังคับ · ใช้กันเก้าอี้ชนกันระหว่างหมอ">
          {(p) => (
            <Select {...p} value={f.chairId} onChange={(e) => set("chairId", e.target.value)}>
              <option value="">ไม่ระบุ</option>
              {chairs.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </Select>
          )}
        </Field>
        <Field label="หมายเหตุ">{(p) => <Input {...p} value={f.note} maxLength={200} onChange={(e) => set("note", e.target.value)} placeholder="เช่น ออกหน่วย / แทนเวร" />}</Field>
        {!s && (
          <Field label="ทำซ้ำทุกสัปดาห์" hint={f.repeatWeeks ? `ลงวัน${thaiDate(f.date, { weekday: "long" })} ถึง ${thaiDate(addDays(f.date, f.repeatWeeks * 7))} · ถ้าชนสักสัปดาห์จะไม่สร้างเลย` : undefined}>
            {(p) => (
              <Select {...p} value={f.repeatWeeks} onChange={(e) => set("repeatWeeks", Number(e.target.value))}>
                <option value={0}>ไม่ทำซ้ำ</option>
                {[3, 7, 11, 25].map((n) => (
                  <option key={n} value={n}>
                    {n + 1} สัปดาห์ (≈ {Math.round((n + 1) / 4.3)} เดือน)
                  </option>
                ))}
              </Select>
            )}
          </Field>
        )}
        <div className="flex gap-2 pt-1">
          {s && (
            <Button type="button" variant="ghost" className="text-danger" onClick={remove} disabled={busy}>
              ลบเวร
            </Button>
          )}
          <span className="flex-1" />
          <Button type="submit" disabled={busy}>
            {s ? "บันทึก" : "ลงเวร"}
          </Button>
        </div>
      </form>
    </DialogContent>
  );
}
