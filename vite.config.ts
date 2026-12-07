import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

// Web app lives in web/, built into dist/ (served by the Bun server).
// In development the API and WebSockets are proxied to the local server.
export default defineConfig({
  root: "web",
  plugins: [react()],
  build: { outDir: "../dist", emptyOutDir: true },
  server: {
    port: 5173,
    proxy: {
      "/api": "http://localhost:8080",
      "/preview-frame": "http://localhost:8080",
      "/ws": { target: "ws://localhost:8080", ws: true },
    },
  },
});
