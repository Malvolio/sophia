// Bundle SQL as a string so Worker and Node test builds need no SQL loader.
const sql = await Bun.file(new URL("../packages/worker/db/facts.sql", import.meta.url)).text();
await Bun.write(new URL("../packages/worker/db/facts-schema.ts", import.meta.url),
  `// Generated from facts.sql for portable Worker/test imports. Keep in sync; tested byte-for-byte.\nexport const matchSchemaSql = ${JSON.stringify(sql)};\n`);
