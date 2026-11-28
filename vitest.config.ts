import { defineConfig } from "vitest/config";
import { readFileSync } from "node:fs";
export default defineConfig({
  resolve: { alias: { "@worker": new URL("./packages/worker/src", import.meta.url).pathname, "@web": new URL("./packages/web/src", import.meta.url).pathname, "@shared": new URL("./packages/shared/src", import.meta.url).pathname } },
  plugins: [{
    name: "app-source-alias",
    async resolveId(source, importer) {
      if (!source.startsWith("@/")) return;
      const app = importer?.includes("/packages/worker/") ? "worker" : "web";
      const path = new URL(`./packages/${app}/src/${source.slice(2)}`, import.meta.url).pathname;
      return this.resolve(path, importer, { skipSelf: true });
    },
  }, { name: "prompt-text", load(id) { if (id.endsWith(".md")) return `export default ${JSON.stringify(readFileSync(id, "utf8"))}`; } }],
  test: { include: ["tests/**/*.test.ts"] },
});
