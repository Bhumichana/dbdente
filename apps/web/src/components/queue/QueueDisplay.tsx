"use client";

import { Clock, Info, Users, Volume2, VolumeX } from "lucide-react";
import Image from "next/image";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";
import { api } from "@/lib/api";
import { cn } from "@/lib/cn";
import { ToothIcon } from "@/components/ui/tooth-icon";
import { useRealtime, type QueueCall } from "@/lib/realtime";
import { useBranches } from "@/lib/branch";
import { useSession } from "@/lib/session";

interface DisplayItem {
  queueNo: string;
  status: "arrived" | "in_room";
  chairName?: string;
  maskedName: string;
  calledAt?: string;
}

/** ตีระฆัง 2 โน้ต + อ่านออกเสียง (ถ้าเครื่องมีเสียงภาษาไทย) */
function announce(ctx: AudioContext | null, c: QueueCall) {
  if (ctx) {
    [880, 660].forEach((f, i) => {
      const o = ctx.createOscillator();
      const g = ctx.createGain();
      o.frequency.value = f;
      o.connect(g).connect(ctx.destination);
      const t = ctx.currentTime + i * 0.45;
      g.gain.setValueAtTime(0.0001, t);
      g.gain.exponentialRampToValueAtTime(0.4, t + 0.02);
      g.gain.exponentialRampToValueAtTime(0.0001, t + 0.8);
      o.start(t);
      o.stop(t + 0.85);
    });
  }
  if ("speechSynthesis" in window) {
    const say = `ขอเชิญหมายเลข ${c.queueNo.split("").join(" ")} ที่ ${c.chairName.replace("Unit", "ยูนิต")}`;
    const u = new SpeechSynthesisUtterance(say);
    u.lang = "th-TH";
    u.rate = 0.9;
    setTimeout(() => speechSynthesis.speak(u), 1000);
  }
}

