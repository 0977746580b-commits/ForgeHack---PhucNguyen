import { build as esbuild } from 'esbuild';
import { execFileSync } from 'node:child_process';
import { mkdirSync, rmSync } from 'node:fs';
import { resolve } from 'node:path';

const outDir = resolve('.benchmark-dist');
rmSync(outDir, { recursive: true, force: true });
mkdirSync(outDir, { recursive: true });

try {
  const outFile = resolve(outDir, 'benchmark-intent.mjs');
  await esbuild({
    entryPoints: [resolve('tests/benchmark-intent.ts')],
    outfile: outFile,
    bundle: true,
    format: 'esm',
    platform: 'node',
    target: 'node22',
    packages: 'external',
  });

  execFileSync(process.execPath, [outFile, ...process.argv.slice(2)], {
    stdio: 'inherit',
    env: process.env,
  });
} finally {
  rmSync(outDir, { recursive: true, force: true });
}
