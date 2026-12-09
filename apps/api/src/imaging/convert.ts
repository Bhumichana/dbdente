/**
 * แปลงไฟล์ภาพ (JPG / PNG / TIFF) จากเครื่อง X-ray รุ่นที่ export DICOM ไม่ได้ → DICOM Secondary Capture
 * - ภาพขาวดำ (รวม RGB ที่ R=G=B) → MONOCHROME2 8 หรือ 16 บิต · ภาพสี (เช่น กล้องในปาก) → RGB 8 บิต
 * - เก็บแบบไม่บีบอัด (Explicit VR Little Endian) ให้ thumbnail/viewer อ่านได้ทุกตัว
 * - ไม่มีขนาดพิกเซลจริง (Pixel Spacing) → วัดระยะ mm ในภาพที่แปลงมาจะไม่แม่นยำ
 */
import crypto from "node:crypto";
import dcmjs from "dcmjs";
import jpeg from "jpeg-js";
import { PNG } from "pngjs";
import UTIF from "utif";

export type FileKind = "dicom" | "jpeg" | "png" | "tiff" | "unknown";

/** ดูชนิดไฟล์จากเนื้อไฟล์ (ไม่เชื่อนามสกุล) */
export function detectKind(buf: Buffer): FileKind {
  if (buf.length > 132 && buf.toString("latin1", 128, 132) === "DICM") return "dicom";
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return "jpeg";
  if (buf.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return "png";
  const tiff = buf.toString("latin1", 0, 4);
  if (tiff === "II*\0" || tiff === "MM\0*") return "tiff";
  return "unknown";
}

interface Pixels {
  rows: number;
  cols: number;
  /** 1 = ขาวดำ · 3 = RGB */
  samples: 1 | 3;
  bits: 8 | 16;
  data: Uint8Array | Uint16Array;
}

/** RGBA 8 บิต → ขาวดำถ้าทุกพิกเซล R=G=B ไม่งั้นเก็บเป็น RGB */
function fromRgba(rgba: Uint8Array, cols: number, rows: number): Pixels {
  const n = cols * rows;
  let gray = true;
  for (let i = 0; i < n && gray; i++) {
    const o = i * 4;
    if (rgba[o] !== rgba[o + 1] || rgba[o] !== rgba[o + 2]) gray = false;
  }
  if (gray) {
    const data = new Uint8Array(n);
    for (let i = 0; i < n; i++) data[i] = rgba[i * 4];
    return { rows, cols, samples: 1, bits: 8, data };
  }
  const data = new Uint8Array(n * 3);
  for (let i = 0; i < n; i++) {
    data[i * 3] = rgba[i * 4];
    data[i * 3 + 1] = rgba[i * 4 + 1];
    data[i * 3 + 2] = rgba[i * 4 + 2];
  }
  return { rows, cols, samples: 3, bits: 8, data };
}

const MAX_PIXELS = 80_000_000; // กันไฟล์ผิดปกติกินหน่วยความจำ

export function decodeImage(buf: Buffer, kind: FileKind): Pixels {
  if (kind === "jpeg") {
    const img = jpeg.decode(buf, { useTArray: true, formatAsRGBA: true, maxResolutionInMP: MAX_PIXELS / 1e6, maxMemoryUsageInMB: 1024 });
    return fromRgba(img.data, img.width, img.height);
  }
  if (kind === "png") {
    const png = PNG.sync.read(buf, { skipRescale: true });
    // PNG 16 บิตขาวดำ (ภาพ X-ray ส่วนใหญ่): pngjs คืนค่าเป็น RGBA 16 บิตต่อช่อง
    if (png.depth === 16 && (png.colorType === 0 || png.colorType === 4)) {
      const n = png.width * png.height;
      const src = png.data as unknown as Uint16Array;
      const data = new Uint16Array(n);
      for (let i = 0; i < n; i++) data[i] = src[i * 4];
      return { rows: png.height, cols: png.width, samples: 1, bits: 16, data };
    }
    return fromRgba(new Uint8Array(png.data.buffer, png.data.byteOffset, png.data.length), png.width, png.height);
  }
  if (kind === "tiff") {
    const ab = buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength) as ArrayBuffer;
    const ifd = UTIF.decode(ab)[0];
    if (!ifd) throw new Error("อ่านไฟล์ TIFF ไม่ได้");
    UTIF.decodeImage(ab, ifd);
    const bps = (ifd.t258 as number[] | undefined)?.[0] ?? 8;
    const spp = (ifd.t277 as number[] | undefined)?.[0] ?? 1;
    const photometric = (ifd.t262 as number[] | undefined)?.[0] ?? 1;
    if (ifd.width * ifd.height > MAX_PIXELS) throw new Error("ภาพใหญ่เกินกำหนด");
    if (bps === 16 && spp === 1) {
      // UTIF แปลงเป็น little-endian แล้ว · photometric 0 = ค่าน้อยคือสีขาว → กลับค่า
      const n = ifd.width * ifd.height;
      const src = new Uint16Array(ifd.data.buffer, ifd.data.byteOffset, n);
      const data = photometric === 0 ? Uint16Array.from(src, (v) => 65535 - v) : Uint16Array.from(src);
      return { rows: ifd.height, cols: ifd.width, samples: 1, bits: 16, data };
    }
    return fromRgba(UTIF.toRGBA8(ifd), ifd.width, ifd.height);
  }
  throw new Error("ไม่ใช่ไฟล์ภาพที่รองรับ (รองรับ DICOM, JPG, PNG, TIFF)");
}

