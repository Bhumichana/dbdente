"use client";

import { ArrowRight, BookOpen, ChevronLeft, ChevronRight, Lightbulb, Search } from "lucide-react";
import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { Fragment, useMemo, useState, type ReactNode } from "react";
import { buttonClass } from "@/components/ui/button";
import { SURFACE } from "@/components/ui/card";
import { EmptyState } from "@/components/ui/feedback";
import { PageHero } from "@/components/ui/page-hero";
import { cn } from "@/lib/cn";
import { MANUAL, type ManualModule } from "@/lib/manual";
import { useHydrated, useSession } from "@/lib/session";
import { ROLE_LABEL } from "@/lib/types";

/** ข้อความที่มี **ตัวหนา** (ชื่อปุ่ม/เมนู) */
function Rich({ text }: { text: string }) {
  const parts = text.split(/\*\*(.+?)\*\*/g);
  return (
    <>
      {parts.map((p, i) =>
        i % 2 ? (
          <b key={i} className="font-semibold text-navy-900">
            {p}
          </b>
        ) : (
          <Fragment key={i}>{p}</Fragment>
        ),
      )}
    </>
  );
}

const plain = (s: string) => s.replace(/\*\*/g, "").toLowerCase();
const haystack = (m: ManualModule) =>
  plain([m.title, m.summary, ...m.sections.flatMap((s) => [s.title, ...s.steps, ...(s.tips ?? [])])].join(" "));

