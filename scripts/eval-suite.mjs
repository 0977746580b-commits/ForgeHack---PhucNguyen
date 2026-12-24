import { build as esbuild } from 'esbuild';
import { execFileSync } from 'node:child_process';
import { mkdirSync, rmSync } from 'node:fs';
import { resolve } from 'node:path';

const rawArgs = process.argv.slice(2);
const suiteArg = rawArgs.find((a) => !a.startsWith('--')) ?? 'all';
const passThroughFlags = rawArgs.filter((a) => a.startsWith('--'));

const VALID_SUITES = new Set(['semantic', 'efficiency', 'safety', 'all']);
if (!VALID_SUITES.has(suiteArg)) {
  console.error(`Unknown evaluation suite "${suiteArg}". Use: semantic | efficiency | safety | all`);
  process.exit(1);
}

const targets =
  suiteArg === 'all' ? ['semantic', 'efficiency', 'safety'] : [suiteArg];

const entryMap = {
  semantic: resolve('eval/semantic-benchmark.ts'),
  efficiency: resolve('eval/efficiency-benchmark.ts'),
  safety: resolve('eval/safety-benchmark.ts'),
};

const outDir = resolve('.eval-dist');
rmSync(outDir, { recursive: true, force: true });
mkdirSync(outDir, { recursive: true });

try {
  await Promise.all(
    targets.map((t) =>
      esbuild({
        entryPoints: [entryMap[t]],
        outfile: resolve(outDir, `${t}-benchmark.mjs`),
        bundle: true,
        format: 'esm',
        platform: 'node',
        target: 'node22',
        packages: 'external',
      })
    )
  );

  for (const t of targets) {
    const outFile = resolve(outDir, `${t}-benchmark.mjs`);
    const childArgs = t === 'semantic' ? passThroughFlags : [];
    execFileSync(process.execPath, [outFile, ...childArgs], {
      stdio: 'inherit',
      env: process.env,
    });
  }
} finally {
  rmSync(outDir, { recursive: true, force: true });
}
