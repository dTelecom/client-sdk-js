// @ts-check
import { babel } from '@rollup/plugin-babel';
import commonjs from '@rollup/plugin-commonjs';
import json from '@rollup/plugin-json';
import { nodeResolve } from '@rollup/plugin-node-resolve';
import terser from '@rollup/plugin-terser';
import { lstatSync, readdirSync, rmSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import replace from 'rollup-plugin-re';
import typescript from 'rollup-plugin-typescript2';

// Only the client build cleans dist. The worker build adds files to the same directory.
function cleanDist() {
  const dist = fileURLToPath(new URL('./dist', import.meta.url));
  if (dist !== resolve('dist')) throw new Error('Run Rollup from the SDK root');

  const stat = lstatSync(dist, { throwIfNoEntry: false });
  if (!stat) return;
  if (!stat.isDirectory()) throw new Error('Refusing to clean a file or symlink at dist');

  for (const name of readdirSync(dist)) {
    if (!name.startsWith('.')) rmSync(join(dist, name), { recursive: true, force: true });
  }
}

// The plugin's default extended glob skips TypeScript files with picomatch 2.3.2.
export const typescriptInclude = ['**/*.ts', '**/*.tsx'];

export function kebabCaseToPascalCase(string = '') {
  return string.replace(/(^\w|-\w)/g, (replaceString) =>
    replaceString.replace(/-/, '').toUpperCase(),
  );
}

/**
 * @type {import('rollup').InputPluginOption}
 */
export const commonPlugins = [
  nodeResolve({ browser: true, preferBuiltins: false }),
  commonjs({ strictRequires: 'auto' }),
  json(),
  babel({
    babelHelpers: 'bundled',
    plugins: ['@babel/plugin-transform-object-rest-spread'],
    presets: ['@babel/preset-env'],
    extensions: ['.js', '.ts', '.mjs'],
    babelrc: false,
  }),
];

/**
 * @type {import('rollup').RollupOptions}
 */
export default {
  input: 'src/index.ts',
  output: [
    {
      file: `dist/livekit-client.esm.mjs`,
      format: 'es',
      strict: true,
      sourcemap: true,
    },
    {
      file: `dist/livekit-client.umd.js`,
      format: 'umd',
      strict: true,
      sourcemap: true,
      // The browser global. Derived from the scoped package name it would be
      // "@dtelecom/livekitClient", which is not an identifier; use LiveKit's own name instead.
      name: 'LivekitClient',
      // Pages written for 1.12.24 and older read window["@dtelecom/livekitClient"]: keep it.
      footer:
        'if (typeof globalThis !== "undefined" && globalThis.LivekitClient) { globalThis["@dtelecom/livekitClient"] = globalThis.LivekitClient; }',
      plugins: [terser()],
    },
  ],
  plugins: [
    { name: 'clean-dist', buildStart: cleanDist },
    typescript({ tsconfig: './tsconfig.json', include: typescriptInclude }),
    ...commonPlugins,
    replace({
      patterns: [
        {
          // protobuf.js uses `eval` to determine whether a module is present or not
          // in most modern browsers this will fail anyways due to CSP, and it's safer to just replace it with `undefined`
          // until this PR is merged: https://github.com/protobufjs/protobuf.js/pull/1548
          // related discussion: https://github.com/protobufjs/protobuf.js/issues/593
          test: /eval.*\(moduleName\);/g,
          replace: 'undefined;',
        },
      ],
    }),
  ],
};
