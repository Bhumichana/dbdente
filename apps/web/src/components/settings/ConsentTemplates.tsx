"use client";

import { ArrowDown, ArrowUp, Copy, Pencil, Plus, Trash2 } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Alert, Skeleton } from "@/components/ui/feedback";
import { Field, Input, Textarea } from "@/components/ui/input";
import { TBody, TD, TH, THead, Table } from "@/components/ui/table";
import { api } from "@/lib/api";
import { cn } from "@/lib/cn";
import { thaiDate } from "@/lib/format";
import type { ConsentCheck, SettingsConsentTemplate } from "@/lib/types";
import { ActiveBadge, ActiveToggle, EditDialog, isActive, Toolbar, upsert } from "./parts";

const VAR_LABEL: Record<string, string> = {
  patient: "ชื่อผู้ป่วย",
  procedure: "หัตถการ",
  teeth: "ซี่ฟัน",
  dentist: "ทันตแพทย์",
  clinic: "ชื่อคลินิก",
};
const SAMPLE: Record<string, string> = {
  patient: "นาย ตัวอย่าง ใจดี",
  procedure: "อุดฟัน Composite 2 ด้าน",
  teeth: "ซี่ 36",
  dentist: "ทพ. ตัวอย่าง",
  clinic: "คลินิกของคุณ",
};

type Form = { title: string; body: string[]; checks: ConsentCheck[]; active: boolean };
const blank = (): Form => ({
  title: "",
  body: ["ข้าพเจ้า {patient} ยินยอมรับการ “{procedure}” {teeth} โดย {dentist}"],
  checks: [{ id: "", label: "ข้าพเจ้ายินยอมรับการรักษาตามที่ระบุ", required: true }],
  active: true,
});

