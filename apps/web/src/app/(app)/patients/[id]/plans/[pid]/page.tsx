import { Suspense } from "react";
import { QuoteView } from "@/components/plan/QuoteView";

export default function QuotePage() {
  return (
    <Suspense fallback={null}>
      <QuoteView />
    </Suspense>
  );
}
