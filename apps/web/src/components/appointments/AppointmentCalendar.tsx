"use client";

import { ChevronLeft, ChevronRight, Plus, TriangleAlert } from "lucide-react";
import Link from "next/link";
import { useCallback, useEffect, useRef, useState, type PointerEvent as RPointerEvent } from "react";
import { Badge } from "@/components/ui/badge";
import { Button, buttonClass } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { toast } from "@/components/ui/toast";
import { api } from "@/lib/api";
import { addDays, dentistColor, hhmm, minutesOf, nowLocal, saveAppointment, toMin, useClinicRefs, weekStart } from "@/lib/clinic";
import { cn } from "@/lib/cn";
import { thaiDate } from "@/lib/format";
import { useRealtime, useSocketEvent } from "@/lib/realtime";
import { useRole, useSession } from "@/lib/session";
import { APPT_STATUS, type Appointment, type Shift } from "@/lib/types";
import { AppointmentDialog, DAY_END, DAY_START, type AppointmentDraft } from "./AppointmentDialog";

const PX = 1.6; // px ต่อนาที (30 นาที = 48px)
const SNAP = 15;
const HIDDEN = ["cancelled", "no_show"];

type View = "chair" | "dentist" | "week";
interface Col {
  key: string;
  title: string;
  sub?: React.ReactNode;
  off?: boolean;
  /** ช่วงเวรที่จะแรเงาเป็น "เข้าเวร" (undefined = ไม่แรเงา) */
  shifts?: Shift[];
}
interface Drag {
  id: string;
  x0: number;
  y0: number;
  dx: number;
  dy: number;
  moved: boolean;
}

/** จัดนัดที่เวลาทับกันในคอลัมน์เดียวเป็นช่องซ้อน (lane) → คืน lane และจำนวน lane ของกลุ่ม */
function lanes(list: Appointment[]) {
  const out = new Map<string, { lane: number; of: number }>();
  const sorted = [...list].sort((a, b) => a.start.localeCompare(b.start));
  let group: { a: Appointment; lane: number }[] = [];
  let groupEnd = -1;
  const flush = () => {
    const of = Math.max(1, ...group.map((g) => g.lane + 1));
    for (const g of group) out.set(g.a.id, { lane: g.lane, of });
    group = [];
  };
  for (const a of sorted) {
    const s = minutesOf(a.start);
    if (s >= groupEnd) flush();
    const ends: number[] = [];
    for (const g of group) ends[g.lane] = Math.max(ends[g.lane] ?? 0, minutesOf(g.a.start) + g.a.durationMin);
    let lane = 0;
    while (ends[lane] !== undefined && ends[lane] > s) lane++;
    group.push({ a, lane });
    groupEnd = Math.max(groupEnd, s + a.durationMin);
  }
  flush();
  return out;
}

const shiftText = (list: Shift[]) => list.map((s) => `${s.start}–${s.end}`).join(", ");

