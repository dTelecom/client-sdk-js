/** @vitest-environment node */
const { Linter } = require('eslint');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const config = require('../eslint.compat.cjs');

function check(source) {
  return new Linter().verify(source, config);
}

test('review bundle restrictions when the supported browsers change', () => {
  const targets = readFileSync(join(__dirname, '../.browserslistrc'), 'utf8');
  expect(targets.trim().split(/\r?\n/)).toEqual([
    'safari >= 11.1',
    'ios_saf >= 11.3',
    'chrome >= 64',
    'and_chr >= 64',
    'android >= 64',
    'firefox >= 58',
    'and_ff >= 58',
    'edge >= 79',
    'Opera >= 52',
    'Samsung >= 9.2',
    'not IE 11',
    'not dead',
  ]);
});

test.each([
  '"function" == typeof BigInt && (convert = function(x) { return BigInt.asIntN(32, x) })',
  'typeof BigInt === "function" && BigInt(32)',
])('allows feature detection in %s', (source) => {
  expect(check(source)).toEqual([]);
});

test.each([
  'BigInt(32)',
  'typeof BigInt === "function" && BigInt(0); BigInt(1)',
  'typeof BigInt === "function" || BigInt(1)',
  'typeof BigInt !== "function" && BigInt(1)',
  'typeof Other === "function" && BigInt(1)',
  'typeof BigInt === "function" && 1n',
  'typeof BigInt === "function" && BigInt64Array(1)',
])('keeps rejecting unsupported features in %s', (source) => {
  expect(check(source)).toContainEqual(
    expect.objectContaining({ ruleId: 'browser/guarded-bigint', severity: 2 }),
  );
});

test.each([
  ['typeof BigInt === "function" && x?.y', 'es-x/no-optional-chaining'],
  ['x ?? y', 'es-x/no-nullish-coalescing-operators'],
  ['Object.fromEntries(entries)', 'es-x/no-object-fromentries'],
  ['Promise.any([])', 'es-x/no-promise-any'],
  ['class Room { id = 1 }', 'es-x/no-class-instance-fields'],
  ['tracks.flatMap(fn)', 'no-restricted-syntax'],
  ['String.prototype.replaceAll', 'no-restricted-syntax'],
  ['/(?<=a)b/', 'es-x/no-regexp-lookbehind-assertions'],
])('rejects %s with %s', (source, ruleId) => {
  expect(check(source)).toContainEqual(expect.objectContaining({ ruleId, severity: 2 }));
});
