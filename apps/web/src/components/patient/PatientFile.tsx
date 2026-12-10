"use client";

import { ClipboardList, FileSignature, LayoutDashboard, NotebookPen, Phone, Receipt, ScanLine, ShieldCheck, TriangleAlert } from "lucide-react";
import { useParams, usePathname, useRouter, useSearchParams } from "next/navigation";
import { useCallback, useEffect, useState } from "react";
import type { Dentition } from "@/components/chart/ToothChart";
import { Badge } from "@/components/ui/badge";
import { PatientAvatar } from "@/components/ui/patient-avatar";
import { Alert, Skeleton } from "@/components/ui/feedback";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { toast } from "@/components/ui/toast";
import { age } from "@/lib/age";
import { api, ApiError } from "@/lib/api";
import { todayTH } from "@/lib/format";
import { useSession } from "@/lib/session";
import type { Appointment, Patient, Role, SoapNote, ToothRecord, XrayImage } from "@/lib/types";
import { PatientBilling } from "@/components/billing/PatientBilling";
import { PatientConsents } from "@/components/consent/PatientConsents";
import { TreatmentPlans } from "@/components/plan/TreatmentPlans";
import { LineLink } from "./LineLink";
import { OverviewTab, SoapTab, TodayNotePanel } from "./panels";
import { TreatmentWorkspace } from "./TreatmentWorkspace";

const CLINICAL: Role[] = ["owner", "dentist", "assistant"];

const TABS = [
  { value: "overview", label: "ภาพรวม", icon: LayoutDashboard, roles: ["owner", "dentist", "receptionist", "assistant"] },
  { value: "chart", label: "ผังฟัน & ฟิล์ม", icon: ScanLine, roles: CLINICAL },
  { value: "soap", label: "บันทึกการรักษา", icon: NotebookPen, roles: CLINICAL },
  { value: "plan", label: "แผนการรักษา", icon: ClipboardList, roles: ["owner", "dentist", "receptionist", "assistant"] },
  { value: "billing", label: "การเงิน", icon: Receipt, roles: ["owner", "receptionist"] },
  { value: "consent", label: "เอกสารยินยอม", icon: FileSignature, roles: ["owner", "dentist", "receptionist", "assistant"] },
] as const satisfies { value: string; label: string; icon: unknown; roles: Role[] }[];

