import { defineConfig } from "vite";

export default defineConfig({
  server: {
    host: process.env.VITE_HOST || "127.0.0.1",
    port: 5173,
    strictPort: true,
    proxy: {
      "/api": {
        target: "http://127.0.0.1:8787",
        changeOrigin: true
      }
    }
  },
  worker: { format: "es" },
  build: { target: "es2022", sourcemap: false }
});