/** คู่มือการใช้งาน: สารบัญตามหมวด (ซ้าย) + เนื้อหาทีละหัวข้อ (ขวา) · ?m=<id> เปิดหัวข้อตรง ๆ */
export function ManualPage() {
  // รู้บทบาทหลัง hydrate เท่านั้น (render แรกต้องตรงกับฝั่ง server)
  const hydrated = useHydrated();
  const userRole = useSession((s) => s.user?.role);
  const role = hydrated ? userRole : undefined;
  const router = useRouter();
  const pathname = usePathname();
  const search = useSearchParams();
  const [q, setQ] = useState("");
  const [showAll, setShowAll] = useState(false);

  // บทบาทอื่น (ไม่ใช่เจ้าของ) เห็นเฉพาะหัวข้อที่ใช้ได้ เว้นแต่เลือกแสดงทั้งหมด
  const mine = useMemo(() => MANUAL.filter((m) => showAll || !role || m.roles.includes(role)), [role, showAll]);
  const needle = q.trim().toLowerCase();
  const list = needle ? mine.filter((m) => haystack(m).includes(needle)) : mine;
  const current = MANUAL.find((m) => m.id === search.get("m")) ?? list[0] ?? mine[0];
  const idx = list.findIndex((m) => m.id === current?.id);
  const go = (id: string) => {
    router.replace(`${pathname}?m=${id}`, { scroll: false });
    document.getElementById("manual-top")?.scrollIntoView({ block: "start" });
  };

  const groups = list.reduce<{ name: string; items: ManualModule[] }[]>((acc, m) => {
    const g = acc.find((x) => x.name === m.group);
    if (g) g.items.push(m);
    else acc.push({ name: m.group, items: [m] });
    return acc;
  }, []);

  return (
    <div>
      <PageHero title="คู่มือการใช้งาน">
        <span className="text-ink-700">อธิบายทีละขั้นตอน ตามเมนูที่ใช้จริงในระบบ</span>
        <span className="rounded-full bg-navy-50 px-3 py-0.5 text-sm font-medium text-navy-700 ring-1 ring-navy-100">{MANUAL.length} หัวข้อ</span>
      </PageHero>

      <div id="manual-top" className="mx-auto grid w-full max-w-6xl scroll-mt-4 gap-5 p-4 sm:p-6 lg:grid-cols-[270px_minmax(0,1fr)]">
        {/* สารบัญ */}
        <aside className="grid content-start gap-3 lg:sticky lg:top-4 lg:max-h-[calc(100dvh-7rem)] lg:overflow-y-auto">
          <div className="relative">
            <Search className="pointer-events-none absolute top-1/2 left-3.5 size-5 -translate-y-1/2 text-navy-700" />
            <input
              value={q}
              onChange={(e) => setQ(e.target.value)}
              placeholder="ค้นหาในคู่มือ เช่น ใบเสร็จ, นัด"
              aria-label="ค้นหาในคู่มือ"
              className="h-11 w-full rounded-xl border border-navy-100 bg-white pr-3 pl-11 text-navy-950 shadow-sm placeholder:text-ink-400 focus:border-navy-400 focus:ring-2 focus:ring-navy-100 focus:outline-none"
            />
          </div>
          {/* จอเล็ก: เลือกหัวข้อจากรายการ */}
          <select
            aria-label="เลือกหัวข้อคู่มือ"
            value={current?.id}
            onChange={(e) => go(e.target.value)}
            className="h-11 rounded-xl border border-navy-100 bg-white px-3 text-navy-950 shadow-sm lg:hidden"
          >
            {groups.map((g) => (
              <optgroup key={g.name} label={g.name}>
                {g.items.map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.title}
                  </option>
                ))}
              </optgroup>
            ))}
          </select>
          <nav aria-label="สารบัญคู่มือ" className={cn(SURFACE, "hidden gap-3 p-3 lg:grid")}>
            {groups.length === 0 && <p className="px-2 py-3 text-sm text-ink-500">ไม่พบหัวข้อที่ตรงกับ “{q}”</p>}
            {groups.map((g) => (
              <div key={g.name} className="grid gap-0.5">
                <p className="px-2 pb-1 text-xs font-semibold tracking-wide text-ink-500">{g.name}</p>
                {g.items.map((m) => (
                  <button
                    key={m.id}
                    onClick={() => go(m.id)}
                    aria-current={m.id === current?.id ? "page" : undefined}
                    className={cn(
                      "flex items-center gap-2.5 rounded-lg px-2 py-1.5 text-left text-sm transition-colors",
                      m.id === current?.id ? "bg-gradient-to-r from-navy-500 to-navy-700 font-medium text-white shadow-sm" : "text-ink-700 hover:bg-navy-50",
                    )}
                  >
                    <m.icon className={cn("size-4 shrink-0", m.id === current?.id ? "text-white" : "text-navy-600")} />
                    <span className="min-w-0 flex-1 truncate">{m.title}</span>
                  </button>
                ))}
              </div>
            ))}
          </nav>
          {role && role !== "owner" && (
            <label className="flex items-center gap-2 px-1 text-sm text-ink-600">
              <input type="checkbox" className="size-4 accent-navy-700" checked={showAll} onChange={(e) => setShowAll(e.target.checked)} />
              แสดงหัวข้อของบทบาทอื่นด้วย
            </label>
          )}
        </aside>

        {/* เนื้อหา */}
        {current ? <ModuleView m={current} prev={list[idx - 1]} next={list[idx + 1]} onGo={go} highlight={needle} /> : <EmptyState icon={<BookOpen />} title="ไม่พบหัวข้อ" />}
      </div>
    </div>
  );
}

