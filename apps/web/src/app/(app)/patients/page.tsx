"use client";

import { ChevronRight, Phone, Search, TriangleAlert, UserPlus, Users } from "lucide-react";
import Link from "next/link";
import { useEffect, useState } from "react";
import { Badge } from "@/components/ui/badge";
import { buttonClass } from "@/components/ui/button";
import { SURFACE } from "@/components/ui/card";
import { EmptyState, Skeleton } from "@/components/ui/feedback";
import { PageHero } from "@/components/ui/page-hero";
import { age } from "@/lib/age";
import { api } from "@/lib/api";
import { cn } from "@/lib/cn";
import { useRole } from "@/lib/session";
import type { Patient } from "@/lib/types";

type Filter = "all" | "allergy" | "alert";
const FILTERS: { key: Filter; label: string }[] = [
  { key: "all", label: "ทั้งหมด" },
  { key: "allergy", label: "แพ้ยา" },
  { key: "alert", label: "โรคประจำตัว / ข้อควรระวัง" },
];
/** แสดงพร้อมกันได้สูงสุด — คลินิกที่มีผู้ป่วยมากให้ค้นหาเพื่อกรอง */
const LIMIT = 200;

/** ตัวอักษรแรกของชื่อ (ข้ามคำนำหน้า) สำหรับวงกลมรูปผู้ป่วย */
function initial(name: string) {
  const n = name.trim().replace(/^(นางสาว|นาง|นาย|น\.ส\.|ด\.ช\.|ด\.ญ\.|เด็กชาย|เด็กหญิง|Mr\.?|Mrs\.?|Ms\.?|Miss)\s*/i, "");
  return (n.match(/[ก-ฮA-Za-z]/)?.[0] ?? n.charAt(0) ?? "?").toUpperCase();
}

