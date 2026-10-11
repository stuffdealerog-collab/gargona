import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

// Dev: Vite serves the SPA on :5173 and proxies the API to the Node server (:8787 by default).
// Prod: `npm run build` writes dist/ (the SPA) and dist-ssr/ (the prerender of the public pages);
// the Node server serves dist/ and /api from one process.
const apiTarget = process.env.API_ORIGIN ?? `http://127.0.0.1:${process.env.PORT ?? 8787}`;

export default defineConfig(({ isSsrBuild }) => ({
  plugins: [react()],
  server: {
    port: 5173,
    strictPort: true,
    proxy: {
      "/api": { target: apiTarget, changeOrigin: false },
      "/sitemap.xml": { target: apiTarget, changeOrigin: false },
    },
  },
  preview: { port: 4173 },
  build: {
    outDir: "dist",
    emptyOutDir: true,
    target: "es2022",
    assetsInlineLimit: 0,
    sourcemap: false,
    // dist/.vite/manifest.json: the server preloads the visitor's dictionary, the page's chunk and CSS
    manifest: !isSsrBuild,
    copyPublicDir: !isSsrBuild,
  },
  // `vite build --ssr src/entry-prerender.tsx --outDir dist-ssr`: one self-contained file for the server
  ssr: { noExternal: true },
}));
