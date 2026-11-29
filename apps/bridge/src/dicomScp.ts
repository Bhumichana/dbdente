/**
 * รับ DICOM ทางเครือข่าย (C-STORE SCP) — ตั้งปลายทางในเครื่อง Panoramic/CBCT เป็น:
 *   AE Title = ตามที่ตั้งในหน้าเว็บ (ค่าเริ่มต้น DBDENTE) · IP = เครื่องที่ติดตั้ง Bridge · Port = 11112
 * รับทุก Storage SOP Class และทุก Transfer Syntax ตามที่เครื่องส่งมา (เก็บตามต้นฉบับ ไม่แปลง)
 * เขียนลงดิสก์ระหว่างรับ (ไม่ค้างในหน่วยความจำ — ภาพ CBCT ใหญ่ได้)
 */
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import type { Writable } from "node:stream";
import dimse from "dcmjs-dimse";
import { dirs, type RemoteConfig } from "./home.js";
import { log } from "./log.js";
import { enqueue } from "./queue.js";

const { Server, Scp, Dataset } = dimse;
const { CEchoResponse, CStoreResponse } = dimse.responses;
const { PresentationContextResult, RejectResult, RejectSource, RejectReason, Status, SopClass } = dimse.constants;
type Association = InstanceType<typeof dimse.association.Association>;
type PresentationContext = InstanceType<typeof dimse.association.PresentationContext>;
type CStoreRequest = InstanceType<typeof dimse.requests.CStoreRequest>;
type CEchoRequest = InstanceType<typeof dimse.requests.CEchoRequest>;
dimse.log.setLevel("error");

const IMPL_UID = "2.25.214749631620744391836915125196419391385";
const IMPL_VERSION = "DBDENTE_BRIDGE";

export interface DicomStatus {
  kind: "dicom";
  target: string;
  ok: boolean;
  error?: string;
  lastFileAt?: string;
}

let current: RemoteConfig["dicom"] | undefined;
let server: InstanceType<typeof Server> | undefined;
const st: DicomStatus = { kind: "dicom", target: "", ok: false };
export const dicomStatus = (): DicomStatus[] => (current?.enabled ? [st] : []);

// ---------- เขียน Part 10 header เอง (preamble + DICM + กลุ่ม 0002) แล้วต่อด้วย dataset ที่รับมา ----------
function el(group: number, elem: number, vr: string, value: Buffer) {
  const head = Buffer.alloc(vr === "OB" ? 12 : 8);
  head.writeUInt16LE(group, 0);
  head.writeUInt16LE(elem, 2);
  head.write(vr, 4, "latin1");
  if (vr === "OB") head.writeUInt32LE(value.length, 8);
  else head.writeUInt16LE(value.length, 6);
  return Buffer.concat([head, value]);
}
const ui = (s: string) => {
  const b = Buffer.from(s, "latin1");
  return b.length % 2 ? Buffer.concat([b, Buffer.from([0])]) : b;
};
const sh = (s: string) => (s.length % 2 ? Buffer.from(s + " ", "latin1") : Buffer.from(s, "latin1"));

function part10Header(sopClass: string, sopInstance: string, ts: string) {
  const body = Buffer.concat([
    el(2, 0x0001, "OB", Buffer.from([0, 1])),
    el(2, 0x0002, "UI", ui(sopClass)),
    el(2, 0x0003, "UI", ui(sopInstance)),
    el(2, 0x0010, "UI", ui(ts)),
    el(2, 0x0012, "UI", ui(IMPL_UID)),
    el(2, 0x0013, "SH", sh(IMPL_VERSION)),
  ]);
  const len = Buffer.alloc(4);
  len.writeUInt32LE(body.length);
  return Buffer.concat([Buffer.alloc(128), Buffer.from("DICM", "latin1"), el(2, 0x0000, "UL", len), body]);
}

const STORAGE_PREFIX = "1.2.840.10008.5.1.4.1.1.";

class BridgeScp extends Scp {
  private files = new Map<string, string>();
  private callingAe = "?";

