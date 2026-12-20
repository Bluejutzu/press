import { defineConfig } from "vite";

export default defineConfig({
  clearScreen: false,
  server: { port: 1430 },
  optimizeDeps: { exclude: ["@ffmpeg/ffmpeg", "@ffmpeg/util"] },
  worker: { format: "es" },
  build: { target: "es2022", chunkSizeWarningLimit: 4000 },
});
