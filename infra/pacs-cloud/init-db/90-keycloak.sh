#!/bin/bash
# ฐานข้อมูลของ Keycloak (อยู่ใน PostgreSQL ตัวเดียวกับ dcm4chee) — รันครั้งแรกที่สร้าง volume เท่านั้น
set -e
psql -v ON_ERROR_STOP=1 --username "$POSTGRES_USER" --dbname "$POSTGRES_DB" <<-EOSQL
  CREATE ROLE keycloak LOGIN PASSWORD '${KEYCLOAK_DB_PASSWORD}';
  CREATE DATABASE keycloak OWNER keycloak;
EOSQL
