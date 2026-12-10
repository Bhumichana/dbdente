"use client";

import { KeyRound, Pencil, ShieldOff, Unlock } from "lucide-react";
import { useEffect, useState } from "react";
import { CopyButton } from "@/components/auth/parts";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent } from "@/components/ui/dialog";
import { Alert } from "@/components/ui/feedback";
import { Field, Input, Select } from "@/components/ui/input";
import { TBody, TD, TH, THead, Table } from "@/components/ui/table";
import { toast } from "@/components/ui/toast";
import { api } from "@/lib/api";
import { cn } from "@/lib/cn";
import { navLinksFor } from "@/lib/nav";
import { useSession } from "@/lib/session";
import { ROLE_LABEL, type Branch, type Role, type SettingsUser } from "@/lib/types";
import { ActiveBadge, ActiveToggle, EditDialog, isActive, Toolbar, upsert } from "./parts";
import type { SetData } from "./SettingsPage";

/** สรุปสิทธิ์จากเมนูจริงของบทบาทนั้น (lib/nav.ts) — ไม่ต้องเขียนซ้ำ */
const roleHint = (r: Role) => `เห็นเมนู: ${navLinksFor(r).map((i) => i.label).join(" · ")}`;

type UserForm = { name: string; role: Role; active: boolean; username: string; email: string; mfaRequired: boolean; branchIds: string[] };
const EMPTY: UserForm = { name: "", role: "assistant", active: true, username: "", email: "", mfaRequired: false, branchIds: [] };
type UserAction = "reset-password" | "reset-mfa" | "unlock";

const ACTION_TEXT: Record<UserAction, { title: string; body: (name: string) => string; button: string; done: string }> = {
  "reset-password": {
    title: "ตั้งรหัสผ่านชั่วคราว",
    body: (n) => `${n} จะใช้รหัสเดิมไม่ได้ และทุกเครื่องที่เข้าระบบอยู่จะถูกออกจากระบบ ระบบจะแสดงรหัสชั่วคราวให้บอกพนักงาน`,
    button: "ออกรหัสชั่วคราว",
    done: "ออกรหัสชั่วคราวแล้ว",
  },
  "reset-mfa": {
    title: "ล้าง MFA",
    body: (n) => `ใช้เมื่อ ${n} ทำโทรศัพท์หายหรือเปลี่ยนเครื่อง — ทุกเครื่องจะถูกออกจากระบบ และถ้าบัญชีถูกบังคับ MFA จะต้องตั้งใหม่ตอนเข้าระบบ`,
    button: "ล้าง MFA",
    done: "ล้าง MFA แล้ว",
  },
  unlock: {
    title: "ปลดล็อกบัญชี",
    body: (n) => `${n} ใส่รหัสผิดหลายครั้งจึงถูกล็อกชั่วคราว ปลดล็อกเพื่อให้ลองใหม่ได้ทันที (ถ้าลืมรหัส ให้ออกรหัสชั่วคราวแทน)`,
    button: "ปลดล็อก",
    done: "ปลดล็อกแล้ว",
  },
};