/** ตั้งค่า → เอกสารยินยอม: แก้ข้อความ ข้อยินยอม และเปิด/ปิดเทมเพลต (เอกสารที่เซ็นแล้วไม่เปลี่ยน) */
export function ConsentTemplatesTab() {
  const [list, setList] = useState<SettingsConsentTemplate[] | null>(null);
  const [vars, setVars] = useState<string[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [showInactive, setShowInactive] = useState(false);
  const [edit, setEdit] = useState<SettingsConsentTemplate | "new" | null>(null);
  const [form, setForm] = useState<Form>(blank);

  useEffect(() => {
    api<{ vars: string[]; templates: SettingsConsentTemplate[] }>("/api/settings/consent-templates")
      .then((r) => {
        setVars(r.vars);
        setList(r.templates);
      })
      .catch((e) => setError(e.message));
  }, []);

  if (error) return <Alert>{error}</Alert>;
  if (!list) return <Skeleton className="h-40" />;

  const open = (t: SettingsConsentTemplate | "new", copy = false) => {
    if (t === "new") setForm(blank());
    else
      setForm({
        title: copy ? `${t.title} (สำเนา)` : t.title,
        body: [...t.body],
        // สำเนา = ข้อใหม่ทั้งหมด (id ใหม่)
        checks: t.checks.map((c) => ({ ...c, id: copy ? "" : c.id })),
        active: copy ? true : isActive(t),
      });
    setEdit(copy ? "new" : t);
  };
  const shown = list.filter((t) => showInactive || isActive(t));

  return (
    <div className="grid gap-4">
      <Toolbar showInactive={showInactive} onShowInactive={setShowInactive} inactiveCount={list.filter((t) => !isActive(t)).length} addLabel="สร้างเอกสารใหม่" onAdd={() => open("new")}>
        <p className="text-sm text-ink-500">แก้เทมเพลตแล้วมีผลกับเอกสารที่ออกใหม่เท่านั้น — เอกสารที่ออก/เซ็นไปแล้วเก็บข้อความฉบับของตัวเองไว้</p>
      </Toolbar>
      <Table>
        <THead>
          <tr>
            <TH>ชื่อเอกสาร</TH>
            <TH className="text-right">ย่อหน้า</TH>
            <TH className="text-right">ข้อยินยอม</TH>
            <TH className="text-right">ออกไปแล้ว</TH>
            <TH>แก้ไขล่าสุด</TH>
            <TH />
          </tr>
        </THead>
        <TBody>
          {shown.map((t) => (
            <tr key={t.id} className={cn(!isActive(t) && "text-ink-400")}>
              <TD className="font-medium">
                {t.title}
                <ActiveBadge active={isActive(t)} />
              </TD>
              <TD num>{t.body.length}</TD>
              <TD num>
                {t.checks.length}
                <span className="text-xs text-ink-400"> (บังคับ {t.checks.filter((c) => c.required).length})</span>
              </TD>
              <TD num>{t.used}</TD>
              <TD className="text-xs text-ink-500">{t.updatedAt ? `${thaiDate(t.updatedAt.slice(0, 10))}${t.updatedByName ? ` · ${t.updatedByName}` : ""}` : "—"}</TD>
              <TD className="text-right whitespace-nowrap">
                <Button size="sm" variant="ghost" onClick={() => open(t, true)} aria-label={`สร้างสำเนา ${t.title}`}>
                  <Copy />
                  สำเนา
                </Button>
                <Button size="sm" variant="ghost" onClick={() => open(t)} aria-label={`แก้ไข ${t.title}`}>
                  <Pencil />
                  แก้ไข
                </Button>
              </TD>
            </tr>
          ))}
        </TBody>
      </Table>

      <EditDialog<SettingsConsentTemplate>
        open={edit !== null}
        onOpenChange={(v) => !v && setEdit(null)}
        title={edit === "new" ? "สร้างเอกสารยินยอม" : "แก้ไขเอกสารยินยอม"}
        description={edit && edit !== "new" && edit.used > 0 ? `ออกไปแล้ว ${edit.used} ฉบับ — ฉบับเดิมไม่เปลี่ยน` : undefined}
        path={edit === "new" || !edit ? "/api/settings/consent-templates" : `/api/settings/consent-templates/${edit.id}`}
        method={edit === "new" ? "POST" : "PUT"}
        body={() => form}
        savedMessage="บันทึกเอกสารยินยอมแล้ว"
        onSaved={(row) => setList((l) => l && upsert(l, row))}
        wide
      >
        {(fe) => <TemplateEditor form={form} setForm={setForm} vars={vars} fe={fe} isNew={edit === "new"} />}
      </EditDialog>
    </div>
  );
}

function TemplateEditor({ form, setForm, vars, fe, isNew }: { form: Form; setForm: (f: Form) => void; vars: string[]; fe: (f: string) => string | null; isNew: boolean }) {
  // ย่อหน้าที่กำลังแก้ + ตำแหน่งเคอร์เซอร์ (ปุ่มตัวแปรแทรกตรงนั้น)
  const focus = useRef<{ i: number; pos: number }>({ i: 0, pos: 0 });
  const refs = useRef<(HTMLTextAreaElement | null)[]>([]);

  const setPara = (i: number, v: string) => setForm({ ...form, body: form.body.map((b, j) => (j === i ? v : b)) });
  const move = <T,>(arr: T[], i: number, d: number) => {
    const a = [...arr];
    [a[i], a[i + d]] = [a[i + d], a[i]];
    return a;
  };
  const insertVar = (v: string) => {
    const { i, pos } = focus.current;
    const text = form.body[i] ?? "";
    const p = Math.min(pos, text.length);
    const token = `{${v}}`;
    setPara(i, text.slice(0, p) + token + text.slice(p));
    focus.current = { i, pos: p + token.length };
    requestAnimationFrame(() => {
      const el = refs.current[i];
      el?.focus();
      el?.setSelectionRange(p + token.length, p + token.length);
    });
  };
  /** แทนตัวแปรด้วยค่าตัวอย่าง · ตัวแปรที่ไม่รู้จัก (สะกดผิด) เน้นสีแดง */
  const fill = (t: string) =>
    t.split(/(\{[^{}]*\})/g).map((part, i) => {
      const m = /^\{([^{}]*)\}$/.exec(part);
      if (!m) return part;
      if (SAMPLE[m[1]] !== undefined) return SAMPLE[m[1]];
      return (
        <mark key={i} className="rounded bg-danger-soft px-0.5 text-danger" title="ไม่รู้จักตัวแปรนี้">
          {part}
        </mark>
      );
    });

  return (
    <>
      <Field label="ชื่อเอกสาร" error={fe("title")}>
        {(p) => <Input {...p} value={form.title} onChange={(e) => setForm({ ...form, title: e.target.value })} autoFocus={isNew} maxLength={200} />}
      </Field>

      <div className="grid gap-2">
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="text-sm font-medium text-ink-700">เนื้อหา</span>
          <span className="flex-1" />
          <span className="text-xs text-ink-500">แทรกตัวแปร:</span>
          {vars.map((v) => (
            <button
              key={v}
              type="button"
              onMouseDown={(e) => e.preventDefault()} // ไม่ให้ช่องที่กำลังพิมพ์เสีย focus
              onClick={() => insertVar(v)}
              className="rounded-full border border-navy-100 bg-navy-50 px-2 py-0.5 text-xs text-navy-800 hover:bg-navy-100"
              title={`แทรก {${v}}`}
            >
              {VAR_LABEL[v] ?? v}
            </button>
          ))}
        </div>
        {form.body.map((b, i) => (
          <div key={i} className="flex items-start gap-1.5">
            <span className="w-5 pt-2 text-right font-mono text-xs text-ink-400">{i + 1}</span>
            <Textarea
              ref={(el) => {
                refs.current[i] = el;
              }}
              aria-label={`ย่อหน้า ${i + 1}`}
              value={b}
              onChange={(e) => setPara(i, e.target.value)}
              onSelect={(e) => (focus.current = { i, pos: e.currentTarget.selectionStart })}
              onFocus={(e) => (focus.current = { i, pos: e.currentTarget.selectionStart })}
              className="min-h-16 flex-1"
              maxLength={3000}
            />
            <div className="flex flex-col">
              <IconBtn label="เลื่อนขึ้น" disabled={i === 0} onClick={() => setForm({ ...form, body: move(form.body, i, -1) })}>
                <ArrowUp />
              </IconBtn>
              <IconBtn label="เลื่อนลง" disabled={i === form.body.length - 1} onClick={() => setForm({ ...form, body: move(form.body, i, 1) })}>
                <ArrowDown />
              </IconBtn>
              <IconBtn label="ลบย่อหน้า" disabled={form.body.length <= 1} onClick={() => setForm({ ...form, body: form.body.filter((_, j) => j !== i) })}>
                <Trash2 />
              </IconBtn>
            </div>
          </div>
        ))}
        {fe("body") && <p className="text-xs text-danger">{fe("body")}</p>}
        <Button
          type="button"
          size="sm"
          variant="secondary"
          className="justify-self-start"
          onClick={() => {
            setForm({ ...form, body: [...form.body, ""] });
            focus.current = { i: form.body.length, pos: 0 };
          }}
        >
          <Plus />
          เพิ่มย่อหน้า
        </Button>
      </div>

      <div className="grid gap-2">
        <span className="text-sm font-medium text-ink-700">ข้อยินยอม (ผู้ป่วยติ๊กบนแท็บเล็ต)</span>
        {form.checks.map((c, i) => (
          <div key={i} className="flex items-center gap-2">
            <Input aria-label={`ข้อยินยอม ${i + 1}`} value={c.label} onChange={(e) => setForm({ ...form, checks: form.checks.map((x, j) => (j === i ? { ...x, label: e.target.value } : x)) })} maxLength={300} className="flex-1" />
            <label className="flex shrink-0 items-center gap-1.5 text-sm text-ink-700">
              <input type="checkbox" className="size-4 accent-navy-700" checked={c.required} onChange={(e) => setForm({ ...form, checks: form.checks.map((x, j) => (j === i ? { ...x, required: e.target.checked } : x)) })} />
              บังคับ
            </label>
            <IconBtn label="ลบข้อยินยอม" disabled={form.checks.length <= 1} onClick={() => setForm({ ...form, checks: form.checks.filter((_, j) => j !== i) })}>
              <Trash2 />
            </IconBtn>
          </div>
        ))}
        {fe("checks") && <p className="text-xs text-danger">{fe("checks")}</p>}
        <Button type="button" size="sm" variant="secondary" className="justify-self-start" disabled={form.checks.length >= 10} onClick={() => setForm({ ...form, checks: [...form.checks, { id: "", label: "", required: false }] })}>
          <Plus />
          เพิ่มข้อยินยอม
        </Button>
      </div>

      {!isNew && <ActiveToggle checked={form.active} onChange={(active) => setForm({ ...form, active })} hint="ปิดแล้วจะไม่มีให้เลือกตอนออกเอกสารใหม่ เอกสารที่ออกไปแล้วยังเปิดดู/พิมพ์ได้" />}

      <details className="rounded-lg border border-ink-200 bg-navy-50/40 px-4 py-3" open>
        <summary className="cursor-pointer text-sm font-medium text-ink-700">ตัวอย่างที่ผู้ป่วยจะเห็น</summary>
        <div className="mt-3 grid gap-2 text-sm leading-relaxed text-ink-800">
          <p className="text-center font-semibold">{form.title.trim() ? fill(form.title) : "—"}</p>
          {form.body.filter((b) => b.trim()).map((b, i) => (
            <p key={i} className="indent-8">
              {fill(b)}
            </p>
          ))}
          <ul className="mt-1 grid gap-1">
            {form.checks.map((c, i) => (
              <li key={i} className="flex items-start gap-2">
                <span className="mt-0.5 inline-block size-4 shrink-0 rounded border border-ink-400" />
                <span>
                  {c.label || "—"}
                  {c.required && <Badge className="ml-1.5 px-1.5 py-0">บังคับ</Badge>}
                </span>
              </li>
            ))}
          </ul>
        </div>
      </details>
    </>
  );
}

function IconBtn({ label, disabled, onClick, children }: { label: string; disabled?: boolean; onClick: () => void; children: React.ReactNode }) {
  return (
    <button type="button" aria-label={label} title={label} disabled={disabled} onClick={onClick} className="rounded-md p-1.5 text-ink-500 hover:bg-ink-100 disabled:opacity-30 [&_svg]:size-4">
      {children}
    </button>
  );
}
