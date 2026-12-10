"use client";

import { SURFACE } from "@/components/ui/card";
import { cn } from "@/lib/cn";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { STATUS_STYLE, SURFACE_LABEL } from "@/lib/fdi";
import type { Surface, ToothRecord, ToothStatus } from "@/lib/types";
import { ToothGlyph } from "./ToothGlyph";

const BRUSHES: (ToothStatus | "clear")[] = ["planned", "completed", "existing", "clear"];
const WHOLE: { v: ToothRecord["whole"] | ""; l: string }[] = [
  { v: "", l: "—" },
  { v: "planned", l: "วางแผน" },
  { v: "completed", l: "ทำเสร็จ" },
  { v: "existing", l: "เดิม" },
  { v: "missing", l: "ไม่มีฟัน/ถอนแล้ว" },
];

export function ToothEditor({
  tooth,
  record,
  canEdit,
  onSave,
}: {
  tooth: number;
  record?: ToothRecord;
  canEdit: boolean;
  onSave: (r: ToothRecord) => Promise<void>;
}) {
  const [draft, setDraft] = useState<ToothRecord>(() => record ?? { tooth, surfaces: {} });
  const [brush, setBrush] = useState<ToothStatus | "clear">("planned");
  const [saving, setSaving] = useState(false);

  const dirty = JSON.stringify(draft) !== JSON.stringify(record ?? { tooth, surfaces: {} });

  function paint(s: Surface) {
    if (!canEdit) return;
    setDraft((d) => {
      const surfaces = { ...d.surfaces };
      if (brush === "clear" || surfaces[s] === brush) delete surfaces[s];
      else surfaces[s] = brush;
      return { ...d, surfaces };
    });
  }

  async function save() {
    setSaving(true);
    try {
      await onSave(draft);
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className={cn(SURFACE, "p-4")}>
      <div className="mb-3 flex items-center gap-2.5">
        <span className="flex h-9 min-w-11 items-center justify-center rounded-xl bg-gradient-to-b from-navy-500 to-navy-700 px-2 text-lg font-bold text-white tabular-nums shadow-sm">
          {tooth}
        </span>
        <div className="min-w-0 leading-tight">
          <h3 className="font-bold text-navy-950">ซี่ {tooth}</h3>
          <p className="text-xs text-ink-500">{canEdit ? "แก้ไขสถานะฟันซี่นี้" : "ดูอย่างเดียว"}</p>
        </div>
      </div>
      <div className="flex gap-4">
        <div className="shrink-0">
          <ToothGlyph tooth={tooth} record={draft} size={108} onSurface={canEdit ? paint : undefined} showLetters />
        </div>
        <div className="min-w-0 flex-1 space-y-2 text-sm">
          {canEdit && (
            <div className="flex flex-wrap gap-1">
              {BRUSHES.map((b) => (
                <button
                  key={b}
                  onClick={() => setBrush(b)}
                  className={cn(
                    "flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs transition-colors",
                    brush === b
                      ? "border-transparent bg-gradient-to-b from-navy-500 to-navy-700 font-medium text-white shadow-sm"
                      : "border-navy-100 bg-white text-ink-700 hover:border-navy-300",
                  )}
                >
                  {b !== "clear" && <span className="h-2.5 w-2.5 rounded-sm" style={{ background: STATUS_STYLE[b].fill }} />}
                  {b === "clear" ? "ลบสี" : STATUS_STYLE[b].label.split(" ")[0]}
                </button>
              ))}
            </div>
          )}
          <p className="text-xs text-ink-500">
            {canEdit ? "แตะด้านของฟันเพื่อระบายสี: " : ""}
            {Object.entries(draft.surfaces)
              .map(([s, st]) => `${s} (${SURFACE_LABEL[s as Surface]}) = ${STATUS_STYLE[st!].label.split(" ")[0]}`)
              .join(", ") || "ยังไม่มีการบันทึกด้านฟัน"}
          </p>
          <label className="flex items-center gap-2">
            <span className="w-20 shrink-0 text-ink-500">ทั้งซี่</span>
            <select
              disabled={!canEdit}
              value={draft.whole ?? ""}
              onChange={(e) => setDraft({ ...draft, whole: (e.target.value || undefined) as ToothRecord["whole"] })}
              className="h-9 min-w-0 flex-1 rounded-xl border border-navy-100 bg-white px-2.5 focus:border-navy-500 focus:ring-2 focus:ring-navy-100 focus:outline-none disabled:bg-ink-50"
            >
              {WHOLE.map((w) => (
                <option key={w.l} value={w.v}>
                  {w.l}
                </option>
              ))}
            </select>
          </label>
          <label className="flex items-center gap-2">
            <span className="w-20 shrink-0 text-ink-500">หัตถการ</span>
            <input
              disabled={!canEdit}
              value={draft.procedure ?? ""}
              onChange={(e) => setDraft({ ...draft, procedure: e.target.value })}
              placeholder="เช่น Composite MO, RCT, Crown"
              className="h-9 min-w-0 flex-1 rounded-xl border border-navy-100 bg-white px-2.5 placeholder:text-ink-400 focus:border-navy-500 focus:ring-2 focus:ring-navy-100 focus:outline-none disabled:bg-ink-50"
            />
          </label>
        </div>
      </div>
      <textarea
        disabled={!canEdit}
        value={draft.note ?? ""}
        onChange={(e) => setDraft({ ...draft, note: e.target.value })}
        placeholder="บันทึกเพิ่มเติม"
        rows={2}
        className="mt-3 w-full rounded-xl border border-navy-100 bg-white px-2.5 py-2 text-sm placeholder:text-ink-400 focus:border-navy-500 focus:ring-2 focus:ring-navy-100 focus:outline-none disabled:bg-ink-50"
      />
      {canEdit && (
        <div className="mt-3 flex justify-end gap-2">
          {dirty && (
            <Button variant="ghost" onClick={() => setDraft(record ?? { tooth, surfaces: {} })}>
              ยกเลิก
            </Button>
          )}
          <Button disabled={!dirty || saving} onClick={save}>
            {saving ? "กำลังบันทึก…" : "บันทึก"}
          </Button>
        </div>
      )}
    </div>
  );
}
