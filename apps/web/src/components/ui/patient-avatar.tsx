import { cn } from "@/lib/cn";

const TITLE = /^(ทพญ\.|ทพ\.|นพ\.|พญ\.|นางสาว|นาง|นาย|น\.ส\.|ด\.ช\.|ด\.ญ\.|เด็กชาย|เด็กหญิง|Mr\.?|Mrs\.?|Ms\.?|Miss)\s*/i;

/** ตัวอักษรแรกของชื่อ (ข้ามคำนำหน้า) */
export function nameInitial(name: string) {
  const n = name.trim().replace(TITLE, "");
  return (n.match(/[ก-ฮA-Za-z]/)?.[0] ?? n.charAt(0) ?? "?").toUpperCase();
}

/** วงกลมอักษรย่อผู้ป่วย (ยังไม่มีรูปถ่ายในระบบ) */
export function PatientAvatar({ name, className }: { name: string; className?: string }) {
  return (
    <span
      aria-hidden
      className={cn(
        "flex size-11 shrink-0 items-center justify-center rounded-full bg-gradient-to-br from-navy-100 to-navy-200 text-lg font-bold text-navy-800",
        className,
      )}
    >
      {nameInitial(name)}
    </span>
  );
}
