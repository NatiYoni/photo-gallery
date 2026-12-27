import { defineConfig } from 'vitest/config';

// Needs a real Redis, so it is not part of `npm test`. See docs/SETUP.md.
export default defineConfig({
  test: { include: ['tests/**/*.e2e.ts'], testTimeout: 20_000 },
});
