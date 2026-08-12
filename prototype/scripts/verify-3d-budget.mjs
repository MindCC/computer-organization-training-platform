import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { collectStaticChunkKeys, measureChunks } from "./build-budget-helpers.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const manifest = JSON.parse(await readFile(path.join(root, "dist/.vite/manifest.json"), "utf8"));
const entryKey = "src/components/OverviewExplodedView.jsx";
assert.ok(manifest[entryKey], `3D entry ${entryKey} was not found`);

const keys = collectStaticChunkKeys(manifest, entryKey, { excludeEntries: true });
const chunks = await measureChunks({ root: path.join(root, "dist"), manifest, keys });
const maximumChunkBytes = 500 * 1024;
const maximumGzipBytes = 220 * 1024;
const totalGzipBytes = chunks.reduce((total, chunk) => total + chunk.gzipBytes, 0);

for (const chunk of chunks) {
  assert.ok(chunk.bytes < maximumChunkBytes, `${chunk.file} is ${chunk.bytes} bytes`);
  console.log(`${chunk.file}: ${chunk.bytes} bytes, gzip ${chunk.gzipBytes} bytes`);
}
assert.ok(totalGzipBytes < maximumGzipBytes, `3D gzip total is ${totalGzipBytes} bytes`);
console.log(`incremental 3D gzip total: ${totalGzipBytes} bytes`);
