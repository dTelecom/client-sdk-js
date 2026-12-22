const { mkdirSync, readdirSync, readFileSync, writeFileSync } = require('node:fs');
const { dirname, join, relative, sep } = require('node:path');

// Keep the published TS 4.2 paths. The packed consumer tests check syntax compatibility.
const source = join(__dirname, '../dist/src');
const legacy = join(__dirname, '../dist/ts4.2/src');
for (const file of readdirSync(source, { recursive: true })) {
  if (!file.endsWith('.d.ts')) continue;
  const from = join(source, file);
  const to = join(legacy, file);
  mkdirSync(dirname(to), { recursive: true });
  // Reuse the original map so its source paths stay relative to the original location.
  const map = relative(dirname(to), from + '.map').split(sep).join('/');
  const types = readFileSync(from, 'utf8').replace(/^\/\/# sourceMappingURL=.*$/m, '//# sourceMappingURL=' + map);
  writeFileSync(to, types);
}
