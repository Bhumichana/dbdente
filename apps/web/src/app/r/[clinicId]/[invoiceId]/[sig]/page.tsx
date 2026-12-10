import type { Metadata } from "next";
import { Suspense } from "react";
import { ClientOnly } from "@/components/ClientOnly";
import { PublicReceipt } from "@/components/billing/PublicReceipt";

export const metadata: Metadata = { title: "ใบเสร็จรับเงิน", robots: { index: false, follow: false } };

/** ใบเสร็จจากลิงก์ LINE (นอก App shell — ไม่ต้องเข้าระบบ) */
export default function PublicReceiptPage() {
  return (
    <Suspense fallback={null}>
      <ClientOnly>
        <PublicReceipt />
      </ClientOnly>
    </Suspense>
  );
}
