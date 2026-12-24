import { build } from 'esbuild';
import { mkdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { spawn } from 'node:child_process';

const outDir = resolve('.server-dist');
mkdirSync(outDir, { recursive: true });
const outFile = resolve(outDir, 'backend.mjs');

await build({
  entryPoints: [resolve('server/index.ts')],
  outfile: outFile,
  bundle: true,
  platform: 'node',
  format: 'esm',
  target: ['node20'],
  sourcemap: false,
});

const child = spawn(process.execPath, [outFile], {
  stdio: 'inherit',
  env: process.env,
});
child.on('exit', (code) => process.exit(code ?? 0));
