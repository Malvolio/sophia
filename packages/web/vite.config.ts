import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import tailwind from "@tailwindcss/vite";
export default defineConfig({
  clearScreen: false,
  root: import.meta.dirname,
  resolve: { alias: { "@web": new URL("./src", import.meta.url).pathname, "@shared": new URL("../shared/src", import.meta.url).pathname, "@": new URL("./src", import.meta.url).pathname } },
  plugins: [react(), tailwind()],
  server: { host: "127.0.0.1", port: 5173, strictPort: true, proxy: { "/api": "http://127.0.0.1:8787" } },
  build: { outDir: "dist", emptyOutDir: true },
});
