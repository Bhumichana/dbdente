import type { SVGProps } from "react";

/** ไอคอนฟันแบบเส้น (lucide ไม่มีไอคอนฟัน) — ใช้ currentColor และขนาดจาก className */
export function ToothIcon(props: SVGProps<SVGSVGElement>) {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round" aria-hidden {...props}>
      <path d="M7 3C4.8 3 3 4.8 3 7.2c0 2.1.8 3.6 1.5 5.2.6 1.4.8 3 1 4.6.2 1.9.7 4 2 4 1.4 0 1.6-2.3 2-4 .3-1.3.8-2.5 2.5-2.5s2.2 1.2 2.5 2.5c.4 1.7.6 4 2 4 1.3 0 1.8-2.1 2-4 .2-1.6.4-3.2 1-4.6.7-1.6 1.5-3.1 1.5-5.2C21 4.8 19.2 3 17 3c-1.9 0-2.9 1-5 1S8.9 3 7 3Z" />
    </svg>
  );
}
