/**
 * ตั้งรหัสผ่านชั่วคราวให้ผู้ใช้ (ทีม DBD ใช้ตอนเปิดคลินิกใหม่ หรือเมื่อเจ้าของคนเดียวเข้าระบบไม่ได้)
 *   npm run user:password -- <รหัสคลินิก> <ชื่อผู้ใช้> [--reset-mfa]
 * ผู้ใช้ต้องเปลี่ยนรหัสตอนเข้าระบบครั้งถัดไป · token เก่าทุกเครื่องใช้ไม่ได้ · บันทึก audit
 */
import { credentialOf } from "../src/auth.js";
import { hashPassword, tempPassword } from "../src/security.js";
import { audit, clinicIdByCode, closeStore, getDb, initStore, save, withClinic } from "../src/store.js";

const [code, username] = process.argv.slice(2).filter((a) => !a.startsWith("--"));
const resetMfa = process.argv.includes("--reset-mfa");
if (!code || !username) {
  console.error("ใช้: npm run user:password -- <รหัสคลินิก> <ชื่อผู้ใช้> [--reset-mfa]");
  process.exit(1);
}

await initStore();
const clinicId = await clinicIdByCode(code);
const done = clinicId
  ? await withClinic(clinicId, async () => {
      const db = getDb();
      const clinic = db.clinics[0];
      const user = db.users.find((u) => u.username === username.toLowerCase());
      if (!user) return null;
      const temp = tempPassword();
      const c = credentialOf(user);
      Object.assign(c, { passwordHash: await hashPassword(temp), mustChangePassword: true, failedLogins: 0, lockedUntil: undefined });
      if (resetMfa) Object.assign(c, { mfaSecret: undefined, mfaPendingSecret: undefined, recoveryCodes: undefined, mfaLastStep: undefined });
      c.tokenVersion++;
      await save();
      audit({ userId: user.id, clinicId: user.clinicId, action: "PASSWORD_RESET", target: `user:${user.id}:by-dbd-support${resetMfa ? ":mfa" : ""}` });
      return `${user.name} (${clinic.code} / ${user.username}) รหัสชั่วคราว: ${temp}${resetMfa ? " · ล้าง MFA แล้ว" : ""}`;
    })
  : null;
await closeStore();
if (!done) {
  console.error(`ไม่พบผู้ใช้ ${username} ในคลินิก ${code}`);
  process.exit(1);
}
console.log(done);
