import Image from "next/image";
import type { ReactNode } from "react";
import { ToothIcon } from "@/components/ui/tooth-icon";

/**
 * แถบหัวหน้าเต็มความกว้าง (ตามแบบหน้าคิว): ไอคอนฟัน + ชื่อหน้า + ข้อมูลย่อย และภาพคลินิกจาง ๆ ด้านขวา
 * วางนอก padding ของหน้า (ชิดขอบพื้นที่เนื้อหา)
 */
export function PageHero({ title, children }: { title: ReactNode; children?: ReactNode }) {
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
      <div className="relative flex items-center gap-4 px-4 py-5 sm:px-6">
        <ToothIcon className="size-14 shrink-0 text-navy-600 drop-shadow-[0_4px_10px_rgba(43,140,240,0.35)]" strokeWidth={1.6} />
        <div className="min-w-0">
          <h1 className="text-2xl font-bold text-navy-950 sm:text-3xl">{title}</h1>
          {children && <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1.5">{children}</div>}
        </div>
      </div>
    </section>
  );
}
