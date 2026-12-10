import {
  BookOpen,
  Cable,
  CalendarClock,
  CalendarDays,
  CalendarRange,
  ChartColumn,
  FlaskConical,
  HandCoins,
  House,
  ImageIcon,
  ListOrdered,
  Package,
  Receipt,
  ScrollText,
  Settings,
  Users,
  Wallet,
  type LucideIcon,
} from "lucide-react";
import type { Role } from "./types";

export interface NavItem {
  /** ไม่มี href = หัวข้อที่กดเพื่อกาง/หุบเมนูย่อยอย่างเดียว */
  href?: string;
  label: string;
  icon: LucideIcon;
  /** บทบาทที่เห็นเมนูนี้ (ตาม RBAC ใน PRD ข้อ 2) — หัวข้อที่ไม่มี href เห็นเมื่อมีเมนูย่อยที่เห็นได้ */
  roles: Role[];
  /** เมนูย่อย (กาง/หุบได้) */
  children?: NavItem[];
  /** ยังไม่สร้าง — แสดงหน้า "อยู่ในแผน" พร้อมเฟส */
  soon?: { phase: string; summary: string; features: string[] };
}

/** หน้าจริงที่เปิดได้ (มี href) */
export type NavLink = NavItem & { href: string };

export interface NavGroup {
  label: string;
  items: NavItem[];
}

const ALL: Role[] = ["owner", "dentist", "receptionist", "assistant"];

/** เมนูหลัก (บน) + เมนูระบบ (ล่าง คั่นด้วยเส้น) ตามแบบเลย์เอาต์ */
export const NAV: NavGroup[] = [
  {
    label: "เมนูหลัก",
    items: [
      { href: "/home", label: "หน้าหลัก", icon: House, roles: ALL },
      { href: "/queue", label: "คิววันนี้", icon: ListOrdered, roles: ALL },
      {
        href: "/appointments",
        label: "นัดหมาย",
        icon: CalendarDays,
        roles: ALL,
        children: [{ href: "/schedule", label: "ตารางเวรหมอ", icon: CalendarRange, roles: ALL }],
      },
      { href: "/patients", label: "ทะเบียนผู้ป่วย", icon: Users, roles: ALL },
      {
        label: "การเงิน",
        icon: Wallet,
        roles: [],
        children: [
          { href: "/billing", label: "รับชำระเงิน", icon: Receipt, roles: ["owner", "receptionist"] },
          { href: "/installments", label: "ผ่อนชำระ / มัดจำ", icon: CalendarClock, roles: ["owner", "receptionist"] },
          { href: "/df", label: "ค่ามือหมอ (DF)", icon: HandCoins, roles: ["owner", "dentist"] },
        ],
      },
      { href: "/stock", label: "คลังเวชภัณฑ์", icon: Package, roles: ["owner", "assistant"] },
      { href: "/lab", label: "แลป / ส่งตรวจ", icon: FlaskConical, roles: ["owner", "dentist", "receptionist"] },
      {
        label: "ภาพรังสี (PACS)",
        icon: ImageIcon,
        roles: [],
        children: [{ href: "/bridge", label: "Local Bridge", icon: Cable, roles: ["owner", "assistant"] }],
      },
      { href: "/reports", label: "รายงาน", icon: ChartColumn, roles: ["owner", "dentist", "receptionist"] },
    ],
  },
  {
    label: "ระบบ",
    items: [
      { href: "/settings", label: "ตั้งค่าระบบ", icon: Settings, roles: ["owner"] },
      { href: "/audit", label: "บันทึกการใช้งาน (Log)", icon: ScrollText, roles: ["owner"] },
      { href: "/help", label: "คู่มือการใช้งาน", icon: BookOpen, roles: ALL },
    ],
  },
];

const links = (items: NavItem[]): NavLink[] =>
  items.flatMap((i) => [...(i.href ? [i as NavLink] : []), ...links(i.children ?? [])]);

/** ทุกหน้าที่เปิดได้ (รวมเมนูย่อย) */
export const NAV_ITEMS: NavLink[] = links(NAV.flatMap((g) => g.items));

export const isActive = (pathname: string, href: string) => pathname === href || pathname.startsWith(`${href}/`);

/** เมนูที่ตรงกับ path ปัจจุบัน (รวมหน้าย่อย เช่น /patients/p1) */
export function navItemFor(pathname: string) {
  return NAV_ITEMS.find((i) => isActive(pathname, i.href));
}

function visible(item: NavItem, role: Role): NavItem | null {
  const children = (item.children ?? []).map((c) => visible(c, role)).filter((c): c is NavItem => c !== null);
  const self = Boolean(item.href) && item.roles.includes(role);
  if (!self && !children.length) return null;
  // หัวข้อที่มีลิงก์แต่บทบาทนี้เปิดไม่ได้ → เหลือเป็นหัวข้อกาง/หุบ
  return { ...item, href: self ? item.href : undefined, children };
}

/** เมนูตามบทบาท (ซ่อนเมนูย่อยที่ไม่มีสิทธิ์ และหัวข้อที่ไม่เหลือเมนูย่อย) */
export function navFor(role: Role | undefined): NavGroup[] {
  if (!role) return [];
  return NAV.map((g) => ({ ...g, items: g.items.map((i) => visible(i, role)).filter((i): i is NavItem => i !== null) })).filter((g) => g.items.length);
}

/** หน้าที่บทบาทนี้เปิดได้ (แบนราบ) */
export const navLinksFor = (role: Role | undefined) => links(navFor(role).flatMap((g) => g.items));

/** หน้าแรกหลัง login: หน้าหลัก (Dashboard วันนี้) สำหรับทุกบทบาท */
export const homeFor = () => "/home";
