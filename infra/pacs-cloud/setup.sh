#!/usr/bin/env bash
# ตั้งค่า dcm4chee สำหรับใช้งานจริง (รันในโฟลเดอร์นี้บนเครื่อง Cloud / NAS)
#   ./setup.sh init      สร้าง .env พร้อมรหัสผ่านสุ่มทุกตัว (ครั้งแรกเท่านั้น — มีอยู่แล้วจะไม่ทับ)
#   ./setup.sh harden    หลัง docker compose up ครั้งแรก: เปลี่ยนรหัสผ่านผู้ดูแล dcm4chee (root) และลบบัญชีตัวอย่าง admin/user
#   ./setup.sh check     ตรวจว่าขอ token ได้ และ DICOMweb ปฏิเสธคำขอที่ไม่มี token
#   ./setup.sh api-env   พิมพ์ค่าที่ต้องใส่ใน apps/api/.env ของ DBDenté
set -euo pipefail
cd "$(dirname "$0")"

rand() { head -c 32 /dev/urandom | base64 | tr -dc 'A-Za-z0-9' | head -c "${1:-32}"; }
env_get() { grep -E "^$1=" .env | head -1 | cut -d= -f2-; }
BASE_DN="dc=dcm4che,dc=org"

# รอจน Keycloak ออก token ได้จริง (ตอนเพิ่งเปิดจะตอบ 503 อยู่ราว 10–30 วินาที)
wait_kc() {
  local url="http://localhost:$(env_get KC_PORT)/realms/dcm4che/protocol/openid-connect/token" i
  for i in $(seq 1 60); do
    [ "$(curl -s -o /dev/null -w '%{http_code}' -d grant_type=client_credentials -d client_id=dcm4chee-arc-rs --data-urlencode "client_secret=$(env_get RS_CLIENT_SECRET)" "$url")" = 200 ] && return 0
    sleep 3
  done
  echo "✗ Keycloak ไม่พร้อมภายใน 3 นาที — ดู docker compose logs keycloak"; return 1
}

kc_sync() {
  # MSYS_NO_PATHCONV: Git Bash บน Windows (ทดสอบในเครื่อง) ไม่ให้แปลง path ที่ส่งเข้า container
  local K="env MSYS_NO_PATHCONV=1 docker compose exec -T keycloak /opt/keycloak/bin/kcadm.sh"
  $K config credentials --server http://localhost:8080 --realm master --user admin --password "$(env_get KC_ADMIN_PASSWORD)" >/dev/null 2>&1
  local id
  id=$($K get components -r dcm4che -q name=ldap --fields id --format csv --noquotes | tr -d '
')
  $K create "user-storage/$id/sync?action=triggerFullSync" -r dcm4che >/dev/null
}

case "${1:-}" in
  init)
    if [ -f .env ]; then echo ".env มีอยู่แล้ว — ไม่ทับ (ลบเองถ้าต้องการสร้างใหม่ ก่อน docker compose up ครั้งแรกเท่านั้น)"; exit 1; fi
    umask 077
    cat > .env <<EOF
