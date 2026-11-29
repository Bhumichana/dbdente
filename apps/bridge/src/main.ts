/**
 * DBDenté Local Bridge
 *
 *   dbdente-bridge.exe                 ดับเบิลคลิก: ใส่รหัส 6 หลัก → ติดตั้งให้ทำงานเองทุกครั้งที่เปิดเครื่อง → เปิดหน้าสถานะ
 *   dbdente-bridge.exe run             ทำงาน (Task Scheduler เรียกคำสั่งนี้)
 *   dbdente-bridge.exe pair 123456 [--api https://...]
 *   dbdente-bridge.exe install | uninstall | status
 *
 * พัฒนา: npm run dev (ใน apps/bridge) · ตั้ง BRIDGE_HOME ให้แยกข้อมูลจากเครื่องจริง · BRIDGE_API_URL = API
 */
import os from "node:os";
import readline from "node:readline/promises";
import { ApiError, postJson } from "./api.js";
import { configureDicom, dicomStatus } from "./dicomScp.js";
import { HOME, loadConfig, saveConfig, VERSION, type RemoteConfig } from "./home.js";
import { lastError, log } from "./log.js";
import { list, setUnauthorized, startQueue, unauthorized } from "./queue.js";
import { install, INSTALLED_EXE, isAdmin, isInstalled, openBrowser, uninstall } from "./service.js";
import { startStatusPage, STATUS_PORT } from "./statusPage.js";
import { folderStatus, scanNow, setFolders } from "./watcher.js";

const STATUS_URL = `http://127.0.0.1:${STATUS_PORT}`;
const args = process.argv.slice(2);
const flag = (name: string) => {
  const i = args.indexOf(name);
  return i >= 0 ? args[i + 1] : undefined;
};

let online = false;
const inputs = () => [...folderStatus(), ...dicomStatus()];

function applyRemote(r: RemoteConfig) {
  setFolders(r.watchFolders);
  configureDicom(r.dicom);
}

/** จับคู่เครื่องด้วยรหัส 6 หลัก → เก็บ token */
async function pair(code: string, apiUrl?: string) {
  const c = loadConfig();
  if (apiUrl) saveConfig((c.apiUrl = apiUrl.replace(/\/+$/, ""), c)); // token เดิมยังอยู่ — ใส่รหัสผิดแล้วเครื่องยังใช้ได้
  const r = await postJson<{ token: string; bridgeId: string; name: string; clinicName: string; config: RemoteConfig }>("/api/bridge/pair", {
    code: code.replace(/\D/g, ""),
    hostname: os.hostname(),
    version: VERSION,
  });
  saveConfig({ ...c, token: r.token, bridgeId: r.bridgeId, name: r.name, clinicName: r.clinicName, remote: r.config });
  setUnauthorized(false);
  log.info(`จับคู่สำเร็จ: ${r.clinicName} · ${r.name}`);
  return r;
}

async function heartbeat() {
  const c = loadConfig();
  if (!c.token) return;
  try {
    const r = await postJson<{ config: RemoteConfig; name: string }>("/api/bridge/device/heartbeat", {
      version: VERSION,
      hostname: os.hostname(),
      queue: list().length,
      inputs: inputs(),
      lastError,
    });
    if (!online) log.info(`เชื่อมต่อเซิร์ฟเวอร์ได้ (${c.apiUrl})`);
    online = true;
    if (unauthorized) setUnauthorized(false);
    if (JSON.stringify(r.config) !== JSON.stringify(c.remote) || r.name !== c.name) saveConfig({ ...c, remote: r.config, name: r.name });
    applyRemote(r.config);
  } catch (e) {
    if (online) log.warn(`เชื่อมต่อเซิร์ฟเวอร์ไม่ได้: ${(e as Error).message}`);
    online = false;
    if (e instanceof ApiError && e.status === 401 && !unauthorized) {
      setUnauthorized(true);
      log.error("เซิร์ฟเวอร์ไม่รู้จักเครื่องนี้แล้ว — จับคู่ใหม่ที่หน้าสถานะ");
    }
  }
}

