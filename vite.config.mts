import { defineConfig, type Plugin } from "vite";
import react from "@vitejs/plugin-react";
import fs from "node:fs";
import path from "node:path";

const intro = path.resolve(__dirname, "src/renderer-next/intro");

/** The boot intro (DESIGN §5.1): its markup goes into index.html before React, its flags script next to it. */
function bootIntro(): Plugin {
  return {
    name: "gargona-boot-intro",
    transformIndexHtml(html) {
      return html.replace("<!--g-boot-->", fs.readFileSync(path.join(intro, "boot-snippet.html"), "utf8"));
    },
    generateBundle() {
      this.emitFile({ type: "asset", fileName: "boot-flags.js", source: fs.readFileSync(path.join(intro, "boot-flags.js"), "utf8") });
    },
  };
}

export default defineConfig({
  root: path.resolve(__dirname, "src/renderer"),
  base: "./",
  plugins: [react(), bootIntro()],
  build: {
    outDir: path.resolve(__dirname, "dist/renderer"),
    emptyOutDir: true,
    target: "chrome130",
    // Fonts load from 'self' (CSP): keep every asset as a file next to the bundle.
    assetsInlineLimit: 0,
    chunkSizeWarningLimit: 4000,
  },
});
