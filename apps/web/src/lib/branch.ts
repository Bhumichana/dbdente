"use client";

import { useEffect, useState } from "react";
import { api } from "./api";
import { useSession } from "./session";

export interface BranchLite {
  id: string;
  name: string;
  code: string;
  main?: boolean;
}

/**
 * สาขาที่ผู้ใช้ทำงานได้ + ซิงก์สาขาที่เลือกไว้กับ server
 * (ยังไม่เคยเลือก / สาขาที่เลือกไว้ถูกถอนสิทธิ์ → ใช้สาขาที่ server เลือกให้)
 */
export function useBranches() {
  const token = useSession((s) => s.token);
  const branchId = useSession((s) => s.branchId);
  const [branches, setBranches] = useState<BranchLite[]>([]);
  useEffect(() => {
    if (!token) return;
    let live = true;
    api<{ branches: BranchLite[]; current: string }>("/api/branches").then(
      (r) => {
        if (!live) return;
        setBranches(r.branches);
        if (useSession.getState().branchId !== r.current) useSession.getState().setBranch(r.current);
      },
      () => {},
    );
    return () => {
      live = false;
    };
  }, [token]);
  const current = branches.find((b) => b.id === branchId);
  return { branches, current, multi: branches.length > 1 };
}

/** เปลี่ยนสาขา → โหลดหน้าใหม่ทั้งหน้า ให้ทุกส่วน (คิว/บิล/สต็อก/realtime) ดึงข้อมูลของสาขาใหม่ */
export function switchBranch(id: string) {
  if (useSession.getState().branchId === id) return;
  useSession.getState().setBranch(id);
  window.location.reload();
}
