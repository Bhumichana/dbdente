"use client";

import { Eye, FilePen, KeyRound, ScrollText, Search, ShieldAlert, Wallet, type LucideIcon } from "lucide-react";
import { useEffect, useState } from "react";
import { SURFACE } from "@/components/ui/card";
import { Alert, EmptyState, Skeleton } from "@/components/ui/feedback";
import { PageHero } from "@/components/ui/page-hero";
import { api } from "@/lib/api";
import { cn } from "@/lib/cn";
import type { AuditEntry } from "@/lib/types";

/** หมวดของการกระทำ — สีบอกหมวด (มีไอคอน + ข้อความเสมอ ไม่ใช้สีอย่างเดียว) */
type Group = "access" | "change" | "finance" | "security" | "alert";
const GROUP: Record<Group, { label: string; icon: LucideIcon; chip: string }> = {
  access: { label: "เปิดดูข้อมูล", icon: Eye, chip: "bg-navy-50 text-navy-800" },
  change: { label: "สร้าง / แก้ไข", icon: FilePen, chip: "bg-violet-50 text-violet-800" },
  finance: { label: "การเงิน", icon: Wallet, chip: "bg-success-soft text-success" },
  security: { label: "บัญชีและความปลอดภัย", icon: KeyRound, chip: "bg-ink-100 text-ink-700" },
  alert: { label: "ควรตรวจสอบ", icon: ShieldAlert, chip: "bg-danger-soft text-danger" },
};

const ACTION: Record<string, [string, Group]> = {
  LOGIN: ["เข้าสู่ระบบ", "security"],
  LOGIN_FAILED: ["เข้าสู่ระบบไม่สำเร็จ", "alert"],
  ACCOUNT_LOCKED: ["บัญชีถูกล็อก", "alert"],
  LOGOUT_ALL: ["ออกจากระบบทุกเครื่อง", "security"],
  PASSWORD_CHANGE: ["เปลี่ยนรหัสผ่าน", "security"],
  PASSWORD_RESET: ["รีเซ็ตรหัสผ่าน", "security"],
  PASSWORD_RESET_REQUEST: ["ขอรีเซ็ตรหัสผ่าน", "security"],
  MFA_ENABLE: ["เปิดยืนยันตัวตน 2 ขั้น", "security"],
  MFA_DISABLE: ["ปิดยืนยันตัวตน 2 ขั้น", "alert"],
  MFA_RECOVERY_USED: ["ใช้รหัสกู้คืน 2 ขั้น", "alert"],
  KIOSK_UNLOCK: ["ปลดล็อก Kiosk", "security"],
  SETTINGS: ["แก้ไขการตั้งค่า", "change"],

  VIEW_PATIENT: ["เปิดประวัติผู้ป่วย", "access"],
  VIEW_IMAGE: ["เปิดดูฟิล์ม", "access"],
  VIEW_CONSENT: ["เปิดดูเอกสารยินยอม", "access"],
  VIEW_RECEIPT: ["เปิดดูใบเสร็จ", "access"],
  VIEW_DF: ["เปิดดูค่ามือหมอ", "access"],

  CREATE_PATIENT: ["ลงทะเบียนผู้ป่วย", "change"],
  UPDATE_PATIENT: ["แก้ไขข้อมูลผู้ป่วย", "change"],
  UPLOAD_IMAGE: ["อัปโหลดฟิล์ม", "change"],
  LINK_IMAGE: ["ผูกฟิล์มกับซี่ฟัน", "change"],
  UPDATE_CHART: ["แก้ไขผังฟัน", "change"],
  CREATE_NOTE: ["สร้างบันทึกการรักษา", "change"],
  UPDATE_NOTE: ["แก้ไขบันทึกการรักษา", "change"],
  SIGN_NOTE: ["ลงนามบันทึกการรักษา", "change"],
  CREATE_APPOINTMENT: ["สร้างนัดหมาย", "change"],
  UPDATE_APPOINTMENT: ["แก้ไขนัดหมาย", "change"],
  QUEUE_STATUS: ["เปลี่ยนสถานะคิว", "change"],
  CHAIR_STATUS: ["เปลี่ยนสถานะเก้าอี้", "change"],
  SHIFT: ["แก้ไขตารางเวร", "change"],
  TREATMENT_DONE: ["บันทึกทำหัตถการเสร็จ", "change"],
  TREATMENT_UNDONE: ["ยกเลิกหัตถการที่ทำเสร็จ", "alert"],
  CREATE_TREATMENT_PLAN: ["สร้างแผนการรักษา", "change"],
  UPDATE_TREATMENT_PLAN: ["แก้ไขแผนการรักษา", "change"],
  ACCEPT_TREATMENT_PLAN: ["ผู้ป่วยยอมรับแผนการรักษา", "change"],
  CANCEL_TREATMENT_PLAN: ["ยกเลิกแผนการรักษา", "change"],
  CREATE_CONSENT: ["สร้างเอกสารยินยอม", "change"],
  SIGN_CONSENT: ["ผู้ป่วยลงนามเอกสารยินยอม", "change"],
  CANCEL_CONSENT: ["ยกเลิกเอกสารยินยอม", "change"],
  LAB_CASE: ["งานแล็บ", "change"],
  STOCK_MOVE: ["เคลื่อนไหวสต็อก", "change"],
  BRIDGE_CONFIG: ["ตั้งค่า Local Bridge", "change"],
  BRIDGE_PAIR: ["จับคู่เครื่อง Bridge", "change"],
  BRIDGE_MATCH: ["จับคู่ฟิล์มกับผู้ป่วย", "change"],
  BRIDGE_RETRY: ["ส่งฟิล์มเข้า PACS ซ้ำ", "change"],
  BRANCH: ["ตั้งค่าสาขา", "change"],
  LINE_CONFIG: ["ตั้งค่า LINE OA", "change"],
  LINE_LINK: ["ผู้ป่วยผูก LINE", "change"],
  LINE_UNLINK: ["ยกเลิกการผูก LINE", "change"],
  LINE_SEND: ["ส่งข้อความ LINE", "change"],

  UPDATE_INVOICE: ["แก้ไขบิล", "finance"],
  VOID_RECEIPT: ["ยกเลิกใบเสร็จ", "alert"],
  DAY_CLOSE: ["ปิดยอดประจำวัน", "finance"],
  CREATE_PLAN: ["สร้างแผนผ่อน", "finance"],
  CANCEL_PLAN: ["ยกเลิกแผนผ่อน", "finance"],
  DF_RULE: ["แก้ไขกฎค่ามือหมอ", "finance"],
  DF_PAYOUT: ["ปิดรอบ / จ่ายค่ามือหมอ", "finance"],
  DF_ACCOUNT: ["แก้ไขบัญชีรับเงินแพทย์", "finance"],
};
const actionOf = (a: string): [string, Group] => ACTION[a] ?? [a, "change"];

