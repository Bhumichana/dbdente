/**
 * รูปแบบไฟล์สำรอง (.dbk)
 *   [8]  "DBDBAK1\0"
 *   [8]  key id = 8 ไบต์แรกของ SHA-256(กุญแจ) — รู้ทันทีถ้าใช้กุญแจผิด
 *   [12] IV
 *   [..] AES-256-GCM( gzip( tar ) )
 *   [16] auth tag — ไฟล์ถูกแก้/เสียแม้แต่ไบต์เดียว ถอดรหัสจะล้มเหลว
 * ข้างใน tar: manifest.json (ก่อนเสมอ) · db/<ตาราง>.jsonl · files/<path>
 * ถอดรหัสเป็น .tar.gz ให้คนเปิดดูได้ด้วย: npm run backup -- decrypt <ไฟล์>
 */
import crypto from "node:crypto";
import fs from "node:fs";
import { PassThrough, Readable, Transform } from "node:stream";
import { pipeline } from "node:stream/promises";
import zlib from "node:zlib";

const MAGIC = Buffer.from("DBDBAK1\0", "latin1");
const HEADER = MAGIC.length + 8 + 12;
const TAG = 16;

export const keyId = (key: Buffer) => crypto.createHash("sha256").update(key).digest().subarray(0, 8);

// ---------- tar (ustar) ----------
export type Entry = { name: string; size: number; body: () => AsyncIterable<Buffer> | Iterable<Buffer> };

function header(name: string, size: number, mtime: number) {
  const h = Buffer.alloc(512);
  let prefix = "";
  let base = name;
  if (Buffer.byteLength(name) > 100) {
    const cut = name.lastIndexOf("/", 154);
    prefix = name.slice(0, cut);
    base = name.slice(cut + 1);
    if (Buffer.byteLength(base) > 100 || Buffer.byteLength(prefix) > 155) throw new Error(`ชื่อไฟล์ยาวเกิน: ${name}`);
  }
  const oct = (n: number, len: number) => n.toString(8).padStart(len - 1, "0") + "\0";
  h.write(base, 0, 100, "utf8");
  h.write(oct(0o644, 8), 100, "latin1");
  h.write(oct(0, 8), 108, "latin1");
  h.write(oct(0, 8), 116, "latin1");
  h.write(oct(size, 12), 124, "latin1");
  h.write(oct(Math.floor(mtime / 1000), 12), 136, "latin1");
  h.write("        ", 148, "latin1");
  h.write("0", 156, "latin1");
  h.write("ustar\0" + "00", 257, "latin1");
  h.write(prefix, 345, 155, "utf8");
  let sum = 0;
  for (const b of h) sum += b;
  h.write(sum.toString(8).padStart(6, "0") + "\0 ", 148, "latin1");
  return h;
}

async function* tar(entries: AsyncIterable<Entry> | Iterable<Entry>) {
  const now = Date.now();
  for await (const e of entries) {
    yield header(e.name, e.size, now);
    let n = 0;
    for await (const chunk of e.body()) {
      n += chunk.length;
      yield chunk;
    }
    if (n !== e.size) throw new Error(`ขนาดไฟล์ ${e.name} เปลี่ยนระหว่างสำรอง (${e.size} → ${n})`);
    if (n % 512) yield Buffer.alloc(512 - (n % 512));
  }
  yield Buffer.alloc(1024);
}

/** อ่าน tar ทีละไฟล์ (body เป็น Buffer — ไฟล์ในชุดสำรองไม่ใหญ่) */
export async function* untar(src: AsyncIterable<Buffer>): AsyncGenerator<{ name: string; body: Buffer }> {
  let buf = Buffer.alloc(0);
  const it = src[Symbol.asyncIterator]();
  const need = async (n: number) => {
    while (buf.length < n) {
      const r = await it.next();
      if (r.done) throw new Error("ไฟล์สำรองไม่สมบูรณ์ (tar ขาด)");
      buf = Buffer.concat([buf, r.value]);
    }
  };
  for (;;) {
    await need(512);
    const h = buf.subarray(0, 512);
    if (h.every((b) => b === 0)) return;
    const str = (o: number, l: number) => h.toString("utf8", o, o + l).replace(/\0.*$/s, "");
    const prefix = str(345, 155);
    const name = prefix ? `${prefix}/${str(0, 100)}` : str(0, 100);
    const size = parseInt(str(124, 12).trim() || "0", 8);
    const padded = Math.ceil(size / 512) * 512;
    await need(512 + padded);
    const body = Buffer.from(buf.subarray(512, 512 + size));
    buf = buf.subarray(512 + padded);
    yield { name, body };
  }
}

// ---------- เขียน / อ่านไฟล์สำรอง ----------

export async function writeArchive(file: string, key: Buffer, entries: Entry[]) {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv("aes-256-gcm", key, iv);
  const out = fs.createWriteStream(file);
  out.write(Buffer.concat([MAGIC, keyId(key), iv]));
  await pipeline(Readable.from(tar(entries)), zlib.createGzip({ level: 6 }), cipher, out, { end: false });
  await new Promise<void>((resolve, reject) => out.end(cipher.getAuthTag(), () => resolve()).on("error", reject));
}

/** ตรวจหัวไฟล์ + ตั้ง auth tag แล้วคืน stream ของ tar ที่ถอดรหัสแล้ว (tag ผิด → error ตอนอ่านจบ) */
export async function openArchive(file: string, key: Buffer) {
  const size = (await fs.promises.stat(file)).size;
  if (size < HEADER + TAG) throw new Error("ไฟล์สำรองเสียหรือไม่ครบ");
  const fh = await fs.promises.open(file, "r");
  const head = Buffer.alloc(HEADER);
  const tag = Buffer.alloc(TAG);
  await fh.read(head, 0, HEADER, 0);
  await fh.read(tag, 0, TAG, size - TAG);
  await fh.close();
  if (!head.subarray(0, MAGIC.length).equals(MAGIC)) throw new Error("ไม่ใช่ไฟล์สำรอง DBDenté");
  if (!head.subarray(MAGIC.length, MAGIC.length + 8).equals(keyId(key))) throw new Error("กุญแจไม่ตรงกับไฟล์สำรองนี้ (BACKUP_KEY ผิด)");
  const decipher = crypto.createDecipheriv("aes-256-gcm", key, head.subarray(MAGIC.length + 8));
  decipher.setAuthTag(tag);
  const body = fs.createReadStream(file, { start: HEADER, end: size - TAG - 1 });
  // pipeline ส่ง error ทุกขั้น (รวม auth tag ไม่ผ่านตอนจบ) ไปที่ stream ที่คืนให้ผู้เรียก — .pipe() ธรรมดาจะทำ process ล่ม
  const out = new PassThrough();
  pipeline(body, decipher, zlib.createGunzip(), out).catch((e: Error) => out.destroy(e));
  return out;
}

/** ถอดรหัสทั้งไฟล์ (ตรวจความสมบูรณ์ครบ) → .tar.gz */
export async function decryptTo(file: string, key: Buffer, out: string) {
  const tarStream = await openArchive(file, key);
  await pipeline(tarStream, zlib.createGzip(), fs.createWriteStream(out));
}

/** ตรวจความสมบูรณ์โดยไม่เขียนอะไร */
export async function checkIntegrity(file: string, key: Buffer) {
  const s = await openArchive(file, key);
  await pipeline(
    s,
    new Transform({
      transform(_c, _e, cb) {
        cb();
      },
    }),
  );
}
