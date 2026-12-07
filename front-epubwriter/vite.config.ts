import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";

// https://vite.dev/config/
export default defineConfig({
  plugins: [react(), tailwindcss()],
  server: {
    port: 5183,
    proxy: {
      // 개발 서버(npm run dev) 전용. 개발 백엔드는 dev-back.sh로 3011에 띄워서
      // 운영 서버(3010)와 절대 섞이지 않게 한다. (운영은 Nest가 빌드된 프론트를 직접 서빙)
      "/api": { target: "http://localhost:3011" }, // /api 접두어 그대로 전달
    },
  },
  // server: {
  //   port: 5173, // React 포트
  //   proxy: {
  //     // '/api' 또는 '/docu' 로 시작하는 요청을 NestJS(3000번)로 전달
  //     "/docu": {
  //       target: "http://localhost:3000",
  //       changeOrigin: true,
  //     },
  //     "/folders": {
  //       target: "http://localhost:3000",
  //       changeOrigin: true,
  //     },
  //   },
  // },
});
