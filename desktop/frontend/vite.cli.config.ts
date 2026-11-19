import { defineConfig } from "vite";
import { fileURLToPath } from "node:url";
import { readFileSync } from "node:fs";

// Vite expands the same JSON imports / import.meta.glob catalog used by the canvas.
// The resulting CLI needs only Node; no Qt, browser, source tree or npm packages.
export default defineConfig({
  build: {
    ssr: fileURLToPath(new URL("./cli/main.ts", import.meta.url)),
    outDir: fileURLToPath(new URL("./dist/cli", import.meta.url)),
    emptyOutDir: true,
    target: "node22",
    minify: false,
    rollupOptions: {
      output: {
        entryFileNames: "xflow.mjs",
        banner: "/*\n" + readFileSync(new URL("../../LICENSE", import.meta.url), "utf8") + "\n*/",
      },
    },
  },
});