# สร้างโดย ./setup.sh init เมื่อ $(date -u +%Y-%m-%dT%H:%MZ) — เก็บสำเนาไว้ใน password manager ของทีม · ห้าม commit
AE_TITLE=DCM4CHEE
# พอร์ตบน 127.0.0.1 ของเครื่องนี้ (ไม่เปิดสู่ภายนอก)
PACS_PORT=8080
KC_PORT=8880
# ที่เก็บภาพ: ชื่อ docker volume (storage) หรือ path บนเครื่อง เช่น /mnt/pacs-storage (ดิสก์แยก ขยายได้)
STORAGE_PATH=storage
# หน่วยความจำ Java ของ dcm4chee (VPS 4 GB → 2g, 8 GB → 4g)
ARC_HEAP=2g
POSTGRES_PASSWORD=$(rand)
KEYCLOAK_DB_PASSWORD=$(rand)
LDAP_ROOTPASS=$(rand)
KC_ADMIN_PASSWORD=$(rand)
RS_CLIENT_SECRET=$(rand 40)
PACS_ROOT_PASSWORD=$(rand 20)
EOF
    echo "✓ สร้าง .env แล้ว (สิทธิ์ 600) — ต่อไป: docker compose up -d แล้วรอ 2–3 นาที → ./setup.sh harden"
    ;;

  harden)
    wait_kc
    ROOTPW=$(env_get PACS_ROOT_PASSWORD)
    LDAPPW=$(env_get LDAP_ROOTPASS)
    docker compose exec -T ldap ldappasswd -x -H ldap:/// -D "cn=admin,$BASE_DN" -w "$LDAPPW" -s "$ROOTPW" "uid=root,ou=users,$BASE_DN"
    for u in admin user; do
      docker compose exec -T ldap ldapdelete -x -H ldap:/// -D "cn=admin,$BASE_DN" -w "$LDAPPW" "uid=$u,ou=users,$BASE_DN" 2>/dev/null && echo "  ลบบัญชีตัวอย่าง $u" || true
      # เอาออกจากกลุ่มสิทธิ์ (ไม่งั้นกลุ่มอ้างถึงผู้ใช้ที่ไม่มีแล้ว)
      for g in auth admin user; do
        printf 'dn: cn=%s,ou=users,%s\nchangetype: modify\ndelete: member\nmember: uid=%s,ou=users,%s\n' "$g" "$BASE_DN" "$u" "$BASE_DN" |
          docker compose exec -T ldap ldapmodify -x -H ldap:/// -D "cn=admin,$BASE_DN" -w "$LDAPPW" >/dev/null 2>&1 || true
      done
    done
    # ให้ Keycloak ดึงผู้ใช้จาก LDAP เข้าระบบล่วงหน้า แล้วรีสตาร์ตล้าง cache
    # (ถ้าปล่อยให้นำเข้าตอนล็อกอินครั้งแรก Keycloak จำผู้ใช้ไว้แบบไม่มีสิทธิ์ → หน้าเว็บ dcm4chee ขึ้น Forbidden)
    kc_sync
    docker compose restart keycloak >/dev/null 2>&1
    wait_kc
    echo "✓ ผู้ดูแลหน้าเว็บ dcm4chee: root / (PACS_ROOT_PASSWORD ใน .env) · บัญชีตัวอย่าง admin, user ถูกลบ"
    ;;

  check)
    wait_kc
    PORT=$(env_get PACS_PORT); KCP=$(env_get KC_PORT); AET=$(env_get AE_TITLE)
    TOKEN=$(curl -fsS -d grant_type=client_credentials -d client_id=dcm4chee-arc-rs --data-urlencode "client_secret=$(env_get RS_CLIENT_SECRET)" \
      "http://localhost:$KCP/realms/dcm4che/protocol/openid-connect/token" | sed -E 's/.*"access_token":"([^"]+)".*/\1/')
    [ -n "$TOKEN" ] && echo "✓ ขอ token จาก Keycloak ได้"
    URL="http://localhost:$PORT/dcm4chee-arc/aets/$AET/rs/studies?limit=1"
    NOAUTH=$(curl -s -o /dev/null -w '%{http_code}' "$URL")
    [ "$NOAUTH" = "401" ] && echo "✓ ไม่มี token → 401 (ปิดการเข้าถึงแบบไม่ยืนยันตัวตนแล้ว)" || { echo "✗ ไม่มี token ได้ HTTP $NOAUTH (ควรเป็น 401)"; exit 1; }
    WITH=$(curl -s -o /dev/null -w '%{http_code}' -H "Authorization: Bearer $TOKEN" "$URL")
    [[ "$WITH" =~ ^20[04]$ ]] && echo "✓ มี token → HTTP $WITH" || { echo "✗ มี token ได้ HTTP $WITH"; exit 1; }
    ;;

  api-env)
    PORT=$(env_get PACS_PORT); KCP=$(env_get KC_PORT); AET=$(env_get AE_TITLE)
    cat <<EOF
# ใส่ใน apps/api/.env ของ DBDenté (API รันบนเครื่องเดียวกัน)
IMAGE_SOURCE=dcm4chee
DCM4CHEE_RS_URL=http://localhost:$PORT/dcm4chee-arc/aets/$AET/rs
DCM4CHEE_READ_ONLY=false
DCM4CHEE_KC_TOKEN_URL=http://localhost:$KCP/realms/dcm4che/protocol/openid-connect/token
DCM4CHEE_KC_CLIENT_ID=dcm4chee-arc-rs
DCM4CHEE_KC_CLIENT_SECRET=$(env_get RS_CLIENT_SECRET)
EOF
    ;;

  *)
    sed -n '2,7p' "$0"
    exit 1
    ;;
esac