export function AppointmentCalendar() {
  const role = useRole();
  const me = useSession((s) => s.user?.id);
  const canEdit = role === "owner" || role === "receptionist";
  const { dentists, chairs } = useClinicRefs();

  const [date, setDate] = useState(() => nowLocal().slice(0, 10));
  const [view, setView] = useState<View>(role === "dentist" ? "dentist" : "chair");
  /** มุมมองสัปดาห์: ดูเฉพาะหมอคนเดียว ("" = ทุกคน) */
  const [only, setOnly] = useState(() => (role === "dentist" ? (me ?? "") : ""));
  const [showHidden, setShowHidden] = useState(false);
  const [appts, setAppts] = useState<Appointment[]>([]);
  const [shifts, setShifts] = useState<Shift[]>([]);
  const [dialog, setDialog] = useState<{ appointment?: Appointment; draft?: AppointmentDraft } | null>(null);
  const [drag, setDrag] = useState<Drag | null>(null);
  const [now, setNow] = useState(nowLocal);
  const scroller = useRef<HTMLDivElement>(null);

  const week = view === "week";
  const from = week ? weekStart(date) : date;
  const days = week ? 7 : 1;
  const load = useCallback(() => api<Appointment[]>(`/api/appointments?date=${from}&days=${days}`).then(setAppts), [from, days]);
  const loadShifts = useCallback(() => api<Shift[]>(`/api/shifts?from=${from}&days=${days}`).then(setShifts), [from, days]);
  useEffect(() => {
    load();
    loadShifts();
  }, [load, loadShifts]);
  const live = useRealtime(load);
  useSocketEvent("schedule:changed", loadShifts, loadShifts);

  useEffect(() => {
    const t = setInterval(() => setNow(nowLocal()), 30_000);
    return () => clearInterval(t);
  }, []);

  // เปิดมาเลื่อนไปที่เวลาปัจจุบัน (หรือ 08:00)
  useEffect(() => {
    const el = scroller.current;
    if (!el) return;
    const n = nowLocal();
    const min = (week ? n.slice(0, 10) >= from && n.slice(0, 10) < addDays(from, 7) : date === n.slice(0, 10)) ? minutesOf(n) - 60 : DAY_START;
    el.scrollTop = Math.max(0, (min - DAY_START) * PX);
  }, [date, week, from]);

  const shiftsOf = (d: string, dentistId: string) => shifts.filter((s) => s.date === d && s.dentistId === dentistId);
  const dayHasShifts = (d: string) => shifts.some((s) => s.date === d);
  const weekDays = Array.from({ length: 7 }, (_, i) => addDays(from, i));

  const cols: Col[] =
    view === "chair"
      ? [
          ...chairs.map((c) => {
            const onDuty = shifts.filter((s) => s.date === date && s.chairId === c.id);
            return {
              key: c.id,
              title: c.name,
              sub: c.status === "maintenance" ? "ปิดซ่อม" : onDuty.length ? onDuty.map((s) => `${s.dentistName} ${s.start}–${s.end}`).join(" · ") : undefined,
              off: c.status === "maintenance",
            };
          }),
          ...(appts.some((a) => !a.chairId && !HIDDEN.includes(a.status)) ? [{ key: "", title: "ยังไม่ระบุเก้าอี้" }] : []),
        ]
      : view === "dentist"
        ? dentists.map((d) => {
            const mine = shiftsOf(date, d.id);
            const has = dayHasShifts(date);
            return {
              key: d.id,
              title: d.name,
              sub: has ? (mine.length ? `เวร ${shiftText(mine)}` : "ไม่มีเวร") : d.id === me ? "ตารางของฉัน" : undefined,
              shifts: has ? mine : undefined,
            };
          })
        : weekDays.map((d) => {
            const today = d === now.slice(0, 10);
            const onDuty = shifts.filter((s) => s.date === d && (!only || s.dentistId === only));
            return {
              key: d,
              title: thaiDate(d, { weekday: "short", day: "numeric", month: "short" }),
              sub: onDuty.length ? (
                <span className="flex flex-wrap gap-x-2">
                  {(only ? [only] : [...new Set(onDuty.map((s) => s.dentistId))]).map((id) => (
                    <span key={id} className="flex items-center gap-1 whitespace-nowrap">
                      <span className={cn("size-1.5 rounded-full", dentistColor(dentists, id).dot)} />
                      {only ? shiftText(onDuty) : (dentists.find((x) => x.id === id)?.name.replace(/^ทพญ?\.\s*/, "").split(" ")[0] ?? "")}
                    </span>
                  ))}
                </span>
              ) : dayHasShifts(d) && only ? (
                "ไม่มีเวร"
              ) : undefined,
              off: false,
              shifts: only && dayHasShifts(d) ? onDuty : undefined,
              ...(today ? { title: `${thaiDate(d, { weekday: "short", day: "numeric", month: "short" })} · วันนี้` } : {}),
            };
          });
  const colOf = (a: Appointment) => (view === "chair" ? (a.chairId ?? "") : view === "dentist" ? a.dentistId : a.start.slice(0, 10));
  const visible = appts.filter((a) => (showHidden || !HIDDEN.includes(a.status)) && (!week || !only || a.dentistId === only));
  const isToday = week ? now.slice(0, 10) >= from && now.slice(0, 10) < addDays(from, 7) : date === now.slice(0, 10);
  const nowMin = minutesOf(now);
  const step = week ? 7 : 1;

  function openDraft(colKey: string, e: React.MouseEvent<HTMLDivElement>) {
    if (!canEdit || e.target !== e.currentTarget) return;
    const y = e.clientY - e.currentTarget.getBoundingClientRect().top;
    const min = Math.min(DAY_END - SNAP, DAY_START + Math.floor(y / PX / SNAP) * SNAP);
    setDialog({
      draft:
        view === "week"
          ? { date: colKey, time: hhmm(min), ...(only ? { dentistId: only } : {}) }
          : { date, time: hhmm(min), ...(view === "chair" ? { chairId: colKey || undefined } : { dentistId: colKey }) },
    });
  }

  // ----- ลากย้ายนัด (เฉพาะสถานะ "นัดไว้") -----
  const draggable = (a: Appointment) => canEdit && a.status === "booked";
  function onDown(e: RPointerEvent<HTMLButtonElement>, a: Appointment) {
    if (!draggable(a)) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    setDrag({ id: a.id, x0: e.clientX, y0: e.clientY, dx: 0, dy: 0, moved: false });
  }
  function onMove(e: RPointerEvent<HTMLButtonElement>) {
    if (!drag) return;
    const dx = e.clientX - drag.x0;
    const dy = e.clientY - drag.y0;
    setDrag({ ...drag, dx, dy, moved: drag.moved || Math.abs(dx) > 5 || Math.abs(dy) > 5 });
  }
  async function onUp(e: RPointerEvent<HTMLButtonElement>, a: Appointment) {
    const d = drag;
    setDrag(null);
    if (!d || !d.moved) return setDialog({ appointment: a });
    const target = document
      .elementsFromPoint(e.clientX, e.clientY)
      .map((el) => (el as HTMLElement).dataset?.col)
      .find((k) => k !== undefined);
    const col = target ?? colOf(a);
    const min = Math.max(DAY_START, Math.min(DAY_END - a.durationMin, minutesOf(a.start) + Math.round(d.dy / PX / SNAP) * SNAP));
    const day = week ? col : date;
    const start = `${day}T${hhmm(min)}`;
    if (start === a.start && col === colOf(a)) return;
    try {
      const body = week ? { start } : { start, ...(view === "chair" ? { chairId: col } : { dentistId: col }) };
      const saved = await saveAppointment(`/api/appointments/${a.id}`, "PUT", body);
      if (saved) toast(`ย้ายนัด ${a.patient?.fullName} → ${week ? `${thaiDate(day, { weekday: "short", day: "numeric", month: "short" })} ` : ""}${hhmm(min)} น.`);
    } catch (err) {
      toast((err as Error).message, "error");
    }
    load();
  }

  const hours = Array.from({ length: (DAY_END - DAY_START) / 60 }, (_, i) => DAY_START + i * 60);
  const count = visible.filter((a) => !HIDDEN.includes(a.status)).length;
  const title = week
    ? `${thaiDate(from, { day: "numeric", month: "short" })} – ${thaiDate(addDays(from, 6), { day: "numeric", month: "short", year: "numeric" })}`
    : thaiDate(date, { weekday: "long", day: "numeric", month: "long", year: "numeric" });

  return (
    <div className="flex h-full flex-col">
      <div className="flex flex-wrap items-center gap-2 border-b border-ink-200 bg-white px-3 py-2 sm:px-4">
        <div className="flex items-center">
          <Button variant="ghost" size="icon" aria-label={week ? "สัปดาห์ก่อน" : "วันก่อนหน้า"} onClick={() => setDate(addDays(date, -step))}>
            <ChevronLeft />
          </Button>
          <Button variant="ghost" size="icon" aria-label={week ? "สัปดาห์ถัดไป" : "วันถัดไป"} onClick={() => setDate(addDays(date, step))}>
            <ChevronRight />
          </Button>
        </div>
        <h1 className="font-semibold text-ink-900">{title}</h1>
        <input type="date" aria-label="เลือกวันที่" value={date} onChange={(e) => e.target.value && setDate(e.target.value)} className="h-9 rounded-lg border border-ink-200 px-2 text-sm" />
        {!isToday && (
          <Button variant="secondary" size="sm" onClick={() => setDate(now.slice(0, 10))}>
            {week ? "สัปดาห์นี้" : "วันนี้"}
          </Button>
        )}
        <span className="text-sm text-ink-500">
          <span className="font-mono">{count}</span> นัด
        </span>
        <span className="flex-1" />
        {week && (
          <select aria-label="ทันตแพทย์" value={only} onChange={(e) => setOnly(e.target.value)} className="h-9 rounded-lg border border-ink-200 bg-white px-2 text-sm">
            <option value="">ทุกทันตแพทย์</option>
            {dentists.map((d) => (
              <option key={d.id} value={d.id}>
                {d.name}
              </option>
            ))}
          </select>
        )}
        <label className="flex items-center gap-2 text-sm text-ink-600">
          <input type="checkbox" checked={showHidden} onChange={(e) => setShowHidden(e.target.checked)} className="size-4 accent-navy-700" />
          แสดงที่ยกเลิก
        </label>
        <div role="radiogroup" aria-label="มุมมอง" className="flex overflow-hidden rounded-lg border border-ink-200">
          {(
            [
              ["chair", "ตามเก้าอี้"],
              ["dentist", "ตามหมอ"],
              ["week", "สัปดาห์"],
            ] as const
          ).map(([v, l]) => (
            <button
              key={v}
              role="radio"
              aria-checked={view === v}
              onClick={() => setView(v)}
              className={cn("h-9 px-3 text-sm", view === v ? "bg-navy-700 font-medium text-white" : "bg-white text-ink-600 hover:bg-navy-50")}
            >
              {l}
            </button>
          ))}
        </div>
        <Link href="/schedule" className={buttonClass("ghost", "sm")}>
          ตารางเวร
        </Link>
        {canEdit && (
          <Button
            onClick={() =>
              setDialog({
                draft: {
                  date: week && !isToday ? from : date,
                  time: isToday ? hhmm(Math.min(DAY_END - 30, Math.ceil(nowMin / 15) * 15)) : "09:00",
                  ...(week && only ? { dentistId: only } : {}),
                },
              })
            }
          >
            <Plus />
            นัดใหม่
          </Button>
        )}
        <span title={live ? "อัปเดตอัตโนมัติ" : "กำลังเชื่อมต่อ…"} className={cn("size-2.5 rounded-full", live ? "bg-teal-500" : "bg-ink-300")} />
      </div>

      <div ref={scroller} className="min-h-0 flex-1 overflow-auto bg-white">
        <div className="relative grid min-w-max" style={{ gridTemplateColumns: `56px repeat(${cols.length}, minmax(${week ? 140 : 168}px, 1fr))` }}>
          {/* หัวคอลัมน์ */}
          <div className="sticky top-0 left-0 z-30 h-[52px] border-r border-b border-ink-200 bg-white" />
          {cols.map((c) => (
            <div
              key={c.key}
              className={cn("sticky top-0 z-20 h-[52px] border-b border-l border-ink-200 bg-white px-3 py-2", week && c.key === now.slice(0, 10) && "bg-teal-50")}
            >
              <div className="flex items-center gap-2 truncate text-sm font-semibold text-ink-900">
                {view === "dentist" && <span className={cn("size-2.5 shrink-0 rounded-full", dentistColor(dentists, c.key).dot)} />}
                {week ? (
                  <button className="truncate hover:underline" onClick={() => (setDate(c.key), setView(role === "dentist" ? "dentist" : "chair"))} title="ดูรายวัน">
                    {c.title}
                  </button>
                ) : (
                  c.title
                )}
              </div>
              <div className="h-4 truncate text-xs text-ink-500">{c.sub}</div>
            </div>
          ))}

          {/* แกนเวลา */}
          <div className="sticky left-0 z-10 border-r border-ink-200 bg-white" style={{ height: (DAY_END - DAY_START) * PX }}>
            {hours.map((h) => (
              <div key={h} className="relative font-mono text-[11px] text-ink-500" style={{ height: 60 * PX }}>
                <span className="absolute -top-2 right-2 bg-white px-0.5">{h > DAY_START ? hhmm(h) : ""}</span>
              </div>
            ))}
          </div>

          {cols.map((c) => {
            const inCol = visible.filter((a) => colOf(a) === c.key);
            const lane = lanes(inCol);
            return (
              <div
                key={c.key}
                data-col={c.key}
                onClick={(e) => openDraft(c.key, e)}
                className={cn(
                  "relative border-l border-ink-200",
                  canEdit && "cursor-cell",
                  c.off && "bg-[repeating-linear-gradient(45deg,#eef1f6,#eef1f6_6px,#f7f9fc_6px,#f7f9fc_12px)]",
                  c.shifts && "bg-ink-50",
                )}
                style={{
                  height: (DAY_END - DAY_START) * PX,
                  backgroundImage: c.off
                    ? undefined
                    : `repeating-linear-gradient(to bottom, var(--color-ink-200) 0 1px, transparent 1px ${60 * PX}px), repeating-linear-gradient(to bottom, var(--color-ink-100) 0 1px, transparent 1px ${30 * PX}px)`,
                }}
              >
                {/* ช่วงเข้าเวร (นอกเวร = พื้นเทา) — ไม่รับคลิก ให้คลิกทะลุไปสร้างนัด */}
                {c.shifts?.map((s) => {
                  const top = (Math.max(DAY_START, toMin(s.start)) - DAY_START) * PX;
                  const bottom = (Math.min(DAY_END, toMin(s.end)) - DAY_START) * PX;
                  return bottom > top ? (
                    <div key={s.id} aria-hidden className="pointer-events-none absolute inset-x-0 border-y border-teal-200 bg-white/90" style={{ top, height: bottom - top }}>
                      <span className="absolute top-0.5 right-1 text-[10px] text-teal-700">
                        เวร {s.start}–{s.end}
                        {s.chairName ? ` · ${s.chairName}` : ""}
                      </span>
                    </div>
                  ) : null;
                })}
                {inCol.map((a) => {
                  const top = (minutesOf(a.start) - DAY_START) * PX;
                  const height = Math.max(a.durationMin * PX - 2, 22);
                  const dragging = drag?.id === a.id && drag.moved;
                  const color = dentistColor(dentists, a.dentistId);
                  const hidden = HIDDEN.includes(a.status);
                  const alert = (a.patient?.allergies.length ?? 0) > 0;
                  const l = lane.get(a.id) ?? { lane: 0, of: 1 };
                  const sub = view === "chair" ? a.dentistName : view === "dentist" ? a.chairName : [a.dentistName, a.chairName].filter(Boolean).join(" · ");
                  return (
                    <button
                      key={a.id}
                      type="button"
                      onPointerDown={(e) => onDown(e, a)}
                      onPointerMove={onMove}
                      onPointerUp={(e) => onUp(e, a)}
                      onPointerCancel={() => setDrag(null)}
                      onClick={(e) => e.stopPropagation()}
                      onKeyDown={(e) => e.key === "Enter" && setDialog({ appointment: a })}
                      className={cn(
                        "absolute overflow-hidden rounded-md border-l-[3px] px-2 py-1 text-left text-xs leading-snug shadow-sm transition-shadow",
                        color.block,
                        draggable(a) ? "cursor-grab touch-none" : "cursor-pointer",
                        a.status === "done" && "opacity-60",
                        hidden && "opacity-50 line-through",
                        a.status === "in_room" && "ring-2 ring-teal-500",
                        dragging && "z-20 cursor-grabbing opacity-90 shadow-lg",
                      )}
                      style={{
                        top,
                        height,
                        left: `calc(${(l.lane / l.of) * 100}% + 4px)`,
                        width: `calc(${100 / l.of}% - 8px)`,
                        transform: dragging ? `translate(${drag.dx}px, ${drag.dy}px)` : undefined,
                      }}
                      title={`${a.start.slice(11)}–${a.end.slice(11)} ${a.patient?.fullName} · ${a.procedure} · ${a.dentistName ?? ""}`}
                    >
                      <span className="flex items-center gap-1">
                        <span className="font-mono">{dragging ? hhmm(Math.max(DAY_START, minutesOf(a.start) + Math.round(drag.dy / PX / SNAP) * SNAP)) : a.start.slice(11)}</span>
                        <span className="truncate font-semibold">{a.patient?.fullName}</span>
                        {alert && <TriangleAlert className="size-3 shrink-0 text-danger" aria-label="แพ้ยา" />}
                      </span>
                      {height > 34 && <span className="block truncate">{a.procedure}</span>}
                      {height > 52 && (
                        <span className="mt-0.5 flex items-center gap-1">
                          {a.status !== "booked" && (
                            <Badge tone={APPT_STATUS[a.status].tone} className="px-1.5 py-0 text-[10px]">
                              {APPT_STATUS[a.status].label}
                            </Badge>
                          )}
                          <span className="truncate opacity-75">{sub}</span>
                        </span>
                      )}
                    </button>
                  );
                })}
              </div>
            );
          })}

          {/* เส้นเวลาปัจจุบัน (มุมมองสัปดาห์: เฉพาะคอลัมน์วันนี้) */}
          {isToday &&
            nowMin >= DAY_START &&
            nowMin < DAY_END &&
            (week ? (
              <div
                aria-hidden
                className="pointer-events-none absolute z-[15] border-t-2 border-danger"
                style={{
                  top: 52 + (nowMin - DAY_START) * PX,
                  left: `calc(56px + (100% - 56px) * ${weekDays.indexOf(now.slice(0, 10))} / 7)`,
                  width: "calc((100% - 56px) / 7)",
                }}
              />
            ) : (
              <div aria-hidden className="pointer-events-none absolute right-0 left-14 z-[15] border-t-2 border-danger" style={{ top: 52 + (nowMin - DAY_START) * PX }}>
                <span className="absolute -top-1.5 -left-1.5 size-2.5 rounded-full bg-danger" />
              </div>
            ))}
        </div>
      </div>

      <Dialog open={!!dialog} onOpenChange={(o) => !o && setDialog(null)}>
        {dialog && (
          <AppointmentDialog
            key={dialog.appointment?.id ?? "new"}
            appointment={dialog.appointment}
            draft={dialog.draft}
            dentists={dentists}
            chairs={chairs}
            canEdit={canEdit}
            onDone={() => {
              setDialog(null);
              load();
            }}
          />
        )}
      </Dialog>
    </div>
  );
}