function ModuleView({ m, prev, next, onGo, highlight }: { m: ManualModule; prev?: ManualModule; next?: ManualModule; onGo: (id: string) => void; highlight: string }) {
  return (
    <article className="grid min-w-0 content-start gap-4">
      <header className={cn(SURFACE, "flex flex-wrap items-center gap-4 p-5")}>
        <span className="flex size-12 shrink-0 items-center justify-center rounded-2xl bg-gradient-to-br from-navy-500 to-navy-700 text-white shadow-md shadow-navy-500/25">
          <m.icon className="size-6" />
        </span>
        <div className="min-w-0 flex-1">
          <p className="text-xs font-medium text-navy-600">{m.group}</p>
          <h2 className="text-xl font-bold text-navy-950">{m.title}</h2>
          <p className="text-sm text-ink-600">{m.summary}</p>
          <p className="mt-2 flex flex-wrap gap-1.5">
            {m.roles.map((r) => (
              <span key={r} className="rounded-full bg-navy-50 px-2.5 py-0.5 text-xs font-medium text-navy-700 ring-1 ring-navy-100">
                {ROLE_LABEL[r]}
              </span>
            ))}
          </p>
        </div>
        {m.href && (
          <Link href={m.href} className={buttonClass("secondary", "md", "shrink-0")}>
            เปิดหน้านี้
            <ArrowRight className="size-4" />
          </Link>
        )}
      </header>

      {/* สารบัญย่อยของหัวข้อ */}
      {m.sections.length > 1 && (
        <nav aria-label={`หัวข้อย่อยของ ${m.title}`} className="flex flex-wrap gap-1.5">
          {m.sections.map((s, i) => (
            <a key={s.title} href={`#sec-${i}`} className="rounded-full bg-white px-3 py-1 text-sm text-navy-800 ring-1 ring-navy-100 hover:bg-navy-50">
              {i + 1}. {s.title}
            </a>
          ))}
        </nav>
      )}

      {m.sections.map((s, i) => {
        const hit = !!highlight && plain([s.title, ...s.steps, ...(s.tips ?? [])].join(" ")).includes(highlight);
        return (
          <section key={s.title} id={`sec-${i}`} className={cn(SURFACE, "scroll-mt-4 overflow-hidden", hit && "ring-2 ring-amber-300")}>
            <h3 className="flex items-center gap-2.5 border-b border-navy-50 px-5 py-3.5 font-semibold text-ink-900">
              <span className="flex size-7 items-center justify-center rounded-lg bg-navy-50 text-sm font-bold text-navy-700">{i + 1}</span>
              {s.title}
            </h3>
            <ol className="grid gap-0 px-5 py-4">
              {s.steps.map((step, j) => {
                const last = j === s.steps.length - 1;
                return (
                  <li key={j} className="relative grid grid-cols-[2rem_minmax(0,1fr)] gap-3 pb-3 last:pb-0">
                    {!last && <span aria-hidden className="absolute top-8 bottom-0 left-[15px] w-0.5 rounded bg-navy-100" />}
                    <span className="relative flex size-8 items-center justify-center rounded-full bg-white text-sm font-bold text-navy-700 ring-2 ring-navy-200 tabular-nums">
                      {j + 1}
                    </span>
                    <p className="pt-1 leading-relaxed text-ink-800">
                      <Rich text={step} />
                    </p>
                  </li>
                );
              })}
            </ol>
            {s.tips && (
              <Tips>
                {s.tips.map((t, k) => (
                  <li key={k}>
                    <Rich text={t} />
                  </li>
                ))}
              </Tips>
            )}
          </section>
        );
      })}

      <div className="flex flex-wrap justify-between gap-2">
        {prev ? (
          <button onClick={() => onGo(prev.id)} className={buttonClass("ghost", "md")}>
            <ChevronLeft className="size-4" />
            {prev.title}
          </button>
        ) : (
          <span />
        )}
        {next && (
          <button onClick={() => onGo(next.id)} className={buttonClass("ghost", "md")}>
            {next.title}
            <ChevronRight className="size-4" />
          </button>
        )}
      </div>
    </article>
  );
}

function Tips({ children }: { children: ReactNode }) {
  return (
    <div className="mx-5 mb-4 flex gap-3 rounded-xl bg-amber-50 p-3.5 text-sm text-amber-900 ring-1 ring-amber-200/70">
      <Lightbulb className="mt-0.5 size-5 shrink-0 text-amber-500" />
      <ul className="grid list-disc gap-1 pl-4 marker:text-amber-400">{children}</ul>
    </div>
  );
}
