# ติดตั้ง dcm4chee สำหรับใช้งานจริง (Cloud / NAS)

ชุดนี้ใช้กับ dcm4chee-arc 5.36 ที่**เปิด security** (Keycloak) และ**ไม่เปิดพอร์ตใดสู่ภายนอก**

```
                 เครื่องเดียวกัน (VPS / NAS)
 คลินิก ──HTTPS──▶ DBDenté API ──token──▶ Keycloak (127.0.0.1:8880)
 (เว็บ / Bridge)        │
                        └──DICOMweb + token──▶ dcm4chee-arc (127.0.0.1:8080) ──▶ PostgreSQL / LDAP / ที่เก็บภาพ
 ผู้ดูแล DBD ──SSH tunnel──▶ หน้าเว็บ dcm4chee + Keycloak
```

- **API เป็นผู้ใช้ PACS รายเดียว:** ขอ token แบบ client credentials (client `dcm4chee-arc-rs`) ต่ออายุเอง และขอใหม่เมื่อถูกปฏิเสธ (401)
- **dcm4chee ปฏิเสธทุกคำขอที่ไม่มี token (401)** และพอร์ตผูกกับ 127.0.0.1 จึงเข้าจากอินเทอร์เน็ตไม่ได้
- **ไม่เปิด DICOM DIMSE (11112):** ภาพจากคลินิกเข้าทาง Local Bridge → API → STOW-RS
- **รหัสผ่านทุกตัวสุ่มโดย `./setup.sh init`** เก็บใน `.env` (สิทธิ์ 600 · อยู่ใน .gitignore)
- **บัญชีตัวอย่างของ dcm4chee:** `harden` เปลี่ยนรหัสผ่านของ root และลบบัญชี admin / user

## เครื่องที่ต้องใช้

- Linux (Ubuntu 24.04 หรือ NAS ที่รัน Docker ได้) + Docker Compose v2
- RAM อย่างน้อย 4 GB (ตั้ง `ARC_HEAP=2g`) · 8 GB ขึ้นไปตั้ง `4g`
- ดิสก์เก็บภาพแยกจากระบบ ขยายได้ (ภาพฟันประมาณ 1–3 MB, PANO 2–5 MB, CBCT 100–500 MB ต่อชุด)
- Firewall: เปิดเฉพาะ SSH และ HTTPS ของเว็บ DBDenté เท่านั้น **ห้ามเปิด 8080 / 8880 / 11112**

## ติดตั้ง

```bash
cd infra/pacs-cloud
./setup.sh init                 # สร้าง .env + รหัสผ่านสุ่ม → เก็บสำเนา .env ไว้ใน password manager ของทีมทันที
nano .env                       # STORAGE_PATH=/mnt/pacs-storage (ดิสก์เก็บภาพ) · ARC_HEAP ตาม RAM
docker compose up -d            # ครั้งแรกใช้เวลาราว 1–3 นาที
./setup.sh harden               # เปลี่ยนรหัส root · ลบบัญชีตัวอย่าง · เตรียมสิทธิ์ใน Keycloak
./setup.sh check                # ✓ ขอ token ได้ · ✓ ไม่มี token → 401 · ✓ มี token → 200/204
./setup.sh api-env              # ค่าที่ต้องใส่ใน apps/api/.env (มี client secret — อย่าส่งต่อทางแชต)
```

จากนั้นใส่ค่าใน `apps/api/.env` → รีสตาร์ต API → `npm run pacs:check` (ใน `apps/api`) ต้องผ่านทุกขั้น

ย้ายภาพจาก PACS เดิมเข้าเครื่องนี้ ด้วยไฟล์สำรองภาพของ DBDenté:
`DCM4CHEE_READ_ONLY=false npm run pacs-backup -- restore --all --yes`
ระบบจะข้ามภาพที่มีอยู่แล้ว จึงรันซ้ำได้

> **ลำดับสำคัญ:** รัน `harden` ก่อนให้ใครล็อกอินหน้าเว็บ dcm4chee ครั้งแรก ไม่อย่างนั้น Keycloak จะจำผู้ใช้ไว้แบบไม่มีสิทธิ์ และหน้าเว็บจะขึ้น Forbidden
> ถ้าเกิดขึ้นแล้ว ให้รัน `./setup.sh harden` อีกครั้ง (รันซ้ำได้)

## ผู้ดูแลเข้าหน้าเว็บ dcm4chee

ใช้ SSH tunnel โดยพอร์ตต้องตรงกับ `PACS_PORT` / `KC_PORT` ใน `.env` เพราะ Keycloak ผูกกับ URL `http://localhost:<KC_PORT>`

```bash
ssh -L 8080:127.0.0.1:8080 -L 8880:127.0.0.1:8880 <user>@<server>
```

- หน้าเว็บ dcm4chee: http://localhost:8080/dcm4chee-arc/ui2 → `root` / `PACS_ROOT_PASSWORD`
- Keycloak admin: http://localhost:8880/admin → `admin` / `KC_ADMIN_PASSWORD` (realm ผู้ใช้ของ PACS ชื่อ `dcm4che`)

## สำรองข้อมูลและกู้คืน

- **ภาพ:** ระบบสำรองภาพของ DBDenté ดึงภาพใหม่ผ่าน DICOMweb ทุกชั่วโมง (ดู README หลัก หัวข้อ "สำรองภาพ X-ray ใน PACS")
- **ถ้าเครื่องนี้เสียทั้งเครื่อง:** ติดตั้งชุดนี้บนเครื่องใหม่ → `restore --all` จากไฟล์สำรองภาพ ไม่ต้องใช้ฐานข้อมูลเดิมของ dcm4chee
- **`.env` ห้ามหาย:** ถ้าหาย ต้องตั้งรหัสผ่านใหม่ทุกตัว ข้อมูลภาพไม่หาย

## อัปเดตเวอร์ชัน

เปลี่ยนเวอร์ชันทั้ง 4 image ให้เป็นชุดเดียวกัน (ldap / db / arc ลงท้ายเลขชุดเดียวกัน และ keycloak ต้องมี `DCM4CHE_VERSION` ตรงกับ arc) แล้วทำตามลำดับ:

1. สำรองภาพ: `npm run pacs-backup -- now`
2. `docker compose pull && docker compose up -d`
3. `./setup.sh check`

## ทดสอบในเครื่องพัฒนา (Windows + Git Bash)

ตั้ง `PACS_PORT=8090` และ `KC_PORT=8890` ใน `.env` ไม่ให้ชนกับ `infra/dcm4chee-dev` แล้วทำตามขั้นตอนติดตั้งได้เลย
ทดสอบการยืนยันตัวตนของ API: ใส่ค่าจาก `./setup.sh api-env` เป็น env แล้วรัน `npm run test:pacs-auth` (ใน `apps/api`)

## ข้อจำกัดที่รู้อยู่

- **client `dcm4chee-arc-rs` มีสิทธิ์ root (ทำได้ทุกอย่างใน PACS):** client secret อยู่ใน `.env` ของ API เท่านั้น ระยะถัดไปควรแยก client ที่มีสิทธิ์น้อยที่สุด
- **API ต้องอยู่เครื่องเดียวกับ PACS:** ถ้าต้องแยกเครื่อง ให้เชื่อมกันด้วยเครือข่ายส่วนตัว (WireGuard / Tailscale) และยังไม่เปิดพอร์ตสู่อินเทอร์เน็ต