/** UID แบบ 2.25.<เลขฐาน 10 ของ 128 บิต> — คงที่ถ้า key เดิม */
export const uidFrom = (key: string) => `2.25.${BigInt("0x" + crypto.createHash("sha256").update(key).digest("hex").slice(0, 32)).toString()}`;
const SC_SOP_CLASS = "1.2.840.10008.5.1.4.1.1.7";
const EXPLICIT_LE = "1.2.840.10008.1.2.1";

export interface CaptureInfo {
  /** ใช้สร้าง UID ที่คงที่ (ส่งไฟล์เดิมซ้ำได้ภาพเดิม ไม่เกิดภาพซ้ำใน PACS) */
  sha256: string;
  /** ภาพวันเดียวกันของผู้ป่วยคนเดียวกันจากเครื่องเดียวกัน = study เดียวกัน */
  studyKey: string;
  modality: string;
  description: string;
  /** วันเวลาที่ได้รับไฟล์ */
  at: Date;
}

const da = (d: Date) => d.toLocaleDateString("sv-SE", { timeZone: "Asia/Bangkok" }).replaceAll("-", "");
const tm = (d: Date) => d.toLocaleTimeString("en-GB", { timeZone: "Asia/Bangkok", hour12: false }).replaceAll(":", "");

/** ห่อพิกเซลเป็นไฟล์ DICOM Part 10 (ข้อมูลผู้ป่วยใส่ทีหลังด้วย assignPatient) */
export function imageToDicom(buf: Buffer, kind: FileKind, info: CaptureInfo): Buffer {
  const px = decodeImage(buf, kind);
  const sop = uidFrom(`sop:${info.sha256}`);
  const study = uidFrom(`study:${info.studyKey}`);
  const series = uidFrom(`series:${info.studyKey}:${info.modality}`);
  const meta = {
    "00020001": { vr: "OB", Value: [new Uint8Array([0, 1]).buffer] },
    "00020002": { vr: "UI", Value: [SC_SOP_CLASS] },
    "00020003": { vr: "UI", Value: [sop] },
    "00020010": { vr: "UI", Value: [EXPLICIT_LE] },
    "00020012": { vr: "UI", Value: ["2.25.1"] },
    "00020013": { vr: "SH", Value: ["DBDENTE_BRIDGE"] },
  };
  const dict = new dcmjs.data.DicomDict(meta);
  const pixelBytes = px.bits === 16 ? new Uint8Array(px.data.buffer, px.data.byteOffset, px.data.byteLength) : px.data;
  const bytes = pixelBytes.byteLength % 2 ? Uint8Array.from([...pixelBytes, 0]) : pixelBytes; // ความยาวต้องเป็นเลขคู่
  dict.dict = {
    "00080005": { vr: "CS", Value: ["ISO_IR 192"] },
    "00080016": { vr: "UI", Value: [SC_SOP_CLASS] },
    "00080018": { vr: "UI", Value: [sop] },
    "00080020": { vr: "DA", Value: [da(info.at)] },
    "00080030": { vr: "TM", Value: [tm(info.at)] },
    "00080023": { vr: "DA", Value: [da(info.at)] },
    "00080033": { vr: "TM", Value: [tm(info.at)] },
    "00080060": { vr: "CS", Value: [info.modality] },
    "00080064": { vr: "CS", Value: ["WSD"] }, // Conversion Type: Workstation
    "00080070": { vr: "LO", Value: ["DBDenté Local Bridge"] },
    "0008103E": { vr: "LO", Value: [info.description.slice(0, 64)] },
    "00100010": { vr: "PN", Value: [{ Alphabetic: "" }] },
    "00100020": { vr: "LO", Value: [""] },
    "0020000D": { vr: "UI", Value: [study] },
    "0020000E": { vr: "UI", Value: [series] },
    "00200010": { vr: "SH", Value: [""] },
    "00200011": { vr: "IS", Value: [1] },
    "00200013": { vr: "IS", Value: [1] },
    "00280002": { vr: "US", Value: [px.samples] },
    "00280004": { vr: "CS", Value: [px.samples === 3 ? "RGB" : "MONOCHROME2"] },
    ...(px.samples === 3 ? { "00280006": { vr: "US", Value: [0] } } : {}),
    "00280010": { vr: "US", Value: [px.rows] },
    "00280011": { vr: "US", Value: [px.cols] },
    "00280100": { vr: "US", Value: [px.bits] },
    "00280101": { vr: "US", Value: [px.bits] },
    "00280102": { vr: "US", Value: [px.bits - 1] },
    "00280103": { vr: "US", Value: [0] },
    "7FE00010": { vr: px.bits === 16 ? "OW" : "OB", Value: [bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength)] },
  };
  return Buffer.from(dict.write());
}
