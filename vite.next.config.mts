// Staging build for the «Взгляд» renderer (src/renderer-next). It builds the playground only;
// the real renderer keeps using vite.config.mts until renderer-next is moved into src/renderer.
//   npx vite build --config vite.next.config.mts   ->  dist-next/index.html (#ui-kit, #home, …)
import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import path from "node:path";

export default defineConfig({
  root: path.resolve(__dirname, "src/renderer-next/playground"),
  base: "./",
  plugins: [react()],
  build: {
    outDir: path.resolve(__dirname, "dist-next"),
    emptyOutDir: true,
    target: "chrome130",
    // Fonts must load from 'self' (CSP); keep every asset as a file next to the bundle.
    assetsInlineLimit: 0,
    chunkSizeWarningLimit: 2000,
  },
  server: {
    fs: { allow: [path.resolve(__dirname)] },
  },
});
