/**
 * Cloud Storage แบบ S3 (Cloudflare R2 / Wasabi / AWS S3 / Backblaze B2 / MinIO)
 * ใช้ path-style URL: {endpoint}/{bucket}/{key} · ลงชื่อคำขอด้วย AWS SigV4 (aws4fetch)
 */
import fs from "node:fs";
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

export async function putFile(file: string, name: string) {
  const body = await fs.promises.readFile(file);
  const res = await aws().fetch(url(remoteKey(name)), {
    method: "PUT",
    body,
    headers: { "Content-Type": "application/octet-stream" },
    signal: AbortSignal.timeout(30 * 60_000),
  });
  await check(res, `อัปโหลด ${name}`);
}

export async function getFile(name: string, dest: string) {
  const res = await check(await aws().fetch(url(remoteKey(name)), { signal: AbortSignal.timeout(30 * 60_000) }), `ดาวน์โหลด ${name}`);
  await fs.promises.writeFile(dest, Buffer.from(await res.arrayBuffer()));
}

export async function deleteObject(name: string) {
  await check(await aws().fetch(url(remoteKey(name)), { method: "DELETE" }), `ลบ ${name}`);
}

export async function listObjects(): Promise<RemoteObject[]> {
  const out: RemoteObject[] = [];
  let token = "";
  for (;;) {
    const q = `?list-type=2&prefix=${encodeURIComponent(s3cfg().prefix)}${token ? `&continuation-token=${encodeURIComponent(token)}` : ""}`;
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