/** ผู้ใช้และบทบาท: ชื่อเข้าระบบ · รหัสชั่วคราว · บังคับ/ล้าง MFA · ปลดล็อก */
export function UsersTab({ users, branches, setData }: { users: SettingsUser[]; branches: Branch[]; setData: SetData }) {
  const multi = branches.length > 1;
  const mainId = branches.find((b) => b.main)?.id ?? "";
  /** สาขาของผู้ใช้ (ว่าง = สาขาหลัก) */
  const branchesOf = (u: { role: Role; branchIds?: string[] }) =>
    u.role === "owner" ? "ทุกสาขา" : (u.branchIds?.length ? u.branchIds : [mainId]).map((id) => branches.find((b) => b.id === id)?.name ?? "?").join(", ");
  const me = useSession((s) => s.user);
  const [clinicCode, setClinicCode] = useState("");
  const [showInactive, setShowInactive] = useState(false);
  const [edit, setEdit] = useState<SettingsUser | "new" | null>(null);
  const [form, setForm] = useState<UserForm>(EMPTY);
  const [temp, setTemp] = useState<SettingsUser | null>(null);
  const [confirm, setConfirm] = useState<{ user: SettingsUser; action: UserAction } | null>(null);

  useEffect(() => {
    api<{ clinicCode: string }>("/api/account")
      .then((a) => setClinicCode(a.clinicCode))
      .catch(() => undefined);
  }, []);

  const open = (u: SettingsUser | "new") => {
    setForm(
      u === "new"
        ? { ...EMPTY, branchIds: mainId ? [mainId] : [] }
        : {
            name: u.name,
            role: u.role,
            active: isActive(u),
            username: u.username ?? "",
            email: u.email ?? "",
            mfaRequired: Boolean(u.mfaRequired),
            branchIds: u.branchIds?.length ? u.branchIds : mainId ? [mainId] : [],
          },
    );
    setEdit(u);
  };
  const shown = users.filter((u) => showInactive || isActive(u));
  const self = edit !== "new" && edit?.id === me?.id;
  const saved = (row: SettingsUser) => {
    const { tempPassword, ...rest } = row;
    setData((d) => d && { ...d, users: upsert(d.users, rest) });
    if (tempPassword) setTemp(row);
  };

  return (
    <div className="grid gap-4">
      <Toolbar
        showInactive={showInactive}
        onShowInactive={setShowInactive}
        inactiveCount={users.filter((u) => !isActive(u)).length}
        addLabel="เพิ่มผู้ใช้"
        onAdd={() => open("new")}
      />
      <Alert tone="info">
        พนักงานเข้าระบบด้วย <b>รหัสคลินิก {clinicCode}</b> + ชื่อผู้ใช้ + รหัสผ่าน · ผู้ใช้ใหม่และคนที่ลืมรหัสจะได้ <b>รหัสชั่วคราว</b>{" "}
        ที่ต้องเปลี่ยนตอนเข้าระบบ · เจ้าของคลินิกต้องใช้ MFA เสมอ
      </Alert>
      <Table>
        <THead>
          <tr>
            <TH>ชื่อ</TH>
            <TH>ชื่อผู้ใช้</TH>
            <TH>บทบาท</TH>
            {multi && <TH>สาขา</TH>}
            <TH>การเข้าระบบ</TH>
            <TH />
          </tr>
        </THead>
        <TBody>
          {shown.map((u) => {
            const other = u.id !== me?.id && isActive(u);
            return (
              <tr key={u.id} className={cn(!isActive(u) && "text-ink-400")}>
                <TD className="font-medium">
                  {u.name}
                  {u.id === me?.id && <span className="ml-2 text-xs font-normal text-ink-500">(คุณ)</span>}
                  <ActiveBadge active={isActive(u)} />
                </TD>
                <TD className="font-mono text-sm">{u.username ?? <span className="font-sans text-ink-400">ยังไม่ได้ตั้ง</span>}</TD>
                <TD>{ROLE_LABEL[u.role]}</TD>
                {multi && <TD className="text-sm">{branchesOf(u)}</TD>}
                <TD>
                  <span className="flex flex-wrap gap-1">
                    {u.locked && <Badge tone="danger">ล็อกอยู่</Badge>}
                    {!u.hasPassword ? (
                      <Badge tone="warning">ยังไม่มีรหัสผ่าน</Badge>
                    ) : (
                      u.mustChangePassword && <Badge tone="warning">รอเปลี่ยนรหัสชั่วคราว</Badge>
                    )}
                    {u.mfaEnabled ? <Badge tone="success">MFA</Badge> : u.mfaEnforced ? <Badge tone="warning">ต้องตั้ง MFA</Badge> : null}
                  </span>
                </TD>
                <TD className="text-right whitespace-nowrap">
                  {other && u.locked && (
                    <Button size="sm" variant="ghost" onClick={() => setConfirm({ user: u, action: "unlock" })}>
                      <Unlock />
                      ปลดล็อก
                    </Button>
                  )}
                  {other && u.username && (
                    <Button size="sm" variant="ghost" onClick={() => setConfirm({ user: u, action: "reset-password" })} aria-label={`ตั้งรหัสชั่วคราวให้ ${u.name}`}>
                      <KeyRound />
                      รหัสชั่วคราว
                    </Button>
                  )}
                  {other && u.mfaEnabled && (
                    <Button size="sm" variant="ghost" onClick={() => setConfirm({ user: u, action: "reset-mfa" })} aria-label={`ล้าง MFA ของ ${u.name}`}>
                      <ShieldOff />
                      ล้าง MFA
                    </Button>
                  )}
                  <Button size="sm" variant="ghost" onClick={() => open(u)} aria-label={`แก้ไข ${u.name}`}>
                    <Pencil />
                    แก้ไข
                  </Button>
                </TD>
              </tr>
            );
          })}
        </TBody>
      </Table>

      <EditDialog<SettingsUser>
        open={edit !== null}
        onOpenChange={(v) => !v && setEdit(null)}
        title={edit === "new" ? "เพิ่มผู้ใช้" : "แก้ไขผู้ใช้"}
        description={edit === "new" ? "บันทึกแล้วระบบจะแสดงรหัสชั่วคราวให้บอกพนักงาน" : undefined}
        path={edit === "new" || !edit ? "/api/settings/users" : `/api/settings/users/${edit.id}`}
        method={edit === "new" ? "POST" : "PUT"}
        body={() => form}
        savedMessage="บันทึกผู้ใช้แล้ว"
        onSaved={(row) => {
          saved(row);
          if (row.id === me?.id) useSession.setState((s) => (s.user ? { user: { ...s.user, name: row.name, username: row.username } } : s));
        }}
      >
        {(fe) => (
          <>
            <Field label="ชื่อที่แสดง" hint="เช่น ทพ.สมชาย ใจดี" error={fe("name")}>
              {(p) => <Input {...p} value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} autoFocus />}
            </Field>
            <Field label="ชื่อผู้ใช้ (ใช้เข้าระบบ)" hint="ภาษาอังกฤษตัวเล็ก ตัวเลข . _ - เช่น somchai หรือ front1" error={fe("username")}>
              {(p) => <Input {...p} value={form.username} autoCapitalize="none" onChange={(e) => setForm({ ...form, username: e.target.value.toLowerCase() })} />}
            </Field>
            <Field label="บทบาท" hint={self ? "เปลี่ยนบทบาทของตัวเองไม่ได้" : roleHint(form.role)} error={fe("role")}>
              {(p) => (
                <Select {...p} value={form.role} disabled={self} onChange={(e) => setForm({ ...form, role: e.target.value as Role })}>
                  {(Object.keys(ROLE_LABEL) as Role[]).map((r) => (
                    <option key={r} value={r}>
                      {ROLE_LABEL[r]}
                    </option>
                  ))}
                </Select>
              )}
            </Field>
            <Field
              label={form.role === "owner" ? "อีเมล" : "อีเมล (ไม่บังคับ)"}
              hint={form.role === "owner" ? "จำเป็นสำหรับเจ้าของ — ใช้รับลิงก์ตั้งรหัสใหม่เมื่อลืม" : undefined}
              error={fe("email")}
            >
              {(p) => <Input {...p} type="email" value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} />}
            </Field>
            {multi && form.role !== "owner" && (
              <fieldset className="grid gap-2">
                <legend className="mb-1.5 text-sm font-medium text-ink-800">สาขาที่ทำงาน</legend>
                <div className="flex flex-wrap gap-2">
                  {branches
                    .filter((b) => b.active !== false || form.branchIds.includes(b.id))
                    .map((b) => {
                      const on = form.branchIds.includes(b.id);
                      return (
                        <label
                          key={b.id}
                          className={cn(
                            "flex cursor-pointer items-center gap-2 rounded-lg border px-3 py-2 text-sm",
                            on ? "border-navy-400 bg-navy-50 font-medium text-navy-900" : "border-ink-200 text-ink-700",
                          )}
                        >
                          <input
                            type="checkbox"
                            className="size-4 accent-navy-700"
                            checked={on}
                            onChange={(e) =>
                              setForm({ ...form, branchIds: e.target.checked ? [...form.branchIds, b.id] : form.branchIds.length > 1 ? form.branchIds.filter((x) => x !== b.id) : form.branchIds }) // ต้องมีอย่างน้อย 1 สาขา
                            }
                          />
                          {b.name}
                        </label>
                      );
                    })}
                </div>
                <p className="text-xs text-ink-500">
                  {fe("branchIds") ?? "เห็นคิว บิล และสต็อกเฉพาะสาขาที่เลือก · ทันตแพทย์ที่ลงตรวจหลายสาขาเลือกได้หลายสาขา · เจ้าของเห็นทุกสาขาเสมอ"}
                </p>
              </fieldset>
            )}
            {form.role !== "owner" && (
              <label className="flex items-start gap-3 rounded-lg border border-ink-200 px-3 py-2.5">
                <input
                  type="checkbox"
                  className="mt-1 size-4 accent-navy-700"
                  checked={form.mfaRequired}
                  onChange={(e) => setForm({ ...form, mfaRequired: e.target.checked })}
                />
                <span className="text-sm">
                  <span className="block font-medium text-ink-800">บังคับใช้ MFA</span>
                  <span className="text-ink-500">ต้องใช้รหัสจากแอปในโทรศัพท์ทุกครั้งที่เข้าระบบ (แนะนำสำหรับทันตแพทย์และการเงิน)</span>
                </span>
              </label>
            )}
            {edit !== "new" && !self && (
              <ActiveToggle
                checked={form.active}
                onChange={(active) => setForm({ ...form, active })}
                hint="ปิดแล้วเข้าระบบไม่ได้ (เช่น ลาออก) — ชื่อในบันทึก/ใบเสร็จเก่ายังอยู่ครบ"
              />
            )}
          </>
        )}
      </EditDialog>

      <UserActionDialog confirm={confirm} onClose={() => setConfirm(null)} onDone={saved} />

      <Dialog open={temp !== null} onOpenChange={(v) => !v && setTemp(null)}>
        {temp?.tempPassword && (
          <DialogContent title="รหัสผ่านชั่วคราว" description={`บอก ${temp.name} ให้เข้าระบบด้วยข้อมูลนี้ แล้วตั้งรหัสผ่านของตัวเอง`}>
            <div className="grid gap-4 p-5">
              <dl className="grid grid-cols-[7rem_1fr] gap-y-2 rounded-lg bg-navy-50 p-4 text-sm">
                <dt className="text-ink-500">รหัสคลินิก</dt>
                <dd className="font-mono text-base">{clinicCode}</dd>
                <dt className="text-ink-500">ชื่อผู้ใช้</dt>
                <dd className="font-mono text-base">{temp.username}</dd>
                <dt className="text-ink-500">รหัสชั่วคราว</dt>
                <dd className="font-mono text-lg font-semibold tracking-wider select-all">{temp.tempPassword}</dd>
              </dl>
              <p className="text-xs text-ink-500">ระบบจะไม่แสดงรหัสนี้อีก ถ้าทำหายให้กด “รหัสชั่วคราว” เพื่อออกรหัสใหม่</p>
              <div className="flex justify-end gap-2">
                <CopyButton text={`DBDenté\nรหัสคลินิก: ${clinicCode}\nชื่อผู้ใช้: ${temp.username}\nรหัสชั่วคราว: ${temp.tempPassword}`} />
                <Button onClick={() => setTemp(null)}>เสร็จแล้ว</Button>
              </div>
            </div>
          </DialogContent>
        )}
      </Dialog>
    </div>
  );
}

