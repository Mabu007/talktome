import { defineConfig } from "vite";

function manualChunks(id: string): string | undefined {
  if (!id.includes("/node_modules/")) return undefined;

  if (id.includes("/node_modules/@firebase/auth/")) return "firebase-auth";
  if (id.includes("/node_modules/@firebase/firestore/")) return "firebase-firestore";
  if (id.includes("/node_modules/@firebase/")) return "firebase-shared";
  if (id.includes("/node_modules/firebase/")) return "firebase-core";

  if (id.includes("/node_modules/react-dom/") || id.includes("/node_modules/react/")) {
    return "react-vendor";
  }

  return undefined;
}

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
  build: {
    target: "es2022",
    sourcemap: false,
    rollupOptions: {
      output: {
        manualChunks
      }
    }
  }
});
