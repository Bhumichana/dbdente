import crypto from "node:crypto";
import { config } from "../config.js";
import { parseMeta, renderThumbnail } from "./dicom.js";
import { PacsUnavailableError, ReadOnlyError, type ImageSource, type InstanceMeta } from "./types.js";

/** PACS บน cloud ที่ค้าง ต้องไม่ทำให้หน้าแฟ้มผู้ป่วยค้างตาม */
const TIMEOUT_MS = 8000;

/** fetch ไป PACS: ต่อไม่ติด/หมดเวลา → PacsUnavailableError (ส่วนสถานะ HTTP ผิดปกติ ผู้เรียกจัดการเอง) */
async function pacsFetch(url: string, init: RequestInit = {}, timeoutMs = TIMEOUT_MS) {
  try {
    return await fetch(url, { ...init, signal: AbortSignal.timeout(timeoutMs) });
  } catch (e) {
    throw new PacsUnavailableError(e);
  }
}

type DicomJson = Record<string, { vr: string; Value?: unknown[] }>;

const INCLUDE = ["00080020", "0008103E", "00080060", "00280010", "00280011", "00100020"].join(",");

/**
 * เชื่อม dcm4chee-arc ผ่าน DICOMweb
 *  - QIDO-RS  : ค้นหา instance ตาม PatientID
 *  - WADO-URI : ดึงไฟล์ Part 10 ทั้งไฟล์ (ใช้กับ wadouri loader ของ Cornerstone)
 *  - WADO-RS rendered : thumbnail
 *  - STOW-RS  : อัปโหลด
 * dcm4chee ต้องไม่เปิดสู่ภายนอก ทุกคำขอผ่าน API นี้ซึ่งตรวจสิทธิ์และบันทึก audit
 */
export class Dcm4cheeSource implements ImageSource {
  readonly name = "dcm4chee";
  readonly readOnly = config.dcm4chee.readOnly;
  private kcToken: { value: string; exp: number } | null = null;
  private metaCache = new Map<string, InstanceMeta>();

  private kcPending: Promise<{ value: string; exp: number }> | null = null;

  async authHeaders(): Promise<Record<string, string>> {
    const { token, kc } = config.dcm4chee;
    if (token) return { Authorization: `Bearer ${token}` };
    if (!kc.tokenUrl) return {};
    if (!this.kcToken || this.kcToken.exp < Date.now() + 30_000) {
      // หลายคำขอพร้อมกันตอน token หมดอายุ → ขอ token ใหม่ครั้งเดียว
      this.kcToken = await (this.kcPending ??= this.fetchToken().finally(() => (this.kcPending = null)));
    }
    return { Authorization: `Bearer ${this.kcToken.value}` };
  }

