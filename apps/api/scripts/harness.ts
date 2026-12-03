/**
 * ชุดช่วยทดสอบแบบครบวงจร: สร้างฐานข้อมูลชั่วคราว → รัน API จริงเป็น process ลูก → เรียก HTTP → ลบฐานข้อมูลทิ้ง
 * ไม่แตะฐานข้อมูลเดโม (dbdente) และไม่ต่อ PACS (IMAGE_SOURCE=local)
 */
import { spawn, type ChildProcess } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";
import pg from "pg";
import { config } from "../src/config.js";
import { currentStep, totpAt } from "../src/security.js";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

export interface Harness {
  base: string;
  /** stdout + stderr ทั้งหมดของ API (ใช้ดึงลิงก์จากอีเมลที่พิมพ์ออก console) */
  output: () => string;
  call: <T = any>(method: string, path: string, body?: unknown, token?: string, headers?: Record<string, string>) => Promise<{ status: number; body: T }>;
  /** สร้างคลินิกผ่านหน้าสมัคร + ยืนยันอีเมล + ตั้ง MFA → token ของเจ้าของ */
  signupOwner: (opts: { clinicName: string; email: string; username?: string; password?: string }) => Promise<{ token: string; clinicCode: string; username: string; password: string }>;
  /** SQL ตรงกับฐานข้อมูลทดสอบ (ใช้ตอน API หยุดอยู่ เช่น เลื่อนวันที่ของข้อมูล) */
  sql: (q: string, params?: unknown[]) => Promise<pg.QueryResult>;
  /** หยุด API → (ทำอะไรกับ DB ก็ได้) → เริ่มใหม่ด้วยฐานข้อมูลเดิม (โหลดข้อมูลจาก DB ใหม่) */
  restart: (between?: () => Promise<void>) => Promise<void>;
  /** เปิด API อีกเครื่องที่ใช้ฐานข้อมูลเดียวกัน (ทดสอบหลายเครื่อง) */
  another: () => Promise<{ base: string; call: Harness["call"]; output: () => string; stop: () => Promise<void> }>;
  /** connection string ของฐานข้อมูลทดสอบ */
  dbUrl: string;
  stop: () => Promise<void>;
}

export const ok = (s: string) => console.log(`✓ ${s}`);

