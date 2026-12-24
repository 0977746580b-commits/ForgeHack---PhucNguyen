import { build as viteBuild } from 'vite';
import { build as esbuild } from 'esbuild';
import { resolve } from 'path';

async function run() {
  console.log('1/3 Building Vite pages (sidepanel + sandbox)...');
  await viteBuild();

  console.log('2/3 Bundling background service worker...');
  await esbuild({
    entryPoints: [resolve('src/background/serviceWorker.ts')],
    outfile: resolve('dist/background.js'),
    bundle: true,
    format: 'esm',
    platform: 'browser',
    target: 'chrome120',
    define: {
      __NUDGE_DEV__: 'false',
    },
    sourcemap: false,
    minify: false,
    minifySyntax: true,
  });

  console.log('3/3 Bundling self-contained content script...');
  await esbuild({
    entryPoints: [resolve('src/content/index.ts')],
    outfile: resolve('dist/content.js'),
    bundle: true,
    format: 'iife',
    platform: 'browser',
    target: 'chrome120',
    define: {
      __NUDGE_DEV__: 'false',
    },
    sourcemap: false,
    minify: false,
    minifySyntax: true,
  });

  console.log('Build complete -> dist/');
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
