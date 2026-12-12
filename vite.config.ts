import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import { readFileSync, writeFileSync } from "node:fs";
import { resolve } from "path";

export default defineConfig({
  plugins: [react(), {
    name: "precache-app-shell",
    apply: "build",
    writeBundle({ dir }, bundle) {
      // The first page loads before the worker controls it. Include the
      // hashed app and catalogue in the install, even on a first visit.
      const assets = Object.keys(bundle).filter(file => /^assets\/.*\.(js|css)$/.test(file)).sort();
      const worker = readFileSync(resolve(__dirname, "public/sw.js"), "utf8");
      const marker = "const BOOT_ASSETS = []";
      if (!dir || !assets.length || !worker.includes(marker)) throw new Error("Missing offline app shell");
      writeFileSync(resolve(dir, "sw.js"), worker.replace(marker, `const BOOT_ASSETS = ${JSON.stringify(assets)}`));
    },
  }],
  resolve: {
    alias: {
      "@": resolve(__dirname, "./src"),
    },
  },
  base: "/trAIner/",
});
