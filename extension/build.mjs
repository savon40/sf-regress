// Builds the ForceClaw Steps Chrome extension into extension/dist (load it unpacked in chrome://extensions).
import { cp, rm } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';

const root = fileURLToPath(new URL('.', import.meta.url));
const dist = `${root}dist`;

await rm(dist, { recursive: true, force: true });
await build({
  entryPoints: [`${root}src/background.ts`, `${root}src/sidepanel.ts`],
  outdir: dist,
  bundle: true,
  format: 'esm',
  target: 'chrome120',
  sourcemap: true,
  logLevel: 'info',
});
await cp(`${root}static`, dist, { recursive: true });
console.log(`Built ${dist}`);
