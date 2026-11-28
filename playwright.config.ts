import { defineConfig, devices } from "@playwright/test";
const port = Number(process.env.PLAYWRIGHT_PORT ?? 5173);
const baseURL = `http://127.0.0.1:${port}`;
export default defineConfig({
  testDir: "./tests/browser",
  // This harness imports TSX through Vite's development-only /@fs endpoint.
  testIgnore: process.env.PLAYWRIGHT_PRODUCTION === "1" ? ["**/runtime.spec.ts"] : [],
  use: { baseURL },
  projects: [ { name: "desktop", use: { ...devices["Desktop Chrome"] } }, { name: "phone", use: { ...devices["iPhone 13"], defaultBrowserType: "chromium" } } ],
  webServer: {
    command: process.env.PLAYWRIGHT_PRODUCTION === "1"
      ? `bun run build && bun node_modules/vite/bin/vite.js preview --config packages/web/vite.config.ts --host 127.0.0.1 --port ${port} --strictPort`
      : `bun run dev:web --port ${port}`,
    url: baseURL, reuseExistingServer: false,
  },
});
