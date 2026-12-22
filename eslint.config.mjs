import stylistic from '@stylistic/eslint-plugin';
import typescript from '@typescript-eslint/eslint-plugin';
import parser from '@typescript-eslint/parser';
import importX, { createNodeResolver } from 'eslint-plugin-import-x';

const extensions = ['.js', '.mjs', '.jsx', '.ts', '.tsx', '.d.ts'];

export default [
  {
    files: ['src/**/*.{js,ts}'],
    languageOptions: {
      parser,
      parserOptions: { project: './tsconfig.eslint.json', tsconfigRootDir: import.meta.dirname },
    },
    plugins: {
      '@stylistic': stylistic,
      '@typescript-eslint': typescript,
      'import-x': importX,
    },
    settings: {
      'import-x/extensions': extensions,
      'import-x/external-module-folders': ['node_modules', 'node_modules/@types'],
      'import-x/parsers': { '@typescript-eslint/parser': ['.ts', '.tsx', '.d.ts'] },
      'import-x/resolver-next': [createNodeResolver({ extensions: [...extensions, '.json'] })],
    },
    rules: {
      'no-loop-func': 'error',
      'no-loss-of-precision': 'error',
      '@stylistic/lines-between-class-members': ['error', 'always', { exceptAfterOverload: true }],
      '@typescript-eslint/naming-convention': [
        'error',
        { selector: 'variable', format: ['camelCase', 'PascalCase', 'UPPER_CASE'] },
        { selector: 'function', format: ['camelCase', 'PascalCase'] },
        { selector: 'typeLike', format: ['PascalCase'] },
      ],
      '@typescript-eslint/default-param-last': 'error',
      '@typescript-eslint/dot-notation': 'error',
      '@typescript-eslint/no-array-constructor': 'error',
      '@typescript-eslint/no-dupe-class-members': 'error',
      '@typescript-eslint/no-empty-function': [
        'error',
        { allow: ['arrowFunctions', 'functions', 'methods'] },
      ],
      '@typescript-eslint/no-implied-eval': 'error',
      '@typescript-eslint/no-redeclare': 'error',
      '@typescript-eslint/no-shadow': 'error',
      '@typescript-eslint/no-unused-expressions': 'error',
      '@typescript-eslint/no-unused-vars': [
        'error',
        { args: 'after-used', caughtErrors: 'none', ignoreRestSiblings: true },
      ],
      '@typescript-eslint/no-useless-constructor': 'error',
      '@typescript-eslint/only-throw-error': 'error',
      '@typescript-eslint/return-await': ['error', 'in-try-catch'],
      'import-x/default': 'error',
      'import-x/extensions': [
        'error',
        'ignorePackages',
        { js: 'never', jsx: 'never', mjs: 'never', ts: 'never', tsx: 'never' },
      ],
      'import-x/namespace': 'error',
      'import-x/no-duplicates': 'warn',
      'import-x/no-extraneous-dependencies': [
        'error',
        {
          devDependencies: [
            '**/{__tests__,__mocks__}/**',
            '**/*{.,_}{test,spec}.{js,jsx,ts,tsx}',
            '**/test-*.{js,jsx,ts,tsx}',
          ],
          optionalDependencies: false,
        },
      ],
      'import-x/no-named-as-default': 'warn',
    },
  },
];
