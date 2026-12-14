import { defineConfig } from 'vitest/config';

// Talks to the real ESI. Run: npm run verify:esi
export default defineConfig({ test: { include: ['tests/live/*.ts'], setupFiles: ['tests/setup.ts'], testTimeout: 900_000, hookTimeout: 300_000, disableConsoleIntercept: true, silent: false } });
