/**
 * Cloud Storage แบบ S3 (Cloudflare R2 / Wasabi / AWS S3 / Backblaze B2 / MinIO)
 * ใช้ path-style URL: {endpoint}/{bucket}/{key} · ลงชื่อคำขอด้วย AWS SigV4 (aws4fetch)
 * ชื่อ (name) ทุกฟังก์ชัน = ส่วนต่อจาก BACKUP_S3_PREFIX เช่น "dbdente-2026...dbk" หรือ "pacs/objects/ab/abcd...dpk"
 */
import fs from "node:fs";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { AwsClient } from "aws4fetch";
import { config } from "../config.js";

export interface RemoteObject {
  key: string;
  size: number;
  lastModified: string;
}

const s3cfg = () => config.backup.s3;
export const s3Configured = () => Boolean(s3cfg().endpoint && s3cfg().bucket && s3cfg().accessKey && s3cfg().secretKey);

let client: AwsClient | undefined;
function aws() {
  const c = s3cfg();
  client ??= new AwsClient({ accessKeyId: c.accessKey, secretAccessKey: c.secretKey, region: c.region, service: "s3" });
  return client;
}

const url = (key = "", query = "") => `${s3cfg().endpoint.replace(/\/+$/, "")}/${encodeURIComponent(s3cfg().bucket)}${key ? `/${key.split("/").map(encodeURIComponent).join("/")}` : ""}${query}`;
export const remoteKey = (name: string) => `${s3cfg().prefix}${name}`;

async function check(res: Response, what: string) {
  if (res.ok) return res;
  const body = await res.text().catch(() => "");
  const code = body.match(/<Code>([^<]+)<\/Code>/)?.[1];
  throw new Error(`${what}: HTTP ${res.status}${code ? ` ${code}` : ""}`);
}

/** อัปโหลดแบบ stream จากดิสก์ (ไฟล์ใหญ่อย่าง CBCT ไม่ต้องโหลดเข้าหน่วยความจำ) */
export async function putFile(file: string, name: string) {
  const size = (await fs.promises.stat(file)).size;
  const res = await aws().fetch(url(remoteKey(name)), {
    method: "PUT",
    body: Readable.toWeb(fs.createReadStream(file)) as ReadableStream,
    headers: { "Content-Type": "application/octet-stream", "Content-Length": String(size), "X-Amz-Content-Sha256": "UNSIGNED-PAYLOAD" },
    signal: AbortSignal.timeout(30 * 60_000),
    duplex: "half",
  } as RequestInit);
  await check(res, `อัปโหลด ${name}`);
}

export async function getFile(name: string, dest: string) {
  const res = await check(await aws().fetch(url(remoteKey(name)), { signal: AbortSignal.timeout(30 * 60_000) }), `ดาวน์โหลด ${name}`);
  await pipeline(Readable.fromWeb(res.body as never), fs.createWriteStream(dest));
}

/** อ่านเฉพาะช่วงต้นไฟล์ (หัวไฟล์สำรองภาพ) */
export async function getRange(name: string, start: number, end: number) {
  const res = await check(await aws().fetch(url(remoteKey(name)), { headers: { Range: `bytes=${start}-${end}` }, signal: AbortSignal.timeout(60_000) }), `อ่าน ${name}`);
  return Buffer.from(await res.arrayBuffer());
}

export async function deleteObject(name: string) {
  await check(await aws().fetch(url(remoteKey(name)), { method: "DELETE" }), `ลบ ${name}`);
}

/**
 * รายการไฟล์ใต้ prefix + sub · flat = true → เฉพาะไฟล์ชั้นบนสุด (ไม่ลงโฟลเดอร์ย่อย เช่น pacs/)
 * key ที่คืน = ชื่อเต็มใน bucket
 */
export async function listObjects(sub = "", flat = false): Promise<RemoteObject[]> {
  const out: RemoteObject[] = [];
  let token = "";
  for (;;) {
    const q = `?list-type=2&prefix=${encodeURIComponent(s3cfg().prefix + sub)}${flat ? "&delimiter=%2F" : ""}${token ? `&continuation-token=${encodeURIComponent(token)}` : ""}`;
    const xml = await (await check(await aws().fetch(url("", q), { signal: AbortSignal.timeout(60_000) }), "รายการไฟล์ใน Cloud")).text();
    for (const m of xml.matchAll(/<Contents>([\s\S]*?)<\/Contents>/g)) {
      const tag = (t: string) => m[1].match(new RegExp(`<${t}>([^<]*)</${t}>`))?.[1] ?? "";
      out.push({ key: tag("Key").replace(/&amp;/g, "&"), size: Number(tag("Size")), lastModified: tag("LastModified") });
    }
    const next = xml.match(/<NextContinuationToken>([^<]+)<\/NextContinuationToken>/)?.[1];
    if (!next || !/<IsTruncated>true<\/IsTruncated>/.test(xml)) return out;
    token = next;
  }
}
