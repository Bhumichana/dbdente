import { Suspense } from "react";
import { ManualPage } from "@/components/help/ManualPage";

export default function Page() {
  return (
    <Suspense fallback={null}>
      <ManualPage />
    </Suspense>
  );
}
