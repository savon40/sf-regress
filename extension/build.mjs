// Builds the ForceClaw Steps Chrome extension into extension/dist (load it unpacked in chrome://extensions).
// With --release: no sourcemaps, minified, and zipped into extension/release/ for the Chrome Web Store.
import { execFileSync } from 'node:child_process';
import { cp, mkdir, readFile, rm } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';

const release = process.argv.includes('--release');
const root = fileURLToPath(new URL('.', import.meta.url));
const dist = `${root}dist`;

await rm(dist, { recursive: true, force: true });
await build({
  entryPoints: [`${root}src/background.ts`, `${root}src/sidepanel.ts`],
  outdir: dist,
  bundle: true,
  format: 'esm',
  target: 'chrome120',
  sourcemap: !release,
  minify: release,
  logLevel: 'info',
});
await cp(`${root}static`, dist, { recursive: true, filter: (path) => !path.endsWith('.DS_Store') });

if (release) {
  const { version } = JSON.parse(await readFile(`${dist}/manifest.json`, 'utf8'));
  const zip = `${root}release/forceclaw-steps-${version}.zip`;
  await mkdir(`${root}release`, { recursive: true });
  await rm(zip, { force: true });
  execFileSync('zip', ['-qr', zip, '.'], { cwd: dist });
  console.log(`Packed ${zip} - upload this to the Chrome Web Store`);
} else {
  console.log(`Built ${dist}`);
}
