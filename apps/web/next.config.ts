import path from "node:path";
import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  /* config options here */
  cacheComponents: true,
  partialPrefetching: true,
  turbopack: {
    // repo มี package-lock.json ทั้งที่ราก (concurrently) และใน apps/web → ระบุ root เอง ไม่ให้ Next เดาผิดไปที่รากของ repo
    root: path.join(__dirname),
    // codec WASM ของ Cornerstone (charls, openjpeg ฯลฯ) มีโค้ดสำหรับ Node ที่ require("fs"/"path")
    // ฝั่ง browser ไม่ได้ใช้ จึงชี้ไปโมดูลว่าง
    resolveAlias: {
      fs: { browser: "./src/lib/empty-module.ts" },
      path: { browser: "./src/lib/empty-module.ts" },
    },
    rules: {
      // ตัด compute worker ของ Cornerstone tools (worker อ้างถึงตัวเอง ทำให้ next build ค้าง) — ดูรายละเอียดในไฟล์ loader
      "**/@cornerstonejs/tools/dist/esm/utilities/registerComputeWorker.js": {
        loaders: ["./src/lib/cornerstone-no-compute-worker.cjs"],
        as: "*.js",
      },
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
};

export default nextConfig;
