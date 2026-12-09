"use client";

import { HomeDashboard } from "@/components/home/HomeDashboard";
import { useRole } from "@/lib/session";

export default function HomePage() {
  // รอรู้บทบาทก่อน (การ์ดแจ้งเตือนขึ้นกับสิทธิ์ของบทบาท)
  return useRole() ? <HomeDashboard /> : null;
}
