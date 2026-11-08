import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

// 화면의 API 기준 경로는 /api. 프록시가 접두사를 떼고 API_TARGET으로 넘긴다.
const target = process.env.API_TARGET ?? "http://localhost:8080";

export default defineConfig({
  plugins: [react()],
  server: {
    proxy: {
      "/api": { target, changeOrigin: true, rewrite: (p) => p.replace(/^\/api/, "") },
    },
  },
});
