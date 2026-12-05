import * as esbuild from 'esbuild';

await esbuild.build({
  entryPoints: ['src/index.ts'],
  bundle: true,
  platform: 'node',
  target: 'node22',
  format: 'cjs',
  outfile: 'dist/index.js',
  sourcemap: true,
  sourcesContent: false,
  legalComments: 'eof',
  banner: {
    js: '/* grok-review-action — MIT License — Copyright (c) 2026 yakewv */',
  },
});
