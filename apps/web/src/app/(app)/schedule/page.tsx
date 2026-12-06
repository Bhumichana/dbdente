"use client";

import { ShiftRoster } from "@/components/appointments/ShiftRoster";
import { useRole } from "@/lib/session";

export default function SchedulePage() {
  return useRole() ? <ShiftRoster /> : null;
}
