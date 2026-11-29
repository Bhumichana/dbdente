/**
 * หน้าสถานะในเครื่อง: http://127.0.0.1:47800 (เปิดได้เฉพาะเครื่องนี้)
 * ใช้ดูว่าทำงานอยู่ไหม คิวค้างเท่าไร และจับคู่เครื่องด้วยรหัส 6 หลัก (ถ้ายังไม่ได้จับคู่)
 */
import http from "node:http";
import { loadConfig, VERSION } from "./home.js";
import { lastError, recent } from "./log.js";
import { list, stats, unauthorized } from "./queue.js";

export const STATUS_PORT = 47800;

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);
const when = (iso?: string) => (iso ? new Date(iso).toLocaleString("th-TH", { timeZone: "Asia/Bangkok" }) : "—");

export function startStatusPage(opts: {
  inputs: () => { kind: string; target: string; ok: boolean; error?: string; lastFileAt?: string }[];
  online: () => boolean;
  pair: (code: string) => Promise<string>;
}) {
  const server = http.createServer(async (req, res) => {
    // ป้องกันเว็บอื่นสั่งจับคู่ผ่านเบราว์เซอร์ (CSRF): รับเฉพาะ request จากหน้านี้เอง
    const sameOrigin = !req.headers.origin || /^http:\/\/(127\.0\.0\.1|localhost):47800$/.test(req.headers.origin);
    if (req.method === "POST" && req.url === "/pair" && sameOrigin) {
      let body = "";
      for await (const chunk of req) body += chunk;
      const code = new URLSearchParams(body).get("code") ?? "";
      let msg: string;
      try {
        msg = await opts.pair(code);
      } catch (e) {
        msg = `จับคู่ไม่สำเร็จ: ${(e as Error).message}`;
      }
      res.writeHead(303, { Location: `/?msg=${encodeURIComponent(msg)}` });
      return void res.end();
    }
    if (req.method === "GET" && req.url?.startsWith("/status.json")) {
      res.writeHead(200, { "Content-Type": "application/json" });
      return void res.end(JSON.stringify({ version: VERSION, queue: list().length, inputs: opts.inputs(), online: opts.online(), paired: Boolean(loadConfig().token) }));
    }
    if (req.method !== "GET") return void res.writeHead(405).end();
    const c = loadConfig();
    const q = list();
    const msg = new URL(req.url ?? "/", "http://x").searchParams.get("msg");
    const paired = Boolean(c.token) && !unauthorized;
    const row = (label: string, value: string, tone = "") => `<tr><th>${label}</th><td class="${tone}">${value}</td></tr>`;
    const html = `<!doctype html><html lang="th"><head><meta charset="utf-8"><meta http-equiv="refresh" content="10">
<meta name="viewport" content="width=device-width,initial-scale=1"><title>DBDenté Local Bridge</title>
<style>body{font-family:"Leelawadee UI","Segoe UI",Tahoma,sans-serif;margin:0;background:#f4f6fa;color:#1a2233}
header{background:#0f1e3d;color:#fff;padding:16px 24px;font-size:18px;font-weight:600}header small{color:#8fd8cf;font-weight:400;margin-left:8px}
main{max-width:860px;margin:24px auto;padding:0 16px}section{background:#fff;border:1px solid #dde3ec;border-radius:12px;margin-bottom:16px;padding:16px 20px}
h2{font-size:16px;margin:0 0 12px}table{border-collapse:collapse;width:100%}th{text-align:left;color:#5b667a;font-weight:400;width:180px;padding:4px 0;vertical-align:top}td{padding:4px 0}
.ok{color:#0f7a5c;font-weight:600}.bad{color:#b42318;font-weight:600}.warn{color:#9a6700}
input{font-size:24px;letter-spacing:6px;width:180px;padding:8px;border:1px solid #b8c2d3;border-radius:8px;text-align:center}
button{font-size:16px;padding:10px 20px;border:0;border-radius:8px;background:#1c3d7a;color:#fff;cursor:pointer;margin-left:8px}
.msg{background:#e7f6f3;border-radius:8px;padding:10px 14px;margin-bottom:16px}ol{margin:0;padding-left:20px;line-height:1.8}
.log{font-family:Consolas,monospace;font-size:12px;max-height:260px;overflow:auto;white-space:pre-wrap;color:#3b4557}</style></head><body>
<header>DBDenté Local Bridge<small>v${VERSION}</small></header><main>
${msg ? `<div class="msg">${esc(msg)}</div>` : ""}
${
  paired
    ? ""
    : `<section><h2>${unauthorized ? "ต้องจับคู่เครื่องใหม่" : "จับคู่เครื่องกับคลินิก"}</h2><ol>
<li>เปิดเว็บ DBDenté → เมนู <b>Local Bridge</b> → กด <b>เพิ่มเครื่อง</b> (หรือ “จับคู่ใหม่” ที่เครื่องเดิม)</li>
<li>ใส่รหัส 6 หลักที่เว็บแสดง</li></ol>
<form method="post" action="/pair" style="margin-top:12px"><input name="code" inputmode="numeric" maxlength="7" autofocus placeholder="000000"><button>จับคู่</button></form></section>`
}
<section><h2>สถานะ</h2><table>
${row("คลินิก", esc(c.clinicName ?? "—"))}
${row("ชื่อเครื่อง", esc(c.name ?? "—"))}
${row("เซิร์ฟเวอร์", `${esc(c.apiUrl)} — ${opts.online() ? '<span class="ok">เชื่อมต่อได้</span>' : '<span class="bad">เชื่อมต่อไม่ได้</span>'}`)}
${row("รอส่ง", `${q.length} ไฟล์${q.some((i) => i.attempts > 0) ? ` <span class="warn">(ลองส่งซ้ำ: ${esc(q.find((i) => i.lastError)?.lastError ?? "")})</span>` : ""}`, q.length > 20 ? "warn" : "")}
${row("ส่งวันนี้", `${stats.sentToday} ไฟล์ · ล่าสุด ${when(stats.lastSentAt)}`)}
${lastError ? row("ข้อผิดพลาดล่าสุด", esc(lastError), "bad") : ""}
</table></section>
<section><h2>ช่องทางรับภาพ</h2><table>
${
  opts.inputs().length
    ? opts
        .inputs()
        .map((i) => row(i.kind === "dicom" ? "DICOM (เครือข่าย)" : "โฟลเดอร์", `${esc(i.target)} — ${i.ok ? '<span class="ok">พร้อม</span>' : `<span class="bad">${esc(i.error ?? "ใช้ไม่ได้")}</span>`}${i.lastFileAt ? ` · ไฟล์ล่าสุด ${when(i.lastFileAt)}` : ""}`))
        .join("")
    : row("—", "ยังไม่ได้ตั้งค่า — ตั้งโฟลเดอร์หรือ DICOM ได้ที่หน้า Local Bridge ในเว็บ")
}
</table></section>
<section><h2>บันทึกการทำงานล่าสุด</h2><div class="log">${recent
      .slice(0, 50)
      .map((r) => `${when(r.at)}  ${r.level === "error" ? "✗" : r.level === "warn" ? "!" : "·"} ${esc(r.msg)}`)
      .join("\n")}</div></section>
</main></body></html>`;
    res.writeHead(200, { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" });
    res.end(html);
  });
  server.on("error", (e) => console.error(`หน้าสถานะเปิดไม่ได้: ${e.message}`));
  server.listen(STATUS_PORT, "127.0.0.1");
  return server;
}