  associationRequested(association: Association) {
    this.callingAe = association.getCallingAeTitle().trim();
    if (current && association.getCalledAeTitle().trim().toUpperCase() !== current.aeTitle) {
      log.warn(`ปฏิเสธการเชื่อมต่อ DICOM: AE ปลายทาง "${association.getCalledAeTitle()}" ไม่ตรงกับ ${current.aeTitle} (จาก ${association.getCallingAeTitle()})`);
      return this.sendAssociationReject(RejectResult.Permanent, RejectSource.ServiceUser, RejectReason.CalledAeNotRecognized);
    }
    for (const { context } of association.getPresentationContexts()) {
      const as = context.getAbstractSyntaxUid();
      const tss = context.getTransferSyntaxUids();
      if (as === SopClass.Verification || as.startsWith(STORAGE_PREFIX)) context.setResult(PresentationContextResult.Accept, tss[0]);
      else context.setResult(PresentationContextResult.RejectAbstractSyntaxNotSupported);
    }
    this.sendAssociationAccept();
  }

  createStoreWritableStream(ctx: PresentationContext, request: CStoreRequest): Writable {
    const tmp = path.join(dirs.tmp, `scp-${crypto.randomBytes(6).toString("hex")}.dcm`);
    const ws = fs.createWriteStream(tmp);
    ws.write(part10Header(request.getAffectedSopClassUid(), request.getAffectedSopInstanceUid(), ctx.getAcceptedTransferSyntaxUid() ?? "1.2.840.10008.1.2"));
    this.files.set(request.getAffectedSopInstanceUid(), tmp);
    return ws;
  }

  createDatasetFromStoreWritableStream(writable: Writable, _ctx: PresentationContext, callback: (d: InstanceType<typeof Dataset>) => void) {
    writable.on("finish", () => callback(new Dataset()));
    writable.end();
  }

  cEchoRequest(request: CEchoRequest, callback: (r: InstanceType<typeof CEchoResponse>) => void) {
    const r = CEchoResponse.fromRequest(request);
    r.setStatus(Status.Success);
    callback(r);
  }

  cStoreRequest(request: CStoreRequest, callback: (r: InstanceType<typeof CStoreResponse>) => void) {
    const sop = request.getAffectedSopInstanceUid();
    const tmp = this.files.get(sop);
    this.files.delete(sop);
    const r = CStoreResponse.fromRequest(request);
    if (!tmp) {
      r.setStatus(Status.ProcessingFailure);
      return callback(r);
    }
    enqueue(tmp, { fileName: `${sop}.dcm`, source: "dicom", modality: "OT", origin: `DICOM ${this.callingAe}`, move: true })
      .then(() => {
        st.lastFileAt = new Date().toISOString();
        r.setStatus(Status.Success);
        callback(r);
      })
      .catch((e) => {
        log.error(`เก็บไฟล์ DICOM ${sop} ไม่ได้: ${(e as Error).message}`);
        r.setStatus(Status.ProcessingFailure);
        callback(r);
      });
  }

  associationReleaseRequested() {
    this.sendAssociationReleaseResponse();
  }
}

/** เปิด/ปิด/เปลี่ยนพอร์ตตามการตั้งค่าจากเซิร์ฟเวอร์ */
export function configureDicom(next: RemoteConfig["dicom"]) {
  const same = current && current.enabled === next.enabled && current.port === next.port && current.aeTitle === next.aeTitle;
  current = next;
  if (same) return;
  if (server) {
    server.close();
    server = undefined;
  }
  st.target = `${next.aeTitle} @ port ${next.port}`;
  if (!next.enabled) return;
  const s = new Server(BridgeScp);
  s.on("networkError", (e: Error & { code?: string }) => {
    const msg = e.code === "EADDRINUSE" ? `พอร์ต ${next.port} ถูกโปรแกรมอื่นใช้อยู่` : e.message;
    if (st.ok || st.error !== msg) log.error(`รับ DICOM ไม่ได้: ${msg}`);
    Object.assign(st, { ok: false, error: msg });
  });
  try {
    s.listen(next.port);
    server = s;
    Object.assign(st, { ok: true, error: undefined });
    log.info(`รับ DICOM ที่ AE Title ${next.aeTitle} พอร์ต ${next.port}`);
  } catch (e) {
    Object.assign(st, { ok: false, error: (e as Error).message });
    log.error(`เปิดพอร์ต DICOM ${next.port} ไม่ได้: ${(e as Error).message}`);
  }
}