const FILTERS: { v: Group | "all"; label: string }[] = [
  { v: "all", label: "ทั้งหมด" },
  { v: "alert", label: GROUP.alert.label },
  { v: "access", label: GROUP.access.label },
  { v: "change", label: GROUP.change.label },
  { v: "finance", label: GROUP.finance.label },
  { v: "security", label: GROUP.security.label },
];

const dayKey = (iso: string) => new Date(iso).toLocaleDateString("sv-SE", { timeZone: "Asia/Bangkok" });

export default function AuditPage() {
  const [list, setList] = useState<AuditEntry[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [filter, setFilter] = useState<Group | "all">("all");
  const [q, setQ] = useState("");
  useEffect(() => {
    api<AuditEntry[]>("/api/audit").then(setList, (e: Error) => setError(e.message));
  }, []);

  const needle = q.trim().toLowerCase();
  const shown = (list ?? []).filter((e) => {
    const [label, group] = actionOf(e.action);
    if (filter !== "all" && group !== filter) return false;
    return !needle || [label, e.userName, e.patientName, e.target, e.ip].some((v) => v?.toLowerCase().includes(needle));
  });
  const count = (g: Group | "all") => (g === "all" ? (list?.length ?? 0) : (list ?? []).filter((e) => actionOf(e.action)[1] === g).length);

  // จัดกลุ่มตามวัน (รายการเรียงใหม่ → เก่าอยู่แล้ว)
  const days: { day: string; items: AuditEntry[] }[] = [];
  for (const e of shown) {
    const d = dayKey(e.at);
    if (days.at(-1)?.day !== d) days.push({ day: d, items: [] });
    days.at(-1)!.items.push(e);
  }

  return (
    <div>
      <PageHero title="บันทึกการใช้งาน (Log)">
        <span className="text-ink-700">ทุกครั้งที่มีการเปิดดู อัปโหลด หรือแก้ไขข้อมูลผู้ป่วยและฟิล์ม (PDPA)</span>
        <span className="rounded-full bg-navy-50 px-3 py-0.5 text-sm font-medium text-navy-700 ring-1 ring-navy-100">แสดง 200 รายการล่าสุด</span>
      </PageHero>

      <div className="mx-auto grid w-full max-w-5xl gap-4 p-4 sm:p-6">
        <div className={cn(SURFACE, "grid gap-3 p-3")}>
          <div className="relative">
            <Search className="pointer-events-none absolute top-1/2 left-3.5 size-5 -translate-y-1/2 text-navy-700" />
            <input
              value={q}
              onChange={(e) => setQ(e.target.value)}
              placeholder="ค้นหา (ผู้ใช้, ผู้ป่วย, การกระทำ, IP)"
              aria-label="ค้นหาบันทึก"
              className="h-11 w-full rounded-xl border border-navy-100 bg-white pr-3 pl-11 text-navy-950 shadow-sm placeholder:text-ink-400 focus:border-navy-400 focus:ring-2 focus:ring-navy-100 focus:outline-none"
            />
          </div>
          <div role="tablist" aria-label="หมวด" className="flex flex-wrap gap-1.5">
            {FILTERS.map((f) => (
              <button
                key={f.v}
                role="tab"
                aria-selected={filter === f.v}
                onClick={() => setFilter(f.v)}
                className={cn(
                  "h-9 rounded-full px-3.5 text-sm font-medium transition-colors",
                  filter === f.v ? "bg-gradient-to-r from-navy-500 to-navy-700 text-white shadow-sm" : "bg-navy-50 text-navy-800 hover:bg-navy-100",
                )}
              >
                {f.label} <span className="tabular-nums opacity-75">({count(f.v)})</span>
              </button>
            ))}
          </div>
        </div>

        {error && <Alert>{error}</Alert>}
        {!list && !error && <Skeleton className="h-64 rounded-2xl" />}
        {list && shown.length === 0 && (
          <EmptyState className={cn(SURFACE, "border-solid py-14")} icon={<ScrollText />} title="ไม่พบบันทึก">
            {needle ? `ไม่มีบันทึกที่ตรงกับ “${q}”` : "ยังไม่มีบันทึกในหมวดนี้"}
          </EmptyState>
        )}

        {days.map(({ day, items }) => (
          <section key={day} className={cn(SURFACE, "overflow-hidden")}>
            <h2 className="flex items-center gap-2 border-b border-navy-100 bg-navy-50/70 px-4 py-2.5 text-sm font-bold text-navy-900">
              {new Date(`${day}T00:00:00+07:00`).toLocaleDateString("th-TH", { weekday: "long", day: "numeric", month: "long", year: "numeric", timeZone: "Asia/Bangkok" })}
              <span className="font-normal text-ink-500">· {items.length} รายการ</span>
            </h2>
            <ul className="divide-y divide-navy-50">
              {items.map((e, i) => {
                const [label, group] = actionOf(e.action);
                const g = GROUP[group];
                return (
                  <li key={i} className="grid grid-cols-[4.5rem_minmax(0,1fr)] items-start gap-x-3 gap-y-1 px-4 py-2.5 text-sm sm:grid-cols-[4.5rem_minmax(0,14rem)_minmax(0,1fr)]">
                    <time dateTime={e.at} className="pt-0.5 text-ink-500 tabular-nums">
                      {new Date(e.at).toLocaleTimeString("th-TH", { hour: "2-digit", minute: "2-digit", second: "2-digit", timeZone: "Asia/Bangkok" })}
                    </time>
                    <span className={cn("inline-flex w-fit max-w-full items-center gap-1.5 rounded-full px-2.5 py-0.5 font-medium", g.chip)} title={g.label}>
                      <g.icon className="size-3.5 shrink-0" />
                      <span className="truncate">{label}</span>
                    </span>
                    <span className="col-start-2 min-w-0 sm:col-start-3">
                      <span className="font-medium text-navy-950">{e.userName ?? "ระบบ"}</span>
                      {e.patientName && <span className="text-ink-700"> · ผู้ป่วย {e.patientName}</span>}
                      {(e.target || e.ip) && (
                        <span className="block truncate font-mono text-xs text-ink-400" title={[e.target, e.ip].filter(Boolean).join(" · ")}>
                          {[e.target, e.ip && `IP ${e.ip}`].filter(Boolean).join(" · ")}
                        </span>
                      )}
                    </span>
                  </li>
                );
              })}
            </ul>
          </section>
        ))}
      </div>
    </div>
  );
}
