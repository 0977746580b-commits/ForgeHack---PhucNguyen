import { build as esbuild } from 'esbuild';
import { execFileSync } from 'node:child_process';
import { rmSync, mkdirSync } from 'node:fs';
import { resolve } from 'node:path';

const outDir = resolve('.test-dist');
rmSync(outDir, { recursive: true, force: true });
mkdirSync(outDir, { recursive: true });

await Promise.all([
  esbuild({
    entryPoints: [resolve('tests/p0.unit.test.ts')],
    outfile: resolve('.test-dist/p0.unit.test.mjs'),
    bundle: true,
    format: 'esm',
    platform: 'node',
    target: 'node22',
    packages: 'external',
  }),
  esbuild({
    entryPoints: [resolve('tests/intent.unit.test.ts')],
    outfile: resolve('.test-dist/intent.unit.test.mjs'),
    bundle: true,
    format: 'esm',
    platform: 'node',
    target: 'node22',
    packages: 'external',
  }),
  esbuild({
    entryPoints: [resolve('tests/voice.unit.test.ts')],
    outfile: resolve('.test-dist/voice.unit.test.mjs'),
    bundle: true,
    format: 'esm',
    platform: 'node',
    target: 'node22',
    packages: 'external',
  }),
  esbuild({
    entryPoints: [resolve('tests/router.unit.test.ts')],
    outfile: resolve('.test-dist/router.unit.test.mjs'),
    bundle: true,
    format: 'esm',
    platform: 'node',
    target: 'node22',
    packages: 'external',
  }),
  esbuild({
    entryPoints: [resolve('tests/audit-regression.unit.test.ts')],
    outfile: resolve('.test-dist/audit-regression.unit.test.mjs'),
    bundle: true,
    format: 'esm',
    platform: 'node',
    target: 'node22',
    packages: 'external',
  }),
  esbuild({
    entryPoints: [resolve('tests/overlay-sync.unit.test.ts')],
    outfile: resolve('.test-dist/overlay-sync.unit.test.mjs'),
    bundle: true,
    format: 'esm',
    platform: 'node',
    target: 'node22',
    packages: 'external',
  }),
  esbuild({
    entryPoints: [resolve('tests/llm-backend.unit.test.ts')],
    outfile: resolve('.test-dist/llm-backend.unit.test.mjs'),
    bundle: true,
    format: 'esm',
    platform: 'node',
    target: 'node22',
    packages: 'external',
  }),
  esbuild({
    entryPoints: [resolve('tests/eval-suite.unit.test.ts')],
    outfile: resolve('.test-dist/eval-suite.unit.test.mjs'),
    bundle: true,
    format: 'esm',
    platform: 'node',
    target: 'node22',
    packages: 'external',
  }),
  esbuild({
    entryPoints: [resolve('tests/ux-lifecycle.unit.test.ts')],
    outfile: resolve('.test-dist/ux-lifecycle.unit.test.mjs'),
    bundle: true,
    format: 'esm',
    platform: 'node',
    target: 'node22',
    packages: 'external',
  }),
  esbuild({
    entryPoints: [resolve('tests/voice-goal-e2e.unit.test.ts')],
    outfile: resolve('.test-dist/voice-goal-e2e.unit.test.mjs'),
    bundle: true,
    format: 'esm',
    platform: 'node',
    target: 'node22',
    packages: 'external',
  }),
  esbuild({
    entryPoints: [resolve('tests/intent-misrouting.unit.test.ts')],
    outfile: resolve('.test-dist/intent-misrouting.unit.test.mjs'),
    bundle: true,
    format: 'esm',
    platform: 'node',
    target: 'node22',
    packages: 'external',
  }),
  esbuild({
    entryPoints: [resolve('tests/search-engine-serp.unit.test.ts')],
    outfile: resolve('.test-dist/search-engine-serp.unit.test.mjs'),
    bundle: true,
    format: 'esm',
    platform: 'node',
    target: 'node22',
    packages: 'external',
  }),
  esbuild({
    entryPoints: [resolve('tests/page-scroll.unit.test.ts')],
    outfile: resolve('.test-dist/page-scroll.unit.test.mjs'),
    bundle: true,
    format: 'esm',
    platform: 'node',
    target: 'node22',
    packages: 'external',
  }),
]);

try {
  execFileSync(
    process.execPath,
    [
      '--test',
      resolve('.test-dist/p0.unit.test.mjs'),
      resolve('.test-dist/intent.unit.test.mjs'),
      resolve('.test-dist/voice.unit.test.mjs'),
      resolve('.test-dist/router.unit.test.mjs'),
      resolve('.test-dist/audit-regression.unit.test.mjs'),
      resolve('.test-dist/overlay-sync.unit.test.mjs'),
      resolve('.test-dist/llm-backend.unit.test.mjs'),
      resolve('.test-dist/eval-suite.unit.test.mjs'),
      resolve('.test-dist/ux-lifecycle.unit.test.mjs'),
      resolve('.test-dist/voice-goal-e2e.unit.test.mjs'),
      resolve('.test-dist/intent-misrouting.unit.test.mjs'),
      resolve('.test-dist/search-engine-serp.unit.test.mjs'),
      resolve('.test-dist/page-scroll.unit.test.mjs'),
    ],
    { stdio: 'inherit' }
  );
} finally {
  rmSync(outDir, { recursive: true, force: true });
}
