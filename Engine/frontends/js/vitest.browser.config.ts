import { defineConfig } from 'vitest/config';

// Needs the engine builds (scripts/buildJs.sh) and a Chromium.
export default defineConfig({
    test: { include: ['test/browser/**/*.test.ts'], testTimeout: 90_000, hookTimeout: 60_000, fileParallelism: false },
});
