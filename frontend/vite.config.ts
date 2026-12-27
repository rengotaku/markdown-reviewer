import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
import path from "path";

export default defineConfig({
  plugins: [react(), tailwindcss()],
  resolve: {
    alias: {
      "@": path.resolve(__dirname, "./src"),
    },
  },
  server: {
    port: 5174,
    // Keep the page's Host header: the API answers only requests whose Origin
    // matches it, and the string shorthand would rewrite it to the target.
    proxy: { "/api": { target: "http://localhost:8080", changeOrigin: false } },
  },
  build: {
    outDir: "../internal/static/dist",
    emptyOutDir: true,
  },
});