/** แฟ้มผู้ป่วย: แถบแจ้งเตือน + แท็บ (แท็บที่เลือกอยู่ใน ?tab= เพื่อให้ลิงก์/ย้อนกลับได้) */
export function PatientFile() {
  const { id } = useParams<{ id: string }>();
  const user = useSession((s) => s.user);
  const role = user?.role;
  const clinical = !!role && CLINICAL.includes(role);
  const canWrite = role === "owner" || role === "dentist";

  const router = useRouter();
  const pathname = usePathname();
  const search = useSearchParams();
  const tabs = TABS.filter((t) => role && (t.roles as readonly Role[]).includes(role));
  const tab = tabs.find((t) => t.value === search.get("tab"))?.value ?? (clinical ? "chart" : "overview");
  const go = (v: string) => router.replace(`${pathname}?tab=${v}`, { scroll: false });

  const [patient, setPatient] = useState<Patient | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [chart, setChart] = useState<Record<number, ToothRecord>>({});
  const [images, setImages] = useState<XrayImage[]>([]);
  /** โหลดรายการภาพไม่ได้ (PACS ล่ม) — แสดงแถบเตือนเฉพาะส่วนภาพ ไม่ทำให้ทั้งหน้าพัง */
  const [imagesError, setImagesError] = useState<string | null>(null);
  const [notes, setNotes] = useState<SoapNote[]>([]);
  const [appointments, setAppointments] = useState<Appointment[]>([]);
  const [pacsReadOnly, setPacsReadOnly] = useState(false);
  // สถานะห้องตรวจอยู่ที่นี่ → สลับแท็บแล้วกลับมายังอยู่ที่ซี่/ฟิล์มเดิม
  const [selected, setSelected] = useState<number | null>(null);
  const [openSops, setOpenSops] = useState<string[]>([]);
  const [dentition, setDentition] = useState<Dentition>("permanent");

  const loadImages = useCallback(
    () =>
      api<XrayImage[]>(`/api/patients/${id}/images`)
        .then((list) => {
          setImages(list);
          setImagesError(null);
        })
        .catch((e: Error) => setImagesError(e.message || "โหลดภาพ X-ray ไม่ได้")),
    [id],
  );

  const loadChart = useCallback(() => {
    if (!clinical) return;
    api<ToothRecord[]>(`/api/patients/${id}/chart`).then((list) => setChart(Object.fromEntries(list.map((r) => [r.tooth, r]))));
  }, [id, clinical]);

  useEffect(() => {
    api<Patient>(`/api/patients/${id}`)
      .then((p) => {
        setPatient(p);
        const a = age(p.birthDate);
        setDentition(a < 6 ? "primary" : a < 13 ? "mixed" : "permanent");
      })
      .catch((e: ApiError) => setError(e.message));
    api<{ readOnly: boolean }>("/api/health").then((h) => setPacsReadOnly(h.readOnly));
    api<Appointment[]>(`/api/appointments?patientId=${id}`).then(setAppointments);
    if (!clinical) return;
    loadChart();
    api<SoapNote[]>(`/api/patients/${id}/notes`).then(setNotes);
    loadImages();
  }, [id, clinical, loadImages, loadChart]);

  // แตะซี่ฟัน → เปิดฟิล์มล่าสุดของซี่นั้นอัตโนมัติ
  function selectTooth(t: number | null) {
    setSelected(t);
    if (t == null) return;
    const latest = images.find((i) => i.teeth.includes(t));
    if (latest) setOpenSops([latest.sopInstanceUid]);
  }

  async function saveTooth(r: ToothRecord) {
    const saved = await api<ToothRecord | null>(`/api/patients/${id}/chart/${r.tooth}`, {
      method: "PUT",
      body: JSON.stringify(r),
    });
    setChart((c) => {
      const next = { ...c };
      if (saved) next[r.tooth] = saved;
      else delete next[r.tooth];
      return next;
    });
    toast(saved ? `บันทึกซี่ ${r.tooth} แล้ว` : `ล้างข้อมูลซี่ ${r.tooth} แล้ว`);
  }

  function upsertNote(n: SoapNote) {
    setNotes((list) => {
      const rest = list.filter((x) => x.id !== n.id);
      return [n, ...rest].sort((a, b) => b.visitDate.localeCompare(a.visitDate) || b.createdAt.localeCompare(a.createdAt));
    });
  }

  if (error) return <Alert className="m-4 sm:m-6">{error}</Alert>;
  if (!patient) {
    return (
      <div className="grid gap-3 p-6">
        <Skeleton className="h-6 w-64" />
        <Skeleton className="h-40 w-full" />
      </div>
    );
  }

  // ร่าง SOAP ของผู้ใช้คนนี้ใน visit วันนี้ (ยังไม่ลงนาม)
  const draft = notes.find((n) => n.visitDate === todayTH() && n.authorId === user?.id && !n.signedAt) ?? null;
  const hasAlert = patient.allergies.length > 0 || patient.medicalAlerts.length > 0;

  return (
    <div className="flex h-full flex-col">
      {/* หัวแฟ้ม: ตัวตนผู้ป่วย + ข้อควรระวัง (แพ้ยาต้องเห็นทุกแท็บ) */}
      <header className="relative shrink-0 overflow-hidden border-b border-white bg-gradient-to-r from-white/90 via-navy-50/80 to-navy-100/70">
        <div className="flex flex-wrap items-center gap-x-4 gap-y-2 px-3 py-3 sm:px-5">
          <PatientAvatar name={patient.fullName} className="size-12 text-xl ring-4 ring-white" />
          <div className="min-w-0">
            <h1 className="truncate text-xl font-bold text-navy-950">{patient.fullName}</h1>
            <p className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-sm text-ink-600">
              <span className="rounded-full bg-white px-2.5 py-px font-medium text-navy-700 tabular-nums ring-1 ring-navy-100">{patient.hn}</span>
              <span>
                {patient.sex === "M" ? "ชาย" : "หญิง"} · {age(patient.birthDate)} ปี
              </span>
              {patient.phone && (
                <span className="flex items-center gap-1 tabular-nums">
                  <Phone className="size-3.5 text-navy-600" />
                  {patient.phone}
                </span>
              )}
              <LineLink patient={patient} role={role} onChange={(p) => setPatient((cur) => cur && { ...cur, ...p })} />
            </p>
          </div>
          {hasAlert ? (
            <div
              role="alert"
              className="flex min-w-0 flex-wrap items-center gap-x-5 gap-y-1 rounded-xl bg-danger px-3.5 py-2 text-sm text-white shadow-md shadow-danger/25 sm:ml-auto"
            >
              {patient.allergies.length > 0 && (
                <span className="flex items-center gap-1.5">
                  <TriangleAlert className="size-4 shrink-0" />
                  <b>แพ้ยา:</b> {patient.allergies.join(", ")}
                </span>
              )}
              {patient.medicalAlerts.length > 0 && (
                <span>
                  <b>โรคประจำตัว/ข้อควรระวัง:</b> {patient.medicalAlerts.join(", ")}
                </span>
              )}
            </div>
          ) : (
            <span className="flex items-center gap-1.5 rounded-full bg-success-soft px-3 py-1 text-sm font-medium text-success sm:ml-auto">
              <ShieldCheck className="size-4" />
              ไม่มีประวัติแพ้ยา
            </span>
          )}
        </div>
      </header>

      <Tabs value={tab} onValueChange={go} className="flex min-h-0 flex-1 flex-col">
        <TabsList>
          {tabs.map((t) => (
            <TabsTrigger key={t.value} value={t.value}>
              <t.icon />
              {t.label}
              {t.value === "soap" && draft && (
                <Badge tone="warning" className="px-1.5 py-0 text-[10px]">
                  ร่าง
                </Badge>
              )}
            </TabsTrigger>
          ))}
        </TabsList>

        <TabsContent value="overview" className="overflow-y-auto">
          <OverviewTab
            patient={patient}
            clinical={clinical}
            chart={chart}
            images={images}
            imagesError={imagesError}
            onRetryImages={loadImages}
            notes={notes}
            appointments={appointments}
            canEditInfo={role === "owner" || role === "receptionist"}
            onGo={go}
          />
        </TabsContent>

        {clinical && (
          <>
            <TabsContent value="chart" className="flex flex-col data-[state=inactive]:hidden">
              <TreatmentWorkspace
                patientId={id}
                chart={chart}
                images={images}
                imagesError={imagesError}
                selected={selected}
                onSelect={selectTooth}
                openSops={openSops}
                onOpen={setOpenSops}
                dentition={dentition}
                onDentition={setDentition}
                canEditChart={canWrite}
                canUpload={!pacsReadOnly}
                onSaveTooth={saveTooth}
                onImagesChanged={loadImages}
                notesPanel={
                  <TodayNotePanel
                    patientId={id}
                    notes={notes}
                    draft={draft}
                    canWrite={canWrite}
                    selectedTooth={selected}
                    onSaved={upsertNote}
                  />
                }
              />
            </TabsContent>
            <TabsContent value="soap" className="overflow-y-auto">
              <SoapTab patientId={id} notes={notes} draft={draft} canWrite={canWrite} onSaved={upsertNote} />
            </TabsContent>
          </>
        )}

        {role === "owner" || role === "receptionist" ? (
          <TabsContent value="billing" className="overflow-y-auto">
            <PatientBilling patient={patient} />
          </TabsContent>
        ) : null}
        {role && (
          <TabsContent value="plan" className="overflow-y-auto">
            <TreatmentPlans patientId={id} role={role} onChartChanged={loadChart} />
          </TabsContent>
        )}
        <TabsContent value="consent" className="overflow-y-auto">
          <PatientConsents patientId={id} />
        </TabsContent>
      </Tabs>
    </div>
  );
}
