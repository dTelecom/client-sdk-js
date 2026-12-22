import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    globals: true,
    environment: 'jsdom',
    clearMocks: true,
    fileParallelism: false,
    include: ['src/**/*.test.ts', 'test/**/*.test.{js,ts}'],
  },
});
