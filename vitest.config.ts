import path from "node:path";
import { defineConfig } from "vitest/config";

export default defineConfig({
  resolve: {
    alias: { "@": path.resolve(import.meta.dirname, "./src") },
  },
  test: {
    environment: "node",
    include: ["src/**/*.test.ts"],
    // theme-contrast.test.ts reads index.css?raw; other CSS stays stubbed out.
    css: { include: [/index\.css/] },
  },
});
