"use client";

import { CalendarCheck, CalendarDays, Check, ClipboardList, FileImage, HeartPulse, History, IdCard, NotebookPen, Pencil, Phone, ScanLine, TriangleAlert } from "lucide-react";
import Link from "next/link";
import type { ReactNode } from "react";
import { SoapEditor, SoapView } from "@/components/soap/SoapNote";
import { Badge } from "@/components/ui/badge";
import { Button, buttonClass } from "@/components/ui/button";
import { Card, CardHeader } from "@/components/ui/card";
import { EmptyState } from "@/components/ui/feedback";
import { StatCard } from "@/components/ui/stat-card";
import { age } from "@/lib/age";
import { nowLocal } from "@/lib/clinic";
import { cn } from "@/lib/cn";
import { PacsAlert } from "@/components/xray/PacsAlert";
import { thaiDate } from "@/lib/format";
import { APPT_STATUS, FILM_LABEL, type Appointment, type Patient, type SoapNote, type ToothRecord, type XrayImage } from "@/lib/types";

const SURF_TH: Record<string, string> = { M: "M", O: "O", D: "D", B: "B", L: "L" };

/** รายการแผนการรักษาที่ยังค้าง (สถานะ planned ในผังฟัน) */
export function plannedItems(chart: Record<number, ToothRecord>) {
  return Object.values(chart)
    .map((r) => {
      const surfaces = Object.entries(r.surfaces)
        .filter(([, st]) => st === "planned")
        .map(([s]) => SURF_TH[s]);
      const whole = r.whole === "planned";
      return surfaces.length || whole ? { tooth: r.tooth, procedure: r.procedure, surfaces, whole } : null;
    })
    .filter((x): x is NonNullable<typeof x> => !!x)
    .sort((a, b) => a.tooth - b.tooth);
}

function Row({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="grid grid-cols-[7.5rem_1fr] gap-3 py-2 text-sm">
      <dt className="text-ink-500">{label}</dt>
      <dd className="min-w-0 text-ink-900">{children}</dd>
    </div>
  );
}