  private async fetchToken() {
    const { kc } = config.dcm4chee;
    const res = await pacsFetch(kc.tokenUrl, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ grant_type: "client_credentials", client_id: kc.clientId, client_secret: kc.clientSecret }),
    });
    // Keycloak ล่ม/กำลังเปิด (5xx) = PACS ใช้ไม่ได้ชั่วคราว · 400/401 = ตั้งค่าผิด (ต้องแก้ ไม่ใช่รอ)
    if (res.status >= 500) throw new PacsUnavailableError(new Error(`Keycloak ${res.status}`));
    if (!res.ok) throw new Error(`Keycloak ไม่ออก token ให้ (HTTP ${res.status}) — ตรวจ DCM4CHEE_KC_CLIENT_ID / DCM4CHEE_KC_CLIENT_SECRET`);
    const j = (await res.json()) as { access_token: string; expires_in: number };
    return { value: j.access_token, exp: Date.now() + j.expires_in * 1000 };
  }

  /**
   * fetch ไป PACS พร้อม token · ได้ 401 (token ถูกยกเลิก เช่น Keycloak รีสตาร์ต/เปลี่ยนกุญแจ) → ขอ token ใหม่แล้วลองอีก 1 ครั้ง
   * body ต้องส่งซ้ำได้ (Buffer/string) ถ้าจะใช้กับ POST
   */
  async authFetch(url: string, init: RequestInit = {}, timeoutMs = TIMEOUT_MS) {
    const go = async () => pacsFetch(url, { ...init, headers: { ...(init.headers as Record<string, string>), ...(await this.authHeaders()) } }, timeoutMs);
    let res = await go();
    if (res.status === 401 && config.dcm4chee.kc.tokenUrl) {
      await res.body?.cancel();
      this.kcToken = null;
      res = await go();
    }
    return res;
  }

  private async get(url: string, accept: string) {
    const res = await this.authFetch(url, { headers: { Accept: accept } });
    if (!res.ok && res.status !== 204) throw new Error(`dcm4chee ${res.status} ${url}`);
    return res;
  }

  private toMeta(o: DicomJson): InstanceMeta {
    const v = (tag: string) => (o[tag]?.Value?.[0] ?? "") as string | number;
    return {
      studyInstanceUid: String(v("0020000D")),
      seriesInstanceUid: String(v("0020000E")),
      sopInstanceUid: String(v("00080018")),
      patientId: String(v("00100020")),
      modality: String(v("00080060")),
      studyDate: String(v("00080020")),
      seriesDescription: String(v("0008103E")),
      rows: Number(v("00280010")) || 0,
      columns: Number(v("00280011")) || 0,
    };
  }

  private async qido(params: Record<string, string>) {
    const qs = new URLSearchParams({ ...params, includefield: INCLUDE });
    const res = await this.get(`${config.dcm4chee.rsUrl}/instances?${qs}`, "application/dicom+json");
    if (res.status === 204) return [];
    const list = ((await res.json()) as DicomJson[]).map((o) => this.toMeta(o));
    for (const m of list) this.metaCache.set(m.sopInstanceUid, m);
    return list;
  }

  listByPatient(pid: string) {
    return this.qido({ PatientID: pid });
  }

  async find(sop: string) {
    return this.metaCache.get(sop) ?? (await this.qido({ SOPInstanceUID: sop }))[0] ?? null;
  }

  async retrieve(m: InstanceMeta) {
    const qs = new URLSearchParams({
      requestType: "WADO",
      studyUID: m.studyInstanceUid,
      seriesUID: m.seriesInstanceUid,
      objectUID: m.sopInstanceUid,
      contentType: "application/dicom",
      transferSyntax: "*",
    });
    const res = await this.get(`${config.dcm4chee.wadoUrl}?${qs}`, "application/dicom");
    return Buffer.from(await res.arrayBuffer());
  }

  async thumbnail(m: InstanceMeta) {
    try {
      const { rsUrl } = config.dcm4chee;
      const url = `${rsUrl}/studies/${m.studyInstanceUid}/series/${m.seriesInstanceUid}/instances/${m.sopInstanceUid}/rendered?viewport=256,256`;
      const res = await this.get(url, "image/jpeg");
      return { contentType: "image/jpeg", body: Buffer.from(await res.arrayBuffer()) };
    } catch {
      const png = renderThumbnail(await this.retrieve(m));
      return png ? { contentType: "image/png", body: png } : null;
    }
  }

  async store(buf: Buffer) {
    if (this.readOnly) throw new ReadOnlyError();
    const meta = parseMeta(buf);
    const boundary = `dbdente-${crypto.randomUUID()}`;
    const body = Buffer.concat([
      Buffer.from(`--${boundary}\r\nContent-Type: application/dicom\r\n\r\n`),
      buf,
      Buffer.from(`\r\n--${boundary}--\r\n`),
    ]);
    const res = await this.authFetch(`${config.dcm4chee.rsUrl}/studies`, {
      method: "POST",
      headers: {
        "Content-Type": `multipart/related; type="application/dicom"; boundary=${boundary}`,
        Accept: "application/dicom+json",
      },
      body,
    }, 60_000); // อัปโหลดไฟล์ใหญ่ (PANO/CBCT) ให้เวลานานกว่าการค้นหา
    if (!res.ok) throw new Error(`STOW-RS failed ${res.status}: ${await res.text()}`);
    this.metaCache.set(meta.sopInstanceUid, meta);
    return meta;
  }
}