export default function PatientsPage() {
  const role = useRole();
  const [q, setQ] = useState("");
  const [filter, setFilter] = useState<Filter>("all");
  const [list, setList] = useState<Patient[] | null>(null);

  useEffect(() => {
    const t = setTimeout(() => {
      api<Patient[]>(`/api/patients?q=${encodeURIComponent(q)}`).then(setList);
    }, 200);
    return () => clearTimeout(t);
  }, [q]);

  const filtered = (list ?? []).filter((p) => (filter === "allergy" ? p.allergies.length > 0 : filter === "alert" ? p.medicalAlerts.length > 0 : true));
  const shown = filtered.slice(0, LIMIT);
  const canRegister = role === "owner" || role === "receptionist";

  return (
    <div>
      <PageHero title="ทะเบียนผู้ป่วย">
        <span className="rounded-full bg-navy-50 px-3 py-0.5 text-sm font-medium text-navy-700 ring-1 ring-navy-100">
          {list ? (
            <>
              <span className="tabular-nums">{list.length.toLocaleString("th-TH")}</span> ราย{q.trim() ? " ที่ตรงกับการค้นหา" : ""}
            </>
          ) : (
            "กำลังโหลด…"
          )}
        </span>
        <span className="text-sm text-ink-600">ค้นหาด้วยชื่อ, HN, เบอร์โทร หรือเลขบัตรประชาชน</span>
      </PageHero>

      <div className="mx-auto grid w-full max-w-6xl gap-4 p-4 sm:p-6">
        {/* ค้นหา + ตัวกรอง */}
        <div className={cn(SURFACE, "flex flex-wrap items-center gap-3 p-3")}>
          <div className="relative min-w-0 flex-1 basis-72">
            <Search className="pointer-events-none absolute top-1/2 left-3.5 size-5 -translate-y-1/2 text-navy-700" />
            <input
              value={q}
              onChange={(e) => setQ(e.target.value)}
              placeholder="ค้นหาผู้ป่วย (ชื่อ, HN, เบอร์โทร)"
              aria-label="ค้นหาผู้ป่วย"
              autoFocus
              className="h-12 w-full rounded-xl border border-navy-100 bg-white pr-3 pl-11 text-base text-navy-950 shadow-sm placeholder:text-ink-400 focus:border-navy-400 focus:ring-2 focus:ring-navy-100 focus:outline-none"
            />
          </div>
          <div role="radiogroup" aria-label="กรองผู้ป่วย" className="flex flex-wrap gap-1.5">
            {FILTERS.map((f) => (
              <button
                key={f.key}
                role="radio"
                aria-checked={filter === f.key}
                onClick={() => setFilter(f.key)}
                className={cn(
                  "h-10 rounded-full px-4 text-sm font-medium transition-colors",
                  filter === f.key ? "bg-gradient-to-r from-navy-500 to-navy-700 text-white shadow-sm" : "bg-navy-50 text-navy-800 hover:bg-navy-100",
                )}
              >
                {f.label}
              </button>
            ))}
          </div>
          {canRegister && (
            <Link href="/patients/new" className={buttonClass("primary", "lg", "rounded-xl bg-gradient-to-r from-navy-500 to-navy-700 shadow-md shadow-navy-600/25 hover:brightness-110")}>
              <UserPlus />
              ลงทะเบียนใหม่
            </Link>
          )}
        </div>

        {list && filtered.length === 0 ? (
          <EmptyState className={cn(SURFACE, "border-solid py-14")} icon={<Users />} title="ไม่พบผู้ป่วย">
            {q.trim() ? <>ไม่มีผู้ป่วยที่ตรงกับ “{q}” ลองค้นด้วย HN, เบอร์โทร หรือชื่อบางส่วน</> : filter !== "all" ? "ไม่มีผู้ป่วยในกลุ่มนี้" : "ยังไม่มีผู้ป่วยในทะเบียน"}
          </EmptyState>
        ) : (
          <div className={cn(SURFACE, "overflow-hidden")}>
            {/* หัวตาราง (จอกว้าง) */}
            <div className="hidden grid-cols-[minmax(0,2.2fr)_minmax(0,1fr)_minmax(0,1.2fr)_minmax(0,1.6fr)_1.5rem] gap-4 border-b border-navy-100 bg-navy-50/70 px-5 py-2.5 text-sm font-semibold text-navy-800 md:grid">
              <span>ผู้ป่วย</span>
              <span>เพศ / อายุ</span>
              <span>เบอร์โทร</span>
              <span>ข้อควรระวัง</span>
              <span />
            </div>
            <ul className="divide-y divide-navy-50">
              {!list &&
                [0, 1, 2, 3].map((i) => (
                  <li key={i} className="flex items-center gap-4 px-5 py-4">
                    <Skeleton className="size-11 rounded-full" />
                    <Skeleton className="h-4 w-48" />
                  </li>
                ))}
              {shown.map((p) => (
                <li key={p.id}>
                  <Link
                    href={`/patients/${p.id}`}
                    className="group grid grid-cols-[minmax(0,1fr)_1.5rem] items-center gap-x-4 gap-y-1.5 px-5 py-3.5 transition-colors hover:bg-navy-50/70 md:grid-cols-[minmax(0,2.2fr)_minmax(0,1fr)_minmax(0,1.2fr)_minmax(0,1.6fr)_1.5rem]"
                  >
                    <span className="flex min-w-0 items-center gap-3">
                      <span className="flex size-11 shrink-0 items-center justify-center rounded-full bg-gradient-to-br from-navy-100 to-navy-200 text-lg font-bold text-navy-800">
                        {initial(p.fullName)}
                      </span>
                      <span className="min-w-0">
                        <span className="block truncate font-semibold text-navy-950">{p.fullName}</span>
                        <span className="block text-sm text-ink-500 tabular-nums">{p.hn}</span>
                      </span>
                    </span>
                    <ChevronRight className="size-5 text-ink-400 group-hover:text-navy-700 md:order-last" />
                    <span className="col-span-2 text-sm text-ink-700 md:col-span-1">
                      {p.sex === "M" ? "ชาย" : "หญิง"} · {age(p.birthDate)} ปี
                      {p.phone && <span className="text-ink-500 md:hidden"> · {p.phone}</span>}
                    </span>
                    <span className="hidden items-center gap-1.5 text-sm text-ink-700 tabular-nums md:flex">
                      {p.phone ? (
                        <>
                          <Phone className="size-4 text-navy-600" />
                          {p.phone}
                        </>
                      ) : (
                        <span className="text-ink-400">—</span>
                      )}
                    </span>
                    <span className="col-span-2 flex flex-wrap gap-1.5 empty:hidden md:col-span-1 md:empty:flex">
                      {p.allergies.length > 0 && (
                        <Badge tone="danger" title={p.allergies.join(", ")}>
                          <TriangleAlert className="size-3" />
                          แพ้ยา {p.allergies.length}
                        </Badge>
                      )}
                      {p.medicalAlerts.length > 0 && (
                        <Badge tone="warning" title={p.medicalAlerts.join(", ")}>
                          โรคประจำตัว/ข้อควรระวัง
                        </Badge>
                      )}
                    </span>
                  </Link>
                </li>
              ))}
            </ul>
            {filtered.length > LIMIT && (
              <p className="border-t border-navy-50 px-5 py-3 text-center text-sm text-ink-500">
                แสดง {LIMIT.toLocaleString("th-TH")} จาก {filtered.length.toLocaleString("th-TH")} ราย — พิมพ์ค้นหาเพื่อกรองให้แคบลง
              </p>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
