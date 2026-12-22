const es = require('eslint-plugin-es-x');
const guardedBigInt = require('./test/compat-rules/browser-compat');

// Keep the bundle restrictions for .browserslistrc, including Safari 11.1 and Chrome 64.
// globalThis is allowed because the bundled libraries provide fallbacks.
const methods = {
  Array: ['flat', 'flatMap'],
  String: ['trimStart', 'trimLeft', 'trimEnd', 'trimRight', 'matchAll', 'replaceAll'],
};

const restrictedMethods = Object.entries(methods).flatMap(([owner, names]) =>
  names.flatMap((name) => {
    const message = `${owner}.prototype.${name} is unavailable in supported browsers.`;
    return [
      { selector: `CallExpression[callee.property.name='${name}']`, message },
      {
        selector: `MemberExpression[object.object.name='${owner}'][object.property.name='prototype'][property.name='${name}']`,
        message,
      },
    ];
  }),
);

module.exports = [
  {
    languageOptions: { ecmaVersion: 2022, sourceType: 'script' },
    plugins: { 'es-x': es, browser: { rules: { 'guarded-bigint': guardedBigInt } } },
    rules: {
      'browser/guarded-bigint': 'error',
      'no-restricted-syntax': ['error', ...restrictedMethods],
      'no-restricted-properties': [
        'error',
        { object: 'Atomics', property: 'notify' },
        { object: 'Atomics', property: 'wait' },
      ],
      'es-x/no-atomics': 'error',
      'es-x/no-shared-array-buffer': 'error',
      'es-x/no-async-iteration': 'error',
      'es-x/no-regexp-lookbehind-assertions': 'error',
      'es-x/no-regexp-named-capture-groups': 'error',
      'es-x/no-regexp-s-flag': 'error',
      'es-x/no-regexp-unicode-property-escapes': 'error',
      'es-x/no-json-superset': 'error',
      'es-x/no-object-fromentries': 'error',
      'es-x/no-optional-catch-binding': 'error',
      'es-x/no-dynamic-import': 'error',
      'es-x/no-import-meta': 'error',
      'es-x/no-export-ns-from': 'error',
      'es-x/no-nullish-coalescing-operators': 'error',
      'es-x/no-optional-chaining': 'error',
      'es-x/no-promise-all-settled': 'error',
      'es-x/no-logical-assignment-operators': 'error',
      'es-x/no-numeric-separators': 'error',
      'es-x/no-promise-any': 'error',
      'es-x/no-weakrefs': 'error',
      'es-x/no-array-prototype-at': ['error', { aggressive: true }],
      'es-x/no-string-prototype-at': ['error', { aggressive: true }],
      'es-x/no-class-instance-fields': 'error',
      'es-x/no-class-private-fields': 'error',
      'es-x/no-class-private-methods': 'error',
      'es-x/no-class-static-fields': 'error',
      'es-x/no-class-static-block': 'error',
      'es-x/no-error-cause': 'error',
      'es-x/no-object-hasown': 'error',
      'es-x/no-private-in': 'error',
      'es-x/no-regexp-d-flag': 'error',
      'es-x/no-top-level-await': 'error',
    },
  },
];