export async function startHarness(name: string, env: Record<string, string> = {}): Promise<Harness> {
  const dbName = `dbdente_test_${name}`;
  const adminUrl = new URL(config.databaseUrl);
  const admin = new pg.Client({ connectionString: adminUrl.toString() });
  await admin.connect();
  await admin.query(`drop database if exists ${dbName} with (force)`);
  await admin.query(`create database ${dbName}`);
  const dbUrl = new URL(config.databaseUrl);
  dbUrl.pathname = `/${dbName}`;

  const port = 4100 + Math.floor(Math.random() * 800);
  const base = `http://localhost:${port}`;
  let out = "";
  let child: ChildProcess;
  /** API เครื่องอื่น (another) — ประกาศก่อน launch เพราะ stop() ใช้ */
  const others: ChildProcess[] = [];
  const childEnv = {
    ...process.env,
    PORT: String(port),
    DATABASE_URL: dbUrl.toString(),
    IMAGE_SOURCE: "local",
    DEMO_MODE: "false",
    SMTP_URL: "",
    BACKUP_ENABLED: "false",
    PACS_BACKUP_ENABLED: "false",
    SIGNUP_ENABLED: "true",
    TRIAL_DAYS: "30",
    ADMIN_TOKEN: "test-admin-token",
    JWT_SECRET: "test-secret",
    ...env,
  };
  const testDb = new pg.Pool({ connectionString: dbUrl.toString(), max: 2 });

  const kill = async () => {
    if (child.exitCode !== null) return;
    // Windows: kill() = ปิดทันที (ไม่ผ่าน SIGTERM → closeStore) — รอ audit ที่เขียนเบื้องหลังให้ลง DB ก่อน
    await new Promise((r) => setTimeout(r, 300));
    const exited = new Promise((r) => child.once("exit", r));
    child.kill();
    await Promise.race([exited, new Promise((r) => setTimeout(r, 5000))]);
  };
  const stop = async () => {
    for (const c of others) if (c.exitCode === null) c.kill();
    await kill();
    await testDb.end().catch(() => undefined);
    await admin.query(`drop database if exists ${dbName} with (force)`).catch(() => undefined);
    await admin.end();
  };

  async function launch() {
    child = spawn(process.execPath, ["--import", "tsx", "src/server.ts"], { cwd: root, env: childEnv, stdio: ["ignore", "pipe", "pipe"] });
    child.stdout!.on("data", (d) => (out += d));
    child.stderr!.on("data", (d) => (out += d));
    for (let i = 0; ; i++) {
      if (child.exitCode !== null) {
        await stop();
        throw new Error(`API ปิดตัวเอง:
${out}`);
      }
      if (await fetch(`${base}/api/health`).then((r) => r.ok, () => false)) break;
      if (i > 120) {
        await stop();
        throw new Error(`API ไม่ตอบภายใน 60 วินาที:
${out}`);
      }
      await new Promise((r) => setTimeout(r, 500));
    }
  }
  await launch();

  const restart: Harness["restart"] = async (between) => {
    await kill();
    await between?.();
    await launch();
  };
  const sql: Harness["sql"] = (q, params) => testDb.query(q, params);

  const callAt =
    (at: string): Harness["call"] =>
    async (method, p, body, token, headers = {}) => {
    const res = await fetch(`${at}${p}`, {
      method,
      headers: { ...(body !== undefined ? { "Content-Type": "application/json" } : {}), ...(token ? { Authorization: `Bearer ${token}` } : {}), ...headers },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
    const text = await res.text();
    let json: any = text;
    try {
      json = JSON.parse(text);
    } catch {
      /* ไม่ใช่ JSON (เช่น CSV) */
    }
    return { status: res.status, body: json };
  };
  const call = callAt(base);

  const another: Harness["another"] = async () => {
    const p2 = port + 1 + others.length;
    const at = `http://localhost:${p2}`;
    let o = "";
    const c = spawn(process.execPath, ["--import", "tsx", "src/server.ts"], { cwd: root, env: { ...childEnv, PORT: String(p2) }, stdio: ["ignore", "pipe", "pipe"] });
    others.push(c);
    c.stdout!.on("data", (d) => (o += d));
    c.stderr!.on("data", (d) => (o += d));
    for (let i = 0; !(await fetch(`${at}/api/health`).then((r) => r.ok, () => false)); i++) {
      if (c.exitCode !== null || i > 120) throw new Error(`API เครื่องที่สองเริ่มไม่ได้:
${o}`);
      await new Promise((r) => setTimeout(r, 500));
    }
    const stopOther = async () => {
      if (c.exitCode !== null) return;
      await new Promise((r) => setTimeout(r, 300));
      const exited = new Promise((r) => c.once("exit", r));
      c.kill();
      await Promise.race([exited, new Promise((r) => setTimeout(r, 5000))]);
    };
    return { base: at, call: callAt(at), output: () => o, stop: stopOther };
  };

  const signupOwner: Harness["signupOwner"] = async ({ clinicName, email, username = "owner", password = "ฟันสวย-ทุกวัน-2569" }) => {
    const before = out.length;
    const r = await call("POST", "/api/signup", { clinicName, ownerName: `ทพ. ${clinicName}`, email, username, password, acceptTerms: true });
    if (r.status !== 200) throw new Error(`signup ${r.status} ${JSON.stringify(r.body)}`);
    let token: string | undefined;
    for (let i = 0; i < 40 && !token; i++) {
      token = out.slice(before).match(/\/signup\/verify#token=([A-Za-z0-9_-]+)/)?.[1];
      if (!token) await new Promise((res) => setTimeout(res, 100));
    }
    if (!token) throw new Error("ไม่พบลิงก์ยืนยันใน console ของ API");
    const v = await call("POST", "/api/signup/verify", { token });
    if (v.status !== 200) throw new Error(`verify ${v.status} ${JSON.stringify(v.body)}`);
    const login = await call("POST", "/api/auth/login", { clinicCode: v.body.clinicCode, username, password });
    if (login.body.step !== "mfa-setup") throw new Error(`login: ${JSON.stringify(login.body)}`);
    const setup = await call("POST", "/api/auth/mfa-setup", { challenge: login.body.challenge });
    const code = totpAt(setup.body.secret, currentStep());
    const done = await call("POST", "/api/auth/mfa-setup/confirm", { challenge: login.body.challenge, code });
    if (!done.body.token) throw new Error(`mfa confirm: ${JSON.stringify(done.body)}`);
    return { token: done.body.token, clinicCode: v.body.clinicCode, username, password };
  };

  return { base, output: () => out, call, signupOwner, sql, restart, another, dbUrl: dbUrl.toString(), stop };
}