export function OverviewTab({
  patient,
  clinical,
  chart,
  images,
  imagesError,
  onRetryImages,
  notes,
  appointments,
  canEditInfo,
  onGo,
}: {
  patient: Patient;
  clinical: boolean;
  chart: Record<number, ToothRecord>;
  images: XrayImage[];
  imagesError: string | null;
  onRetryImages: () => Promise<unknown> | void;
  notes: SoapNote[];
  appointments: Appointment[];
  canEditInfo: boolean;
  onGo: (tab: string) => void;
}) {
  const now = nowLocal();
  const upcoming = appointments.filter((a) => a.start >= now.slice(0, 10) && ["booked", "arrived", "in_room"].includes(a.status)).reverse();
  const past = appointments.filter((a) => !upcoming.includes(a)).slice(0, 5);
  const plan = plannedItems(chart);
  const lastNote = notes.find((n) => n.signedAt) ?? notes[0];
  const byType = images.reduce<Record<string, number>>((a, i) => ((a[i.filmType] = (a[i.filmType] ?? 0) + 1), a), {});
  const latestFilm = [...images].sort((a, b) => b.studyDate.localeCompare(a.studyDate))[0];
  const next = upcoming[0];
  // มาครั้งล่าสุด: นัดที่เสร็จแล้ว หรือบันทึก SOAP ล่าสุด (แล้วแต่อันไหนใหม่กว่า)
  const lastVisit = [...appointments.filter((a) => a.status === "done").map((a) => a.start.slice(0, 10)), ...notes.map((n) => n.visitDate)].sort().at(-1);
  const short = (d: string) => thaiDate(d, { day: "numeric", month: "short", year: "2-digit" });

  return (
    <div className="mx-auto grid w-full max-w-6xl gap-4 p-4 sm:p-6 lg:grid-cols-2">
      {/* สรุปสั้น ๆ ก่อนอ่านรายละเอียด */}
      <div className={cn("grid grid-cols-2 gap-3 lg:col-span-2", clinical && "xl:grid-cols-4")}>
        <StatCard
          compact
          icon={CalendarCheck}
          tone={next ? "blue" : "gray"}
          label="นัดครั้งถัดไป"
          value={next ? short(next.start.slice(0, 10)) : "ไม่มีนัด"}
          note={next ? `${next.start.slice(11)} น. · ${next.procedure}` : "ยังไม่ได้นัดครั้งต่อไป"}
        />
        <StatCard
          compact
          icon={History}
          tone={lastVisit ? "green" : "gray"}
          label="มาครั้งล่าสุด"
          value={lastVisit ? short(lastVisit) : "—"}
          note={lastVisit ? undefined : "ยังไม่เคยมารักษา"}
        />
        {clinical && (
          <>
            <StatCard
              compact
              icon={ClipboardList}
              tone={plan.length ? "amber" : "gray"}
              label="แผนรักษาที่ค้าง"
              value={plan.length}
              unit="ซี่"
              note={plan.length ? plan.map((p) => p.tooth).join(", ") : "ไม่มีงานค้าง"}
            />
            <StatCard
              compact
              icon={ScanLine}
              tone={images.length ? "violet" : "gray"}
              label="ฟิล์ม X-ray"
              value={imagesError ? "—" : images.length}
              unit={imagesError ? undefined : "ภาพ"}
              note={imagesError ? "โหลดรายการภาพไม่ได้" : latestFilm ? `ล่าสุด ${short(latestFilm.studyDate)}` : "ยังไม่มีฟิล์ม"}
            />
          </>
        )}
      </div>

      <Card>
        <CardHeader
          icon={IdCard}
          title="ข้อมูลผู้ป่วย"
          actions={
            canEditInfo && (
              <Link href={`/patients/${patient.id}/edit`} className={buttonClass("ghost", "sm")}>
                <Pencil />
                แก้ไขข้อมูล
              </Link>
            )
          }
        />
        <dl className="divide-y divide-navy-50 px-5 py-2">
          <Row label="HN">
            <span className="rounded-full bg-navy-50 px-2.5 py-px font-medium text-navy-700 tabular-nums">{patient.hn}</span>
          </Row>
          <Row label="ชื่อ-สกุล">{patient.fullName}</Row>
          <Row label="เพศ / อายุ">
            {patient.sex === "M" ? "ชาย" : "หญิง"} · {age(patient.birthDate)} ปี
          </Row>
          {patient.citizenId && (
            <Row label="เลขบัตรประชาชน">
              <span className="tabular-nums">{patient.citizenId.replace(/^(\d)(\d{4})(\d{5})(\d{2})(\d)$/, "$1-$2-$3-$4-$5")}</span>
            </Row>
          )}
          <Row label="วันเกิด">{thaiDate(patient.birthDate, { day: "numeric", month: "long", year: "numeric" })}</Row>
          <Row label="โทรศัพท์">
            {patient.phone ? (
              <span className="inline-flex items-center gap-1.5 tabular-nums">
                <Phone className="size-3.5 text-navy-600" />
                {patient.phone}
              </span>
            ) : (
              "–"
            )}
          </Row>
          {patient.emergencyContact && (
            <Row label="ผู้ติดต่อฉุกเฉิน">
              {patient.emergencyContact.name}
              {patient.emergencyContact.relation && ` (${patient.emergencyContact.relation})`} ·{" "}
              <span className="tabular-nums">{patient.emergencyContact.phone}</span>
            </Row>
          )}
          {clinical && patient.dicomPatientId && (
            <Row label="PatientID (PACS)">
              <span className="text-ink-600 tabular-nums">{patient.dicomPatientId}</span>
            </Row>
          )}
        </dl>
      </Card>

      <Card>
        <CardHeader icon={HeartPulse} title="การแจ้งเตือนทางการแพทย์" />
        <div className="grid gap-4 px-5 py-4">
          <div>
            <p className="mb-1.5 text-sm text-ink-500">แพ้ยา</p>
            {patient.allergies.length ? (
              <div className="flex flex-wrap gap-1.5">
                {patient.allergies.map((a) => (
                  <Badge key={a} tone="danger-solid" className="text-sm">
                    <TriangleAlert className="size-3.5" />
                    {a}
                  </Badge>
                ))}
              </div>
            ) : (
              <p className="flex items-center gap-1.5 text-sm text-success">
                <Check className="size-4" />
                ไม่มีประวัติแพ้ยา
              </p>
            )}
          </div>
          <div>
            <p className="mb-1.5 text-sm text-ink-500">โรคประจำตัว / ข้อควรระวัง</p>
            {patient.medicalAlerts.length ? (
              <div className="flex flex-wrap gap-1.5">
                {patient.medicalAlerts.map((a) => (
                  <Badge key={a} tone="warning" className="text-sm">
                    {a}
                  </Badge>
                ))}
              </div>
            ) : (
              <p className="text-sm text-ink-700">ไม่มี</p>
            )}
          </div>
        </div>
      </Card>

      {clinical ? (
        <>
          <Card>
            <CardHeader
              icon={ClipboardList}
              title="แผนการรักษาที่ค้าง"
              description={plan.length ? `${plan.length} ซี่ (จากผังฟัน)` : undefined}
              actions={
                <Button variant="ghost" size="sm" onClick={() => onGo("chart")}>
                  เปิดผังฟัน
                </Button>
              }
            />
            {plan.length ? (
              <ul className="divide-y divide-navy-50">
                {plan.map((p) => (
                  <li key={p.tooth} className="flex items-center gap-3 px-5 py-2.5 text-sm">
                    <span className="flex h-7 min-w-9 items-center justify-center rounded-lg bg-danger-soft px-1.5 font-semibold text-danger tabular-nums">{p.tooth}</span>
                    <span className="flex-1 text-ink-900">{p.procedure || "ยังไม่ระบุหัตถการ"}</span>
                    <span className="rounded-full bg-ink-100 px-2 py-0.5 text-xs text-ink-600">
                      {p.whole ? "ทั้งซี่" : `ด้าน ${p.surfaces.join("")}`}
                    </span>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="flex items-center gap-2 px-5 py-4 text-sm text-ink-500">
                <Check className="size-4 text-success" />
                ไม่มีแผนการรักษาค้าง
              </p>
            )}
          </Card>

          <Card>
            <CardHeader
              icon={FileImage}
              title="ฟิล์ม X-ray"
              description={latestFilm ? `ล่าสุด ${thaiDate(latestFilm.studyDate)}` : undefined}
              actions={
                <Button variant="ghost" size="sm" onClick={() => onGo("chart")}>
                  เปิด Viewer
                </Button>
              }
            />
            {imagesError ? (
              <PacsAlert message={imagesError} onRetry={onRetryImages} className="m-4" />
            ) : images.length ? (
              <div className="flex flex-wrap gap-2 px-5 py-4">
                {Object.entries(byType).map(([t, n]) => (
                  <button
                    key={t}
                    type="button"
                    onClick={() => onGo("chart")}
                    className="inline-flex items-center gap-2 rounded-xl border border-navy-100 bg-navy-50/50 px-3 py-2 text-sm text-ink-900 transition-colors hover:border-navy-300 hover:bg-navy-50"
                  >
                    <FileImage className="size-4 text-navy-600" />
                    {FILM_LABEL[t as keyof typeof FILM_LABEL]}
                    <span className="rounded-full bg-white px-1.5 font-semibold text-navy-700 tabular-nums">{n}</span>
                  </button>
                ))}
              </div>
            ) : (
              <p className="px-5 py-4 text-sm text-ink-500">ยังไม่มีฟิล์มของผู้ป่วยรายนี้</p>
            )}
          </Card>

          <Card className="lg:col-span-2">
            <CardHeader
              icon={NotebookPen}
              title="บันทึกการรักษาล่าสุด"
              actions={
                <Button variant="ghost" size="sm" onClick={() => onGo("soap")}>
                  ดูทั้งหมด ({notes.length})
                </Button>
              }
            />
            <div className="px-5 py-4">
              {lastNote ? <SoapView note={lastNote} /> : <p className="text-sm text-ink-500">ยังไม่มีบันทึกการรักษา</p>}
            </div>
          </Card>
        </>
      ) : null}

      <Card className="lg:col-span-2">
        <CardHeader
          icon={CalendarDays}
          title="นัดหมาย"
          description={upcoming.length ? `นัดที่จะถึง ${upcoming.length} ครั้ง` : "ไม่มีนัดที่จะถึง"}
          actions={
            <Link href="/appointments" className={buttonClass("ghost", "sm")}>
              <CalendarDays />
              เปิดปฏิทิน
            </Link>
          }
        />
        {upcoming.length + past.length ? (
          <ul className="divide-y divide-navy-50">
            {[...upcoming, ...past].map((a) => (
              <li key={a.id} className={cn("flex flex-wrap items-center gap-x-4 gap-y-1 px-5 py-2.5 text-sm", !upcoming.includes(a) && "text-ink-500")}>
                <span className={cn("w-44 tabular-nums", upcoming.includes(a) && "font-medium text-navy-800")}>
                  {thaiDate(a.start.slice(0, 10))} {a.start.slice(11)}
                </span>
                <span className="min-w-0 flex-1 truncate">{a.procedure}</span>
                <span className="text-ink-500">{a.dentistName}</span>
                <Badge tone={APPT_STATUS[a.status].tone}>{APPT_STATUS[a.status].label}</Badge>
              </li>
            ))}
          </ul>
        ) : (
          <p className="px-5 py-4 text-sm text-ink-500">ยังไม่มีประวัตินัดหมาย</p>
        )}
      </Card>
    </div>
  );
}

/** แผง SOAP ในห้องตรวจ: เขียนบันทึก visit วันนี้ (ทันตแพทย์) หรือดูบันทึกล่าสุด (ผู้ช่วย) */
export function TodayNotePanel({
  patientId,
  notes,
  draft,
  canWrite,
  selectedTooth,
  onSaved,
}: {
  patientId: string;
  notes: SoapNote[];
  draft: SoapNote | null;
  canWrite: boolean;
  selectedTooth: number | null;
  onSaved: (n: SoapNote) => void;
}) {
  return (
    <Card className="p-3">
      <h3 className="mb-2 flex items-center gap-2 text-sm font-semibold text-ink-900">
        <NotebookPen className="size-4 text-navy-600" />
        {canWrite ? "SOAP · วันนี้" : "บันทึกการรักษาล่าสุด"}
        {draft && <Badge tone="warning">ร่าง</Badge>}
      </h3>
      {canWrite ? (
        <SoapEditor
          key={draft ? `${draft.id}-${draft.updatedAt}` : `new-${notes.length}`}
          patientId={patientId}
          note={draft}
          selectedTooth={selectedTooth}
          compact
          onSaved={onSaved}
        />
      ) : notes[0] ? (
        <SoapView note={notes[0]} compact />
      ) : (
        <p className="text-sm text-ink-500">ยังไม่มีบันทึก</p>
      )}
    </Card>
  );
}

export function SoapTab({
  patientId,
  notes,
  draft,
  canWrite,
  onSaved,
}: {
  patientId: string;
  notes: SoapNote[];
  draft: SoapNote | null;
  canWrite: boolean;
  onSaved: (n: SoapNote) => void;
}) {
  const history = notes.filter((n) => n.id !== draft?.id);
  return (
    <div className="mx-auto grid w-full max-w-6xl items-start gap-4 p-4 sm:p-6 lg:grid-cols-[minmax(0,5fr)_minmax(0,6fr)]">
      {canWrite && (
        <Card className="lg:sticky lg:top-4">
          <CardHeader
            icon={NotebookPen}
            title="บันทึก visit วันนี้"
            description={draft ? `ร่างล่าสุด ${new Date(draft.updatedAt).toLocaleTimeString("th-TH", { timeStyle: "short" })} น.` : "ยังไม่ได้เริ่ม"}
          />
          <div className="p-4">
            <SoapEditor
              key={draft ? `${draft.id}-${draft.updatedAt}` : `new-${notes.length}`}
              patientId={patientId}
              note={draft}
              selectedTooth={null}
              onSaved={onSaved}
            />
          </div>
        </Card>
      )}
      <section className={canWrite ? "" : "lg:col-span-2"}>
        <h2 className="mb-3 flex items-center gap-2 text-lg font-bold text-navy-950">
          <History className="size-5 text-navy-600" />
          ประวัติการรักษา
          <span className="rounded-full bg-navy-50 px-2 py-px text-sm font-medium text-navy-700 tabular-nums">{history.length} ครั้ง</span>
        </h2>
        {history.length ? (
          <ol className="relative ml-1.5 grid gap-3 border-l-2 border-navy-100 pl-5">
            {history.map((n) => (
              <li key={n.id} className="relative">
                <span className="absolute top-5 -left-[1.72rem] size-3.5 rounded-full border-[3px] border-white bg-navy-500 shadow-[0_0_0_2px_var(--color-navy-100)]" />
                <Card className="p-4">
                  <SoapView note={n} />
                </Card>
              </li>
            ))}
          </ol>
        ) : (
          <EmptyState icon={<ClipboardList />} title="ยังไม่มีประวัติการรักษา" />
        )}
      </section>
    </div>
  );
}

export function SoonPanel({ title, phase, items }: { title: string; phase: string; items: string[] }) {
  return (
    <div className="mx-auto w-full max-w-2xl p-4 sm:p-6">
      <Card className="p-5">
        <div className="mb-3 flex items-center gap-2">
          <h2 className="font-semibold text-ink-900">{title}</h2>
          <Badge tone="navy">{phase}</Badge>
        </div>
        <ul className="space-y-2">
          {items.map((i) => (
            <li key={i} className="flex gap-2.5 text-sm text-ink-700">
              <Check className="mt-0.5 size-4 shrink-0 text-navy-500" />
              {i}
            </li>
          ))}
        </ul>
        <p className="mt-4 text-sm text-ink-500">ส่วนนี้อยู่ในแผนพัฒนา ยังไม่เปิดใช้ในเดโม</p>
      </Card>
    </div>
  );
}
