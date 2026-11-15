import { cpSync, createReadStream, existsSync, statSync } from "node:fs";
import path from "node:path";
import process from "node:process";
import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig, type Plugin } from "vite";

const host = process.env.TAURI_DEV_HOST;

/**
 * Serves pdf.js support files (CMaps, standard fonts, ICC profiles, WASM decoders) at
 * `/pdfjs/*` in dev and copies them to `dist/pdfjs/` on build, so they're bundled with the
 * app and never fetched from the network.
 */
function pdfjsAssets(): Plugin {
  const root = path.resolve(import.meta.dirname, "node_modules/pdfjs-dist");
  const dirs = ["cmaps", "standard_fonts", "iccs", "wasm"];
  const types: Record<string, string> = {
    ".wasm": "application/wasm",
    ".bcmap": "application/octet-stream",
    ".pfb": "application/octet-stream",
    ".ttf": "font/ttf",
    ".icc": "application/vnd.iccprofile",
    ".js": "text/javascript",
  };
  return {
    name: "pdfshelf-pdfjs-assets",
    configureServer(server) {
      server.middlewares.use("/pdfjs", (req, res, next) => {
        const rel = decodeURIComponent((req.url ?? "").split("?")[0] ?? "").replace(/^\/+/, "");
        const file = path.resolve(root, rel);
        const allowed = dirs.some((d) => file.startsWith(path.join(root, d) + path.sep));
        if (!allowed || !existsSync(file) || !statSync(file).isFile()) {
          next();
          return;
        }
        res.setHeader("Content-Type", types[path.extname(file)] ?? "application/octet-stream");
        createReadStream(file).pipe(res);
      });
    },
    writeBundle(options) {
      const outDir = options.dir ?? path.resolve(import.meta.dirname, "dist");
      for (const d of dirs) cpSync(path.join(root, d), path.join(outDir, "pdfjs", d), { recursive: true });
    },
  };
}

// https://vite.dev/config/
export default defineConfig(() => ({
  plugins: [react(), tailwindcss(), pdfjsAssets()],
  resolve: {
    alias: {
      "@": path.resolve(import.meta.dirname, "./src"),
    },
  },
  // Pre-bundle heavy deps up front so adding imports mid-session doesn't force a full reload.
  optimizeDeps: {
    include: ["pdfjs-dist", "@dnd-kit/core", "@dnd-kit/sortable", "@tanstack/react-virtual"],
  },
  // Vite options tailored for Tauri development (`tauri dev` / `tauri build`).
  clearScreen: false,
  server: {
    port: 1420,
    strictPort: true,
    host: host ?? false,
    hmr: host ? { protocol: "ws", host, port: 1421 } : undefined,
    watch: { ignored: ["**/src-tauri/**"] },
  },
  build: {
    target: "es2022",
    // Loaded from disk by the desktop app, not over a network: big chunks are fine.
    chunkSizeWarningLimit: 1500,
  },
}));