function UserActionDialog({
  confirm,
  onClose,
  onDone,
}: {
  confirm: { user: SettingsUser; action: UserAction } | null;
  onClose: () => void;
  onDone: (row: SettingsUser) => void;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const t = confirm && ACTION_TEXT[confirm.action];
  const close = () => {
    setError(null);
    onClose();
  };
  return (
    <Dialog open={confirm !== null} onOpenChange={(v) => !v && close()}>
      {confirm && t && (
        <DialogContent title={`${t.title}: ${confirm.user.name}`}>
          <div className="grid gap-4 p-5">
            <p className="text-sm text-ink-600">{t.body(confirm.user.name)}</p>
            {error && <Alert>{error}</Alert>}
            <div className="flex justify-end gap-2">
              <Button variant="ghost" onClick={close}>
                ยกเลิก
              </Button>
              <Button
                disabled={busy}
                onClick={async () => {
                  setBusy(true);
                  setError(null);
                  try {
                    const row = await api<SettingsUser>(`/api/settings/users/${confirm.user.id}/${confirm.action}`, { method: "POST" });
                    close();
                    onDone(row);
                    toast(t.done);
                  } catch (e) {
                    setError(e instanceof Error ? e.message : "ไม่สำเร็จ");
                  } finally {
                    setBusy(false);
                  }
                }}
              >
                {busy ? "กำลังทำ…" : t.button}
              </Button>
            </div>
          </div>
        </DialogContent>
      )}
    </Dialog>
  );
}
