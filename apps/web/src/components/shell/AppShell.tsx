"use client";

import { ChevronRight, CircleHelp, CircleUserRound, House, LogOut, Menu, Search, ShieldAlert } from "lucide-react";
import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { createContext, useContext, useEffect, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { Dialog, DialogContent } from "@/components/ui/dialog";
import { EmptyState } from "@/components/ui/feedback";
import { Toaster } from "@/components/ui/toast";
import { cn } from "@/lib/cn";
import { useKioskLock } from "@/lib/kiosk";
import { manualFor } from "@/lib/manual";
import { homeFor, isActive, navFor, navItemFor, type NavItem } from "@/lib/nav";
import { useHydrated, useSession } from "@/lib/session";
import { ROLE_LABEL, type User } from "@/lib/types";
import { BranchSwitcher } from "./BranchSwitcher";
import { PatientSearch } from "./PatientSearch";
import { SubscriptionBanner } from "./SubscriptionBanner";

/** หน้าที่ต้องการพื้นที่ทำงานเต็มที่ (ห้องตรวจ) — เมนูย่อเป็นแถบไอคอนเสมอ */
const isWorkspace = (path: string) => /^\/patients\/(?!new$)[^/]+$/.test(path);

const SlotContext = createContext<HTMLElement | null>(null);

/** วางเนื้อหาลงแถบบนของ shell (เช่น ชื่อ/HN ผู้ป่วยในห้องตรวจ) */
export function TopbarSlot({ children }: { children: ReactNode }) {
  const slot = useContext(SlotContext);
  return slot ? createPortal(children, slot) : null;
}

export function AppShell({ children }: { children: ReactNode }) {
  const hydrated = useHydrated();
  const { token, user } = useSession();
  const router = useRouter();
  const pathname = usePathname();
  const [slot, setSlot] = useState<HTMLElement | null>(null);
  const [menuOpen, setMenuOpen] = useState(false);
  const [searchOpen, setSearchOpen] = useState(false);

  const kiosk = useKioskLock();
  useEffect(() => {
    if (hydrated && !token) router.replace("/");
    else if (kiosk) router.replace("/kiosk"); // แท็บเล็ตที่ล็อกโหมด Kiosk ไว้ เข้าเมนูอื่นไม่ได้
  }, [hydrated, token, kiosk, router]);

  // Ctrl/⌘ + K = ค้นหาผู้ป่วย จากทุกหน้า
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setSearchOpen(true);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  // ก่อน hydrate (รวมตอน render บน server) ยังไม่รู้ว่าใคร login → วาดโครงและหน้าไว้ก่อน เมนูตามบทบาทเติมทีหลัง
  // หลัง hydrate ถ้าไม่มี session จะไม่แสดงเนื้อหา และ effect ด้านบนพาไปหน้า login
  const signedOut = hydrated && (!token || !user || kiosk);
  const me = hydrated ? user : null; // server กับ render แรกของ browser ต้องตรงกัน (กัน hydration mismatch)
  const item = navItemFor(pathname);
  const allowed = !me || !item || item.roles.includes(me.role);
  const compact = isWorkspace(pathname);

  const TitleIcon = item?.icon ?? House;

  return (
    <SlotContext.Provider value={slot}>
      <div className="flex h-dvh bg-[#eef4fd] print:block print:h-auto print:bg-white">
        <aside
          className={cn(
            "relative hidden shrink-0 flex-col overflow-hidden text-white md:flex print:hidden",
            SIDEBAR_BG,
            compact ? "w-[76px]" : "w-[76px] xl:w-72",
          )}
        >
          <SidebarBody user={me} mode={compact ? "rail" : "auto"} pathname={pathname} />
        </aside>

        <div className="relative flex min-w-0 flex-1 flex-col">
          {/* พื้นหลังฟ้าอ่อนมีแสง ใต้เนื้อหาทุกหน้า */}
          <div aria-hidden className="pointer-events-none absolute inset-0 bg-[radial-gradient(60%_45%_at_100%_0%,#dbe9fd_0%,transparent_70%),radial-gradient(50%_50%_at_0%_100%,#e6effd_0%,transparent_70%)] print:hidden" />
          <header className="relative z-10 flex h-16 shrink-0 items-center gap-3 border-b border-white bg-white/75 px-3 shadow-[0_1px_0_rgba(21,89,201,0.06)] backdrop-blur sm:px-5 print:hidden">
            <button
              aria-label="เปิดเมนู"
              onClick={() => setMenuOpen(true)}
              className="-ml-1 rounded-lg p-2 text-navy-800 hover:bg-navy-50 md:hidden"
            >
              <Menu className="size-5" />
            </button>
            <div className={cn("flex shrink-0 items-center gap-2.5 text-lg font-bold text-navy-950 sm:text-xl", compact && "hidden lg:flex")}>
              <TitleIcon className="size-6 text-navy-700" strokeWidth={2} />
              {item?.label ?? (pathname === "/account" ? "บัญชีของฉัน" : "DBDenté")}
            </div>
            <div ref={setSlot} className="flex min-w-0 flex-1 items-center gap-3 empty:hidden" />
            <span className="flex-1" />
            <button
              onClick={() => setSearchOpen(true)}
              className="flex h-11 shrink-0 items-center gap-2.5 rounded-xl border border-navy-100 bg-white px-3.5 text-sm text-ink-500 shadow-sm transition-colors hover:border-navy-300 sm:w-80"
            >
              <Search className="size-5 text-navy-800" />
              <span className="hidden flex-1 truncate text-left sm:inline">ค้นหาผู้ป่วย (ชื่อ, HN, เบอร์โทร)</span>
              <kbd className="hidden rounded-md border border-navy-100 bg-navy-50 px-1.5 py-0.5 font-sans text-[11px] text-navy-800 lg:inline">Ctrl + K</kbd>
            </button>
            {me && <BranchSwitcher />}
            {me && pathname !== "/help" && <HelpLink pathname={pathname} />}
            {me && (
              <Link
                href="/account"
                title={`${me.name} — บัญชีของฉัน`}
                aria-label="บัญชีของฉัน"
                className="flex size-11 shrink-0 items-center justify-center rounded-full bg-white text-navy-700 shadow-sm ring-1 ring-navy-100 transition-colors hover:ring-navy-300"
              >
                <CircleUserRound className="size-6" />
              </Link>
            )}
          </header>
          {!signedOut && <SubscriptionBanner />}

          <main className="relative min-h-0 flex-1 overflow-y-auto print:overflow-visible">
            {signedOut ? null : allowed ? (
              children
            ) : (
              <div className="p-4 sm:p-6">
                <EmptyState icon={<ShieldAlert />} title="ไม่มีสิทธิ์เข้าถึงหน้านี้">
                  บทบาท{me && ROLE_LABEL[me.role]}ไม่ได้รับสิทธิ์ใช้เมนู “{item?.label}” หากต้องใช้งาน ติดต่อเจ้าของคลินิก
                </EmptyState>
              </div>
            )}
          </main>
        </div>
      </div>

      {/* เมนูบนจอแคบ (มือถือ / iPad แนวตั้งแบบแบ่งจอ) */}
      <Dialog open={menuOpen} onOpenChange={setMenuOpen}>
        <DialogContent title="เมนู" side="left" hideHeader className={cn("text-white", SIDEBAR_BG)}>
          <SidebarBody user={me} mode="full" pathname={pathname} onNavigate={() => setMenuOpen(false)} />
        </DialogContent>
      </Dialog>

      <PatientSearch open={searchOpen} onOpenChange={setSearchOpen} />
      <Toaster />
    </SlotContext.Provider>
  );
}

/** พื้นแถบเมนู: น้ำเงินไล่เฉด + แสงสะท้อน (ตามแบบเลย์เอาต์) */
const SIDEBAR_BG =
  "bg-navy-800 bg-[radial-gradient(120%_30%_at_0%_0%,rgba(91,165,244,0.45)_0%,transparent_60%),radial-gradient(90%_25%_at_100%_100%,rgba(43,140,240,0.35)_0%,transparent_70%),linear-gradient(180deg,var(--color-navy-700)_0%,var(--color-navy-800)_45%,var(--color-navy-900)_100%)]";

/** ปุ่ม "?" บนแถบบน: เปิดคู่มือหัวข้อของหน้าปัจจุบัน (แฟ้มผู้ป่วยดูตามแท็บที่เปิด) */
function HelpLink({ pathname }: { pathname: string }) {
  const tab = useSearchParams().get("tab");
  const m = manualFor(pathname, tab);
  return (
    <Link
      href={m ? `/help?m=${m.id}` : "/help"}
      title={m ? `คู่มือ: ${m.title}` : "คู่มือการใช้งาน"}
      aria-label={m ? `คู่มือ: ${m.title}` : "คู่มือการใช้งาน"}
      className="flex size-11 shrink-0 items-center justify-center rounded-full bg-white text-navy-700 shadow-sm ring-1 ring-navy-100 transition-colors hover:ring-navy-300"
    >
      <CircleHelp className="size-6" />
    </Link>
  );
}

function initials(name: string) {
  const word = name.split(/\s+/).find((w) => w && !w.endsWith(".")) ?? name;
  return word.slice(0, 2);
}

/**
 * mode: rail = ไอคอนอย่างเดียว · auto = ไอคอนบนจอ < 1280px, เต็มบน xl · full = เต็มเสมอ (ในแผงมือถือ)
 */
function SidebarBody({
  user,
  mode,
  pathname,
  onNavigate,
}: {
  user: User | null;
  mode: "rail" | "auto" | "full";
  pathname: string;
  onNavigate?: () => void;
}) {
  const router = useRouter();
  const logout = useSession((s) => s.logout);
  const groups = navFor(user?.role);
  // ข้อความที่ซ่อนในโหมดไอคอน แต่ screen reader ยังอ่านได้
  const text = mode === "full" ? "" : mode === "rail" ? "sr-only" : "sr-only xl:not-sr-only";
  const wide = mode === "full" ? "" : mode === "rail" ? "hidden" : "hidden xl:block";
  const narrow = mode === "full" ? "hidden" : mode === "rail" ? "" : "xl:hidden";
  const center = mode === "full" ? "" : mode === "rail" ? "justify-center" : "justify-center xl:justify-start";

  return (
    <div className="relative flex h-full flex-col pb-[env(safe-area-inset-bottom)]">
      <Link
        href={homeFor()}
        onClick={onNavigate}
        className={cn("flex h-20 shrink-0 items-center gap-3 px-4", center)}
        title={user?.clinicName}
      >
        <span className="flex size-12 shrink-0 items-center justify-center rounded-xl bg-gradient-to-br from-navy-400 to-navy-600 text-2xl font-bold text-white shadow-lg ring-1 shadow-navy-950/40 ring-white/30">
          D
        </span>
        <span className={cn("min-w-0 leading-tight", text)}>
          <span className="block text-2xl font-bold tracking-tight">DBDenté</span>
          <span className="block truncate text-xs text-navy-100/85">{user?.clinicName ?? "Dental Clinic System"}</span>
        </span>
      </Link>
      {/* เส้นแสงโค้งใต้โลโก้ */}
      <div aria-hidden className={cn("mx-4 -mt-1 mb-2 h-px bg-gradient-to-r from-transparent via-white/60 to-transparent", wide)} />

      <nav aria-label="เมนูหลัก" className="flex-1 overflow-y-auto px-3 py-2">
        {groups.map((g, gi) => (
          <div key={g.label}>
            {gi > 0 && <hr className="mx-2 my-3 border-white/20" />}
            <p className="sr-only">{g.label}</p>
            <ul className="space-y-1">
              {g.items.map((i) => (
                <li key={i.label}>
                  {/* จอไอคอน: แสดงทุกหน้าเป็นไอคอนเรียงกัน (ไม่มีกาง/หุบ) */}
                  <ul className={cn("space-y-0.5", narrow)}>
                    {[...(i.href ? [i] : []), ...(i.children ?? [])].map((l) => (
                      <li key={l.href}>
                        <NavLinkRow item={l} pathname={pathname} onNavigate={onNavigate} className="h-11 justify-center px-0" textClass="sr-only" />
                      </li>
                    ))}
                  </ul>
                  <div className={wide}>
                    <NavEntry item={i} pathname={pathname} onNavigate={onNavigate} />
                  </div>
                </li>
              ))}
            </ul>
          </div>
        ))}
      </nav>

      {user && (
        <div
          className={cn(
            "m-3 flex shrink-0 items-center gap-2.5 rounded-2xl bg-white/10 p-2.5 ring-1 ring-white/15",
            mode !== "full" && "flex-col bg-transparent ring-0",
            mode === "auto" && "xl:flex-row xl:bg-white/10 xl:ring-1",
          )}
        >
          <Link
            href="/account"
            onClick={onNavigate}
            title={`${user.name} · ${ROLE_LABEL[user.role]} — บัญชีของฉัน`}
            className={cn("flex min-w-0 flex-1 items-center gap-2.5 rounded-xl", mode !== "full" && "flex-col", mode === "auto" && "xl:flex-row")}
          >
            <span className="flex size-10 shrink-0 items-center justify-center rounded-full bg-gradient-to-br from-navy-400 to-navy-600 text-sm font-bold ring-2 ring-white/30">
              {initials(user.name)}
            </span>
            <span className={cn("min-w-0 flex-1 leading-tight", text)}>
              <span className="block truncate text-sm font-semibold">{user.name}</span>
              <span className="block truncate text-xs text-navy-100/80">{ROLE_LABEL[user.role]}</span>
            </span>
          </Link>
          <button
            aria-label="ออกจากระบบ"
            title="ออกจากระบบ"
            onClick={() => {
              logout();
              router.push("/");
            }}
            className="rounded-lg p-2 text-white/85 hover:bg-white/15 hover:text-white"
          >
            <LogOut className="size-5" />
          </button>
        </div>
      )}
    </div>
  );
}

const ROW = "flex h-12 w-full items-center gap-3.5 rounded-xl px-3.5 text-base transition-colors";
const ROW_IDLE = "text-white/90 hover:bg-white/10 hover:text-white";
/** เมนูที่เลือกอยู่: แคปซูลฟ้าสว่างมีแสงเรือง */
const ROW_ACTIVE =
  "bg-gradient-to-r from-navy-400 to-navy-500 font-semibold text-white shadow-[0_8px_24px_-8px_rgba(90,165,244,0.9)] ring-1 ring-white/40";

function NavLinkRow({
  item,
  pathname,
  onNavigate,
  className,
  textClass,
}: {
  item: NavItem;
  pathname: string;
  onNavigate?: () => void;
  className?: string;
  textClass?: string;
}) {
  const active = isActive(pathname, item.href!);
  const Icon = item.icon;
  return (
    <Link
      href={item.href!}
      onClick={onNavigate}
      title={item.label}
      aria-current={active ? "page" : undefined}
      className={cn(ROW, active ? ROW_ACTIVE : ROW_IDLE, className)}
    >
      <Icon className="size-6 shrink-0" strokeWidth={1.8} />
      <span className={cn("flex-1 truncate", textClass)}>{item.label}</span>
    </Link>
  );
}

/** เมนูแบบเต็ม: หัวข้อที่มีเมนูย่อยกาง/หุบได้ (กางเองเมื่ออยู่ในหน้าย่อย) */
function NavEntry({ item, pathname, onNavigate }: { item: NavItem; pathname: string; onNavigate?: () => void }) {
  const kids = item.children ?? [];
  const inside = kids.some((c) => isActive(pathname, c.href!));
  const [open, setOpen] = useState(inside);
  const expanded = open || inside;
  if (!kids.length) return <NavLinkRow item={item} pathname={pathname} onNavigate={onNavigate} />;

  const Icon = item.icon;
  const self = item.href ? isActive(pathname, item.href) : false;
  const chevron = <ChevronRight className={cn("size-4 shrink-0 opacity-80 transition-transform", expanded && "rotate-90")} />;
  return (
    <div>
      {item.href ? (
        <div className={cn("flex items-center rounded-xl", self ? ROW_ACTIVE : ROW_IDLE)}>
          <Link href={item.href} onClick={() => (setOpen(true), onNavigate?.())} aria-current={self ? "page" : undefined} className={cn(ROW, "flex-1 pr-1")}>
            <Icon className="size-6 shrink-0" strokeWidth={1.8} />
            <span className="flex-1 truncate">{item.label}</span>
          </Link>
          <button type="button" aria-label={`${expanded ? "หุบ" : "กาง"}เมนู${item.label}`} aria-expanded={expanded} onClick={() => setOpen(!expanded)} className="mr-1 rounded-lg p-2 hover:bg-white/10">
            {chevron}
          </button>
        </div>
      ) : (
        <button type="button" aria-expanded={expanded} onClick={() => setOpen(!expanded)} className={cn(ROW, ROW_IDLE, inside && !expanded && "bg-white/10")}>
          <Icon className="size-6 shrink-0" strokeWidth={1.8} />
          <span className="flex-1 truncate text-left">{item.label}</span>
          {chevron}
        </button>
      )}
      {expanded && (
        <ul className="mt-1 space-y-0.5 border-l border-white/20 py-0.5 pl-3 ml-[26px]">
          {kids.map((c) => {
            const active = isActive(pathname, c.href!);
            return (
              <li key={c.href}>
                <Link
                  href={c.href!}
                  onClick={onNavigate}
                  aria-current={active ? "page" : undefined}
                  className={cn(
                    "flex h-10 items-center gap-2.5 rounded-lg px-3 text-[15px] transition-colors",
                    active ? "bg-white/15 font-semibold text-white" : "text-white/80 hover:bg-white/10 hover:text-white",
                  )}
                >
                  <span className={cn("size-1.5 rounded-full", active ? "bg-white" : "bg-white/40")} />
                  {c.label}
                </Link>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
