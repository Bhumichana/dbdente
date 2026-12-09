import Image from "next/image";
import type { ReactNode } from "react";
import { ToothIcon } from "@/components/ui/tooth-icon";
import { cn } from "@/lib/cn";

/**
 * แถบหัวหน้าเต็มความกว้าง (ตามแบบหน้าคิว): ไอคอนฟัน + ชื่อหน้า + ข้อมูลย่อย และภาพคลินิกจาง ๆ ด้านขวา
 * วางนอก padding ของหน้า (ชิดขอบพื้นที่เนื้อหา) · actions = ปุ่มหลักของหน้า (ขวา) · compact = เตี้ยลง สำหรับหน้าที่ต้องการพื้นที่ทำงาน (ปฏิทิน)
 */
export function PageHero({ title, children, compact, actions }: { title: ReactNode; children?: ReactNode; compact?: boolean; actions?: ReactNode }) {
  return (
    <section className="relative overflow-hidden border-b border-white bg-gradient-to-r from-white/80 via-navy-50/80 to-navy-100/80 print:hidden">
      <Image
        src="/page-hero.webp"
        alt=""
        width={727}
        height={128}
        preload
        className="pointer-events-none absolute inset-y-0 right-0 hidden h-full w-auto object-cover [mask-image:linear-gradient(90deg,transparent,#000_40%)] md:block"
      />
      {/* คลื่นโค้งด้านล่าง */}
      <svg aria-hidden viewBox="0 0 1440 40" preserveAspectRatio="none" className="pointer-events-none absolute inset-x-0 bottom-0 h-6 w-full text-white/70">
        <path d="M0 40 C 360 0, 720 40, 1080 14 S 1440 20, 1440 20 V40 Z" fill="currentColor" />
      </svg>
      <div className={cn("relative flex flex-wrap items-center gap-x-4 gap-y-3 px-4 sm:px-6", compact ? "py-3" : "py-5")}>
        <ToothIcon className={cn(compact ? "size-11" : "size-14", "shrink-0 text-navy-600 drop-shadow-[0_4px_10px_rgba(43,140,240,0.35)]")} strokeWidth={1.6} />
        <div className="min-w-0 flex-1">
          <h1 className={cn("font-bold text-navy-950", compact ? "text-2xl" : "text-2xl sm:text-3xl")}>{title}</h1>
          {children && <div className="mt-0.5 flex flex-wrap items-center gap-x-3 gap-y-1.5">{children}</div>}
        </div>
        {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
      </div>
    </section>
  );
}
