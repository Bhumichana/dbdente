"use client";

import { Pencil } from "lucide-react";
import { useEffect, useState } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Field, Input, Textarea } from "@/components/ui/input";
import { TBody, TD, TH, THead, Table } from "@/components/ui/table";
import { api } from "@/lib/api";
import { cn } from "@/lib/cn";
import type { Branch } from "@/lib/types";
import { ActiveBadge, ActiveToggle, EditDialog, isActive, Toolbar, upsert } from "./parts";
import type { SetData } from "./SettingsPage";

const EMPTY = { name: "", code: "", branchNo: "", phone: "", address: "", active: true };

/**
 * สาขา: ชื่อ · รหัสในเลขเอกสาร · ที่อยู่/โทร/เลขสาขาบนใบเสร็จ
 * สาขาหลักใช้ที่อยู่ของคลินิก (แท็บข้อมูลคลินิก) เมื่อไม่ได้กรอกแยก
 */
export function BranchesTab({ branches, setData }: { branches: Branch[]; setData: SetData }) {
  const [rows, setRows] = useState<Branch[]>(branches);
  const [showInactive, setShowInactive] = useState(false);
  const [edit, setEdit] = useState<Branch | "new" | null>(null);
  const [form, setForm] = useState(EMPTY);

  // จำนวนเก้าอี้/พนักงานต่อสาขา
  useEffect(() => {
    api<Branch[]>("/api/settings/branches").then(setRows, () => {});
  }, []);

  const open = (b: Branch | "new") => {
    setForm(
      b === "new"
        ? EMPTY
        : { name: b.name, code: b.code, branchNo: b.branchNo ?? "", phone: b.phone ?? "", address: b.address ?? "", active: isActive(b) },
    );
    setEdit(b);
  };
  const shown = rows.filter((b) => showInactive || isActive(b));
  const isMain = edit !== "new" && !!edit?.main;

  return (
    <div className="grid gap-4">
      <Toolbar showInactive={showInactive} onShowInactive={setShowInactive} inactiveCount={rows.filter((b) => !isActive(b)).length} addLabel="เพิ่มสาขา" onAdd={() => open("new")}>
        <p className="max-w-xl text-sm text-ink-500">
          ผู้ป่วย แฟ้มการรักษา และแผนการรักษาใช้ร่วมกันทุกสาขา · คิว เก้าอี้ บิล เลขใบเสร็จ ปิดยอด และสต็อก แยกตามสาขา
        </p>
      </Toolbar>
      <Table>
        <THead>
          <tr>
            <TH>สาขา</TH>
            <TH>รหัสในเลขเอกสาร</TH>
            <TH>เลขสาขา (ภ.พ.20)</TH>
            <TH>เบอร์โทร</TH>
            <TH className="text-right">เก้าอี้</TH>
            <TH className="text-right">พนักงาน</TH>
            <TH />
          </tr>
        </THead>
        <TBody>
          {shown.map((b) => (
            <tr key={b.id} className={cn(!isActive(b) && "text-ink-400")}>
              <TD className="font-medium">
                {b.name}
                {b.main && (
                  <Badge tone="navy" className="ml-2 align-middle">
                    สาขาหลัก
                  </Badge>
                )}
                <ActiveBadge active={isActive(b)} />
              </TD>
              <TD className="font-mono">{b.code ? `RC${b.code}-…` : "RC… (ไม่มีรหัส)"}</TD>
              <TD className="font-mono">{b.branchNo ?? (b.main ? "ตามข้อมูลคลินิก" : "—")}</TD>
              <TD className="font-mono">{b.phone ?? (b.main ? "ตามข้อมูลคลินิก" : "—")}</TD>
              <TD num>{b.chairs ?? "—"}</TD>
              <TD num>{b.staff ?? "—"}</TD>
              <TD className="text-right">
                <Button size="sm" variant="ghost" onClick={() => open(b)} aria-label={`แก้ไข ${b.name}`}>
                  <Pencil />
                  แก้ไข
                </Button>
              </TD>
            </tr>
          ))}
        </TBody>
      </Table>
      <p className="text-sm text-ink-500">
        เพิ่มสาขาแล้ว: เพิ่มเก้าอี้ของสาขาที่แท็บ <b>เก้าอี้ทำฟัน</b> · มอบหมายพนักงานที่แท็บ <b>ผู้ใช้และบทบาท</b> · ตั้งราคาเฉพาะสาขา (ถ้ามี) ที่แท็บ <b>หัตถการและราคา</b>
      </p>

      <EditDialog<Branch>
        open={edit !== null}
        onOpenChange={(v) => !v && setEdit(null)}
        title={edit === "new" ? "เพิ่มสาขา" : "แก้ไขสาขา"}
        path={edit === "new" || !edit ? "/api/settings/branches" : `/api/settings/branches/${edit.id}`}
        method={edit === "new" ? "POST" : "PUT"}
        body={() => form}
        savedMessage="บันทึกสาขาแล้ว"
        wide
        onSaved={(row) => {
          const prev = rows.find((b) => b.id === row.id);
          setRows((r) => upsert(r, { ...row, chairs: prev?.chairs ?? 0, staff: prev?.staff ?? 0 }));
          setData((d) => d && { ...d, branches: upsert(d.branches, row) });
        }}
      >
        {(fe) => (
          <>
            <div className="grid gap-4 sm:grid-cols-[1fr_10rem]">
              <Field label="ชื่อสาขา" hint="แสดงบนใบเสร็จ จอคิว และข้อความ LINE" error={fe("name")}>
                {(p) => <Input {...p} value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} autoFocus maxLength={60} />}
              </Field>
              <Field label="รหัสสาขา" hint={isMain ? "สาขาหลักไม่มีรหัส" : "A-Z/0-9 ไม่เกิน 4 ตัว"} error={fe("code")}>
                {(p) => (
                  <Input
                    {...p}
                    value={form.code}
                    disabled={isMain}
                    onChange={(e) => setForm({ ...form, code: e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, 4) })}
                    className="font-mono"
                    placeholder="B2"
                  />
                )}
              </Field>
            </div>
            {!isMain && (
              <p className="-mt-2 text-sm text-ink-500">
                เลขใบเสร็จของสาขานี้: <span className="font-mono">RC{form.code || "B2"}-6912-0001</span> (รันแยกจากสาขาอื่น) · ตั้งแล้วไม่ควรเปลี่ยน
              </p>
            )}
            <div className="grid gap-4 sm:grid-cols-2">
              <Field label="เลขสาขา 5 หลัก" hint="ตามทะเบียน ภ.พ.20 — ใช้กับใบกำกับภาษี (สำนักงานใหญ่เว้นว่าง)" error={fe("branchNo")}>
                {(p) => (
                  <Input {...p} value={form.branchNo} onChange={(e) => setForm({ ...form, branchNo: e.target.value.replace(/\D/g, "").slice(0, 5) })} inputMode="numeric" className="font-mono" placeholder="00001" />
                )}
              </Field>
              <Field label="เบอร์โทรสาขา" hint={isMain ? "ว่าง = ใช้เบอร์ของคลินิก" : undefined} error={fe("phone")}>
                {(p) => <Input {...p} value={form.phone} onChange={(e) => setForm({ ...form, phone: e.target.value })} inputMode="tel" className="font-mono" />}
              </Field>
            </div>
            <Field label="ที่อยู่สาขา (หัวใบเสร็จ)" hint={isMain ? "ว่าง = ใช้ที่อยู่ของคลินิก" : "ใบเสร็จ/ใบกำกับภาษีที่ออกจากสาขานี้ใช้ที่อยู่นี้"} error={fe("address")}>
              {(p) => <Textarea {...p} value={form.address} onChange={(e) => setForm({ ...form, address: e.target.value })} rows={2} maxLength={300} />}
            </Field>
            {edit !== "new" && !isMain && (
              <ActiveToggle checked={form.active} onChange={(active) => setForm({ ...form, active })} hint="ปิดแล้วพนักงานเลือกสาขานี้ไม่ได้ ข้อมูลเดิม (บิล/ใบเสร็จ) ยังอยู่ครบ" />
            )}
          </>
        )}
      </EditDialog>
    </div>
  );
}
