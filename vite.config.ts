import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
import { fileURLToPath, URL } from "node:url";

// @ts-expect-error process is a nodejs global
const host = process.env.TAURI_DEV_HOST;

// https://vite.dev/config/
export default defineConfig(() => ({
  plugins: [react(), tailwindcss()],
  resolve: {
    alias: { "@": fileURLToPath(new URL("./src", import.meta.url)) },
  },
  build: {
    // The editor (all CodeMirror languages) and the app shell are locally served chunks;
    // everything heavy is already split out by manualChunks below.
    chunkSizeWarningLimit: 1500,
    rollupOptions: {
      output: {
        // Heavy, rarely changing libraries get their own chunks: the app chunk stays
        // small and WebView caches vendor code between updates.
        manualChunks(id) {
          const marker = "/node_modules/";
          const at = id.indexOf(marker);
          if (at === -1) return;
          const rest = id.slice(at + marker.length);
          const parts = rest.split("/");
          const pkg = rest.startsWith("@") ? `${parts[0]}/${parts[1]}` : parts[0];
          if (pkg === "three" || pkg.startsWith("three/")) return;
          if (pkg.startsWith("@codemirror/") || pkg.startsWith("@lezer/") || pkg === "style-mod" || pkg === "crelt" || pkg.startsWith("@marijn/")) {
            return "editor";
          }
          if (pkg === "react" || pkg === "react-dom" || pkg === "scheduler") return "react";
          if (pkg === "framer-motion" || pkg.startsWith("motion-")) return "motion";
          if (pkg.startsWith("@xterm/")) return "terminal";
          return "vendor";
        },
      },
    },
  },

  // Vite options tailored for Tauri development and only applied in `tauri dev` or `tauri build`
  // 1. prevent Vite from obscuring rust errors
  clearScreen: false,
  // 2. tauri expects a fixed port, fail if that port is not available
  server: {
    port: 1420,
    strictPort: true,
    host: host || false,
    hmr: host
      ? {
          protocol: "ws",
          host,
          port: 1421,
        }
      : undefined,
    watch: {
      // 3. tell Vite to ignore watching `src-tauri`
      ignored: ["**/src-tauri/**"],
    },
  },
}));