/** จอเรียกคิว (ทีวีหน้าห้องตรวจ) — แสดงเลขคิว ห้อง และชื่อแบบปิดบังเท่านั้น */
export function QueueDisplay() {
  const router = useRouter();
  const token = useSession((s) => s.token);
  const branch = useBranches();
  const baseName = useSession((s) => s.user?.clinicName);
  // หลายสาขา → ต่อท้ายชื่อสาขาที่จอนี้แสดง
  const clinicName = baseName && branch.multi && branch.current ? `${baseName} · ${branch.current.name}` : baseName;
  const [items, setItems] = useState<DisplayItem[]>([]);
  const [flash, setFlash] = useState<string | null>(null);
  const [clock, setClock] = useState(() => new Date());
  const [sound, setSound] = useState(false);
  const audio = useRef<AudioContext | null>(null);
  // ออกแบบที่ 1920×1080 แล้วย่อ/ขยายทั้งจอให้พอดีทีวีทุกขนาด (สัดส่วนเหมือนแบบเสมอ)
  const [scale, setScale] = useState(1);
  useEffect(() => {
    const fit = () => setScale(Math.min(window.innerWidth / 1920, window.innerHeight / 1080));
    fit();
    window.addEventListener("resize", fit);
    return () => window.removeEventListener("resize", fit);
  }, []);

  useEffect(() => {
    if (!token) router.replace("/");
  }, [token, router]);

  const load = useCallback(() => api<DisplayItem[]>("/api/queue/display").then(setItems), []);
  useEffect(() => {
    load();
    const t = setInterval(() => setClock(new Date()), 1000);
    return () => clearInterval(t);
  }, [load]);

  const live = useRealtime(load, (c) => {
    setFlash(c.queueNo);
    setTimeout(() => setFlash((f) => (f === c.queueNo ? null : f)), 8000);
    if (sound) announce(audio.current, c);
    load();
  });

  const inRoom = items.filter((i) => i.status === "in_room").sort((a, b) => (b.calledAt ?? "").localeCompare(a.calledAt ?? ""));
  const waiting = items.filter((i) => i.status === "arrived");
  const current = inRoom.find((i) => i.queueNo === flash) ?? inRoom[0];

  const others = inRoom.filter((i) => i !== current).slice(0, 4);
  const calling = Boolean(flash && current?.queueNo === flash);
  const thanks = clinicName ?? "DBDenté";

  return (
    <div className="flex h-dvh items-center justify-center overflow-hidden bg-[#d4e5fb] select-none">
      <div style={{ width: 1920, height: 1080, zoom: scale }} className="relative flex shrink-0 flex-col overflow-hidden bg-navy-100 text-navy-950">
        {/* พื้นหลังฟ้าอ่อนมีแสง */}
        <div aria-hidden className="pointer-events-none absolute inset-0 bg-[radial-gradient(70%_60%_at_0%_0%,#ffffff_0%,transparent_60%),radial-gradient(60%_70%_at_100%_100%,#9fc6f7_0%,transparent_65%),linear-gradient(180deg,#eaf2fd_0%,#d4e5fb_100%)]" />

        <header className="relative flex items-center gap-5 border-b border-white/80 bg-white/55 px-10 py-4 backdrop-blur">
          <span className="flex size-14 items-center justify-center rounded-2xl bg-gradient-to-br from-navy-500 to-navy-800 text-3xl font-bold text-white shadow-lg shadow-navy-600/30">D</span>
          <span className="text-4xl font-bold tracking-tight">
            DB<span className="text-navy-700">Denté</span>
          </span>
          <span className="h-9 w-px bg-navy-200" />
          <span className="truncate text-3xl font-medium text-navy-800">{clinicName ?? "ระบบจอคิวบริการคลินิกทันตกรรม"}</span>
          <span className="flex-1" />
          <span className={cn("size-3 rounded-full", live ? "bg-success" : "bg-ink-400")} title={live ? "เชื่อมต่อแล้ว" : "กำลังเชื่อมต่อ"} />
          <div className="text-right">
            <p className="flex items-center justify-end gap-2 text-5xl leading-none font-bold tabular-nums">
              <Clock className="size-10 text-navy-700" strokeWidth={2.2} />
              {clock.toLocaleTimeString("th-TH", { hour: "2-digit", minute: "2-digit" })}
            </p>
            <p className="mt-1 text-lg text-navy-800">{clock.toLocaleDateString("th-TH", { weekday: "long", day: "numeric", month: "long", year: "numeric" })}</p>
          </div>
        </header>

        <main className="relative grid min-h-0 flex-1 grid-cols-[1.6fr_1fr] gap-8 p-8">
          {/* คิวที่กำลังเรียก */}
          <section className="relative flex min-h-0 overflow-hidden rounded-[32px] bg-white/70 shadow-[0_20px_60px_-25px_rgba(11,47,138,0.35)] ring-1 ring-white">
            <Image
              src="/queue-hero.webp"
              alt=""
              fill
              preload
              sizes="860px"
              className="!w-[45%] object-cover object-left [mask-image:linear-gradient(90deg,#000_55%,transparent)]"
            />
            <div className="relative ml-[30%] flex flex-1 flex-col items-center justify-center gap-6 p-8 text-center">
              <ToothIcon className="size-20 text-navy-600 drop-shadow-[0_0_12px_rgba(43,140,240,0.5)]" />
              <h1 className="text-6xl font-bold text-navy-950">ขณะนี้เรียกคิว</h1>
              <div
                className={cn(
                  "w-full max-w-xl overflow-hidden rounded-[28px] bg-white shadow-xl shadow-navy-600/25 ring-1 ring-navy-100 transition-shadow",
                  calling && "anim-pop shadow-2xl ring-4 shadow-navy-500/50 ring-navy-400",
                )}
              >
                <p className="flex items-center justify-center gap-3 bg-gradient-to-r from-navy-500 to-navy-700 py-4 text-5xl font-bold text-white">
                  <ToothIcon className="size-12" strokeWidth={2} />
                  {current?.chairName ?? "—"}
                </p>
                {current ? (
                  <p className="py-6 text-[12rem] leading-none font-bold tracking-tight text-navy-900 tabular-nums">{current.queueNo}</p>
                ) : (
                  <p className="py-10 text-7xl leading-none font-bold text-navy-200">–</p>
                )}
              </div>
              {current ? (
                <p className="text-3xl text-navy-800">{current.maskedName}</p>
              ) : (
                <p className="text-3xl text-navy-700">ยังไม่มีการเรียกคิว</p>
              )}
              {others.length > 0 && (
                <div className="flex flex-wrap items-center justify-center gap-3 text-xl">
                  <span className="text-navy-700">กำลังให้บริการ</span>
                  {others.map((i) => (
                    <span key={i.queueNo} className="rounded-full bg-white px-4 py-1 font-semibold text-navy-900 ring-1 ring-navy-100">
                      {i.queueNo} · {i.chairName}
                    </span>
                  ))}
                </div>
              )}
            </div>
          </section>

          {/* คิวที่รอ */}
          <section className="flex min-h-0 flex-col rounded-[32px] bg-white/70 p-7 shadow-[0_20px_60px_-25px_rgba(11,47,138,0.35)] ring-1 ring-white">
            <div className="mb-5 flex items-center gap-3">
              <Users className="size-10 text-navy-600" strokeWidth={2.2} />
              <h2 className="flex-1 text-3xl font-bold">คิวที่รอเข้ารับบริการ</h2>
              <span className="rounded-full bg-navy-50 px-5 py-1.5 text-2xl font-semibold text-navy-700 ring-1 ring-navy-200">รออีก {waiting.length} คิว</span>
            </div>
            <div className="mb-3 grid grid-cols-2 rounded-xl bg-navy-50/80 py-2 text-center text-xl font-semibold text-navy-800">
              <span>ลำดับคิว</span>
              <span>ห้องบริการ</span>
            </div>
            {waiting.length === 0 ? (
              <p className="mt-10 text-center text-2xl text-navy-700">ไม่มีคิวรอ</p>
            ) : (
              <ol className="grid min-h-0 gap-3 overflow-hidden">
                {waiting.slice(0, 6).map((i, n) => (
                  <li key={i.queueNo} className={cn("grid grid-cols-2 items-center rounded-2xl py-3 text-center ring-1 ring-navy-100/80", n === 0 ? "bg-navy-50" : "bg-white/80")}>
                    <span className="text-5xl font-bold text-navy-950 tabular-nums">{i.queueNo}</span>
                    <span>
                      {i.chairName ? (
                        <span className="inline-flex items-center gap-2 rounded-full bg-navy-100/80 px-5 py-1.5 text-2xl font-semibold text-navy-900">
                          <ToothIcon className="size-7 text-navy-600" />
                          {i.chairName}
                        </span>
                      ) : (
                        <span className="text-xl text-navy-700">รอเรียก</span>
                      )}
                    </span>
                  </li>
                ))}
              </ol>
            )}
          </section>
        </main>

        <footer className="relative mx-8 mb-6 flex items-center justify-center gap-6 rounded-2xl bg-gradient-to-r from-navy-500 via-navy-600 to-navy-500 px-6 py-4 text-2xl text-white shadow-lg shadow-navy-600/25">
          <Info className="size-8 shrink-0" />
          <span>กรุณาตรวจสอบหมายเลขคิวของท่าน และรอเรียกตามลำดับ</span>
          <span className="h-7 w-px bg-white/50" />
          <span>ขอบคุณที่ไว้วางใจ {thanks}</span>
          <button
            onClick={() => {
              if (!sound) {
                audio.current ??= new AudioContext();
                void audio.current.resume();
              }
              setSound(!sound);
            }}
            className="absolute right-4 flex items-center gap-2 rounded-full bg-white/15 px-4 py-2 text-sm hover:bg-white/25"
          >
            {sound ? <Volume2 className="size-4" /> : <VolumeX className="size-4" />}
            {sound ? "เสียงเรียกคิว: เปิด" : "แตะเพื่อเปิดเสียง"}
          </button>
        </footer>
      </div>
    </div>
  );
}
