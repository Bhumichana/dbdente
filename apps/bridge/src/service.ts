/**
 * ติดตั้งให้ทำงานเองทุกครั้งที่เปิดเครื่อง (Windows Task Scheduler, บัญชี SYSTEM, ไม่ต้องมีใคร login)
 * คัดลอกโปรแกรมไปไว้ที่ C:\Program Files\DBDente Bridge\ ก่อน (ไฟล์ที่ดาวน์โหลดมาลบทิ้งได้)
 * ต้อง "Run as administrator"
 */
import { execFileSync, spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";

export const TASK = "DBDente Bridge";
const INSTALL_DIR = path.join(process.env.ProgramFiles || "C:\\Program Files", "DBDente Bridge");
export const INSTALLED_EXE = path.join(INSTALL_DIR, "dbdente-bridge.exe");

const schtasks = (args: string[]) => execFileSync("schtasks.exe", args, { stdio: "pipe", windowsHide: true }).toString();

export function isAdmin() {
  try {
    execFileSync("net.exe", ["session"], { stdio: "ignore", windowsHide: true });
    return true;
  } catch {
    return false;
  }
}

export function isInstalled() {
  try {
    schtasks(["/Query", "/TN", TASK]);
    return true;
  } catch {
    return false;
  }
}

/** XML ของ Task: เริ่มตอนเปิดเครื่อง · ล้มแล้วเริ่มใหม่ทุก 1 นาที · ไม่หยุดเมื่อใช้แบตเตอรี่ · ไม่จำกัดเวลา */
function taskXml(exe: string) {
  return `<?xml version="1.0" encoding="UTF-16"?>
<Task version="1.2" xmlns="http://schemas.microsoft.com/windows/2004/02/mit/task">
  <RegistrationInfo><Description>DBDenté Local Bridge — ส่งภาพจากเครื่อง X-ray ขึ้นระบบ</Description></RegistrationInfo>
  <Triggers><BootTrigger><Enabled>true</Enabled><Delay>PT30S</Delay></BootTrigger></Triggers>
  <Principals><Principal id="Author"><UserId>S-1-5-18</UserId><RunLevel>HighestAvailable</RunLevel></Principal></Principals>
  <Settings>
    <MultipleInstancesPolicy>IgnoreNew</MultipleInstancesPolicy>
    <DisallowStartIfOnBatteries>false</DisallowStartIfOnBatteries>
    <StopIfGoingOnBatteries>false</StopIfGoingOnBatteries>
    <ExecutionTimeLimit>PT0S</ExecutionTimeLimit>
    <RestartOnFailure><Interval>PT1M</Interval><Count>999</Count></RestartOnFailure>
    <StartWhenAvailable>true</StartWhenAvailable>
    <Enabled>true</Enabled>
  </Settings>
  <Actions Context="Author"><Exec><Command>"${exe}"</Command><Arguments>run</Arguments><WorkingDirectory>${path.dirname(exe)}</WorkingDirectory></Exec></Actions>
</Task>`;
}

export function install() {
  if (process.platform !== "win32") throw new Error("ติดตั้งเป็นบริการได้เฉพาะ Windows");
  if (!isAdmin()) throw new Error("ต้องเปิดโปรแกรมด้วยสิทธิ์ผู้ดูแลระบบ (คลิกขวา → Run as administrator)");
  fs.mkdirSync(INSTALL_DIR, { recursive: true });
  if (isInstalled()) {
    try {
      schtasks(["/End", "/TN", TASK]);
    } catch {
      /* ไม่ได้ทำงานอยู่ */
    }
  }
  if (path.resolve(process.execPath).toLowerCase() !== INSTALLED_EXE.toLowerCase()) fs.copyFileSync(process.execPath, INSTALLED_EXE);
  const xml = path.join(INSTALL_DIR, "task.xml");
  fs.writeFileSync(xml, Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from(taskXml(INSTALLED_EXE), "utf16le")]));
  schtasks(["/Create", "/TN", TASK, "/XML", xml, "/F"]);
  fs.rmSync(xml, { force: true });
  schtasks(["/Run", "/TN", TASK]);
}

export function uninstall() {
  if (!isAdmin()) throw new Error("ต้องเปิดด้วยสิทธิ์ผู้ดูแลระบบ (Run as administrator)");
  try {
    schtasks(["/End", "/TN", TASK]);
  } catch {
    /* ไม่ได้ทำงานอยู่ */
  }
  schtasks(["/Delete", "/TN", TASK, "/F"]);
}

export function openBrowser(url: string) {
  if (process.platform === "win32") spawn("cmd.exe", ["/c", "start", "", url], { detached: true, stdio: "ignore", windowsHide: true }).unref();
}
