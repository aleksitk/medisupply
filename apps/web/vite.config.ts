import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

const strip = (prefix: string) => (p: string) => p.replace(new RegExp(`^${prefix}`), "");

export default defineConfig({
  plugins: [react()],
  server: {
    port: 5173,
    // allow temporary public tunnels (e.g. *.trycloudflare.com) for recording the demo
    allowedHosts: [".trycloudflare.com", ".onrender.com"],
    proxy: {
      "/api/policy": { target: "http://localhost:4001", rewrite: strip("/api/policy") },
      "/api/agent": { target: "http://localhost:4002", rewrite: strip("/api/agent") },
      "/api/courier": { target: "http://localhost:4004", rewrite: strip("/api/courier") },
    },
  },
});
