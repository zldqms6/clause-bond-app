import { defineConfig } from "vite";

// Served from https://zldqms6.github.io/clause-bond-app/ (GitHub Pages project site).
export default defineConfig({
  base: "/clause-bond-app/",
  build: { target: "es2020", chunkSizeWarningLimit: 1500 },
});
