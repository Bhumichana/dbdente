"use client";

import { Select } from "@/components/ui/input";
import { useBranches } from "@/lib/branch";
import { cn } from "@/lib/cn";
import { useRole } from "@/lib/session";

/** "all" = ทุกสาขา · id = สาขาเดียว */
export type BranchScope = string;

/** query string ของตัวกรองสาขา (ใช้ได้เฉพาะเจ้าของ — บทบาทอื่น server ใช้สาขาที่ทำงานอยู่เสมอ) */
export const branchQuery = (scope: BranchScope) => (scope && scope !== "all" ? `&branch=${encodeURIComponent(scope)}` : "");

/** ตัวเลือกสาขาของรายงาน — แสดงเฉพาะเจ้าของคลินิกที่มีมากกว่า 1 สาขา */
export function BranchFilter({ value, onChange, className }: { value: BranchScope; onChange: (v: BranchScope) => void; className?: string }) {
  const role = useRole();
  const { branches, multi } = useBranches();
  if (role !== "owner" || !multi) return null;
  return (
    <Select aria-label="สาขา" value={value} onChange={(e) => onChange(e.target.value)} className={cn("h-10 w-48 rounded-xl", className)}>
      <option value="all">ทุกสาขา</option>
      {branches.map((b) => (
        <option key={b.id} value={b.id}>
          {b.name}
        </option>
      ))}
    </Select>
  );
}
