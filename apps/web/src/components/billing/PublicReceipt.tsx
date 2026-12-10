"use client";

import { Download } from "lucide-react";
import { useParams } from "next/navigation";
import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { Alert, Skeleton } from "@/components/ui/feedback";
import { api, ApiError } from "@/lib/api";
import type { Invoice } from "@/lib/types";
import { ReceiptDocument } from "./Receipt";

/** ใบเสร็จที่ผู้ป่วยเปิดจากลิงก์ใน LINE (ไม่ต้องเข้าระบบ · ลิงก์มีลายเซ็นกันเดา) */
export function PublicReceipt() {
  const { clinicId, invoiceId, sig } = useParams<{ clinicId: string; invoiceId: string; sig: string }>();
  const [inv, setInv] = useState<Invoice | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    api<Invoice>(`/api/public/receipts/${encodeURIComponent(clinicId)}/${encodeURIComponent(invoiceId)}/${encodeURIComponent(sig)}`).then(setInv, (e: ApiError) =>
      setError(e.message),
    );
  }, [clinicId, invoiceId, sig]);

  return (
    <main className="min-h-dvh bg-ink-50 print:bg-white">
      <div className="mx-auto grid max-w-2xl gap-4 p-3 sm:p-6 print:max-w-none print:p-0">
        {error ? (
          <Alert className="mt-10">{error}</Alert>
        ) : !inv ? (
          <Skeleton className="h-[600px]" />
        ) : (
          <>
            <div className="flex items-center justify-between gap-3 print:hidden">
              <p className="text-sm text-ink-600">ใบเสร็จจาก {inv.clinic?.name}</p>
              <Button size="sm" variant="secondary" onClick={() => window.print()}>
                <Download className="size-4" />
                บันทึก PDF / พิมพ์
              </Button>
            </div>
            <ReceiptDocument inv={inv} />
          </>
        )}
      </div>
    </main>
  );
}