async function run() {
  log.info(`เริ่มทำงาน v${VERSION} · ข้อมูลอยู่ที่ ${HOME}`);
  const page = startStatusPage({
    inputs,
    online: () => online,
    pair: async (code) => {
      const r = await pair(code);
      void heartbeat();
      return `จับคู่สำเร็จ: ${r.clinicName} · ${r.name}`;
    },
  });
  page.on("error", (e: NodeJS.ErrnoException) => {
    if (e.code === "EADDRINUSE") {
      console.error("มี DBDenté Bridge ทำงานอยู่แล้วในเครื่องนี้");
      process.exit(0);
    }
  });
  const c = loadConfig();
  if (c.remote) applyRemote(c.remote); // ใช้การตั้งค่าล่าสุดได้แม้ยังต่อเซิร์ฟเวอร์ไม่ได้
  await scanNow();
  if (!c.token) log.warn(`ยังไม่ได้จับคู่เครื่อง — เปิด ${STATUS_URL} แล้วใส่รหัส 6 หลักจากหน้าเว็บ`);
  startQueue();
  await heartbeat();
  setInterval(() => void heartbeat(), 30_000);
  for (const sig of ["SIGINT", "SIGTERM"] as const) process.once(sig, () => process.exit(0));
}

/** ดับเบิลคลิก: ตัวช่วยติดตั้ง */
async function wizard() {
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
  const pause = async (msg = "กด Enter เพื่อปิด") => void (await rl.question(`\n${msg}`));
  console.log(`\n  DBDenté Local Bridge v${VERSION}\n  ส่งภาพจากเครื่อง X-ray ขึ้นระบบอัตโนมัติ\n`);
  try {
    if (process.platform === "win32" && !isAdmin()) {
      console.log("  ⚠ ต้องเปิดด้วยสิทธิ์ผู้ดูแลระบบ: ปิดหน้าต่างนี้ แล้วคลิกขวาที่ไฟล์ → Run as administrator");
      return await pause();
    }
    const c = loadConfig();
    if (c.token && isInstalled()) {
      console.log(`  ติดตั้งแล้ว: ${c.clinicName ?? ""} · ${c.name ?? ""}`);
      const again = (await rl.question("  จับคู่ใหม่ (เช่น ย้ายเครื่อง)? พิมพ์ y แล้ว Enter หรือ Enter เพื่อเปิดหน้าสถานะ: ")).trim().toLowerCase();
      if (again !== "y") {
        openBrowser(STATUS_URL);
        return;
      }
    }
    for (;;) {
      const code = (await rl.question("  ใส่รหัสจับคู่ 6 หลัก (จากหน้า Local Bridge ในเว็บ DBDenté): ")).trim();
      try {
        const r = await pair(code, flag("--api"));
        console.log(`\n  ✓ จับคู่สำเร็จ: ${r.clinicName} · ${r.name}`);
        break;
      } catch (e) {
        console.log(`  ✗ ${(e as Error).message}\n`);
      }
    }
    console.log("  กำลังติดตั้งให้ทำงานอัตโนมัติทุกครั้งที่เปิดเครื่อง…");
    install();
    console.log(`  ✓ ติดตั้งแล้วที่ ${INSTALLED_EXE}\n  ✓ เปิดหน้าสถานะ ${STATUS_URL}\n\n  ตั้งโฟลเดอร์หรือ DICOM ที่จะรับภาพได้ที่หน้า Local Bridge ในเว็บ (ไม่ต้องกลับมาที่เครื่องนี้)`);
    setTimeout(() => openBrowser(STATUS_URL), 3000);
    await pause("เสร็จแล้ว — กด Enter เพื่อปิดหน้าต่างนี้ (โปรแกรมยังทำงานอยู่เบื้องหลัง)");
  } catch (e) {
    console.log(`\n  ✗ ${(e as Error).message}`);
    await pause();
  } finally {
    rl.close();
  }
}

async function main() {
  const cmd = args[0];
  if (cmd === "run") return run();
  if (cmd === "pair") {
    if (!args[1]) throw new Error("ใช้: pair <รหัส 6 หลัก> [--api URL]");
    const r = await pair(args[1], flag("--api"));
    return void console.log(`จับคู่สำเร็จ: ${r.clinicName} · ${r.name}`);
  }
  if (cmd === "install") {
    install();
    return void console.log(`ติดตั้งแล้ว — เปิด ${STATUS_URL}`);
  }
  if (cmd === "uninstall") {
    uninstall();
    return void console.log("ถอนการติดตั้งแล้ว (ข้อมูลและคิวยังอยู่ที่ " + HOME + ")");
  }
  if (cmd === "status") {
    const r = await fetch(`${STATUS_URL}/status.json`).then((x) => x.json());
    return void console.log(JSON.stringify(r, null, 2));
  }
  if (!cmd) return wizard();
  throw new Error(`ไม่รู้จักคำสั่ง ${cmd}`);
}

// ไม่ใช้ top-level await — build เป็น .exe (Node SEA) ต้องเป็น CommonJS
main().catch((e) => {
  console.error((e as Error).message);
  process.exitCode = 1;
});
