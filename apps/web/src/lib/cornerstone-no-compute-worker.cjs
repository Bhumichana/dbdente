/**
 * Turbopack loader: แทนที่ @cornerstonejs/tools/.../registerComputeWorker.js
 *
 * ต้นฉบับสร้าง Web Worker `computeWorker.js` ซึ่ง import โมดูล segmentation ที่วนกลับมาเรียก registerComputeWorker อีก
 * (worker อ้างถึงตัวเอง) — `next build` (Turbopack production) ค้างที่ "Creating an optimized production build" ไม่จบ
 * ทั้งบน Windows และ Linux · dev ไม่ค้างเพราะคอมไพล์แบบ lazy
 *
 * Viewer ของเราใช้แค่เครื่องมือ WL/Pan/Zoom/วัดระยะ/มุม/ลูกศร ไม่ได้ใช้ segmentation (งานที่ต้องใช้ compute worker)
 * จึงลงทะเบียน worker ปลอมที่แจ้ง error ชัดเจนถ้ามีใครเรียกใช้ในอนาคต
 */
module.exports = function () {
  return `import { getWebWorkerManager } from '@cornerstonejs/core';
let registered = false;
export function registerComputeWorker() {
  if (registered) return;
  registered = true;
  getWebWorkerManager().registerWorker('compute', () => {
    throw new Error('DBDente: ปิด compute worker ของ Cornerstone (segmentation) ไว้ — ดู src/lib/cornerstone-no-compute-worker.cjs');
  }, { maxWorkerInstances: 1 });
}
`;
};
