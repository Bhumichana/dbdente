"use client";

import { Building2, Check, ChevronDown } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { switchBranch, useBranches } from "@/lib/branch";
import { cn } from "@/lib/cn";

/** ตัวเลือกสาขาบนแถบบน — แสดงเมื่อผู้ใช้ทำงานได้มากกว่า 1 สาขา */
export function BranchSwitcher() {
  const { branches, current, multi } = useBranches();
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent) => !ref.current?.contains(e.target as Node) && setOpen(false);
    const esc = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    document.addEventListener("mousedown", close);
    document.addEventListener("keydown", esc);
    return () => {
      document.removeEventListener("mousedown", close);
      document.removeEventListener("keydown", esc);
    };
  }, [open]);
  if (!multi || !current) return null;
  return (
    <div ref={ref} className="relative shrink-0">
      <button
        onClick={() => setOpen((v) => !v)}
        aria-haspopup="listbox"
        aria-expanded={open}
        title="เปลี่ยนสาขา"
        className="flex h-11 items-center gap-2 rounded-xl border border-navy-100 bg-white px-3 text-sm font-semibold text-navy-900 shadow-sm transition-colors hover:border-navy-300"
      >
        <Building2 className="size-5 text-navy-700" />
        <span className="hidden max-w-40 truncate sm:inline">{current.name}</span>
        <ChevronDown className="size-4 text-ink-500" />
      </button>
      {open && (
        <ul role="listbox" className="absolute right-0 top-12 z-50 w-64 overflow-hidden rounded-xl border border-navy-100 bg-white py-1 shadow-lg">
          <li className="px-3 pb-1 pt-2 text-xs font-medium text-ink-500">สาขาที่ทำงาน</li>
          {branches.map((b) => (
            <li key={b.id}>
              <button
                role="option"
                aria-selected={b.id === current.id}
                onClick={() => {
                  setOpen(false);
                  switchBranch(b.id);
                }}
                className={cn("flex w-full items-center gap-2 px-3 py-2.5 text-left text-sm hover:bg-navy-50", b.id === current.id && "font-semibold text-navy-800")}
              >
                <span className="flex-1 truncate">{b.name}</span>
                {b.code && <span className="rounded bg-navy-50 px-1.5 text-xs text-navy-700">{b.code}</span>}
                {b.id === current.id && <Check className="size-4 text-navy-700" />}
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
