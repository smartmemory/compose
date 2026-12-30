import { availableParallelism } from 'node:os';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    environment: 'node',
    // Owner rule: at most 4 test workers (the default is every core; 11 workers drove the load to ~30 on 2026-11-03).
    // Two cores stay free for Vite itself and for the servers the tests start: with 4 workers on 4 slow cores, waits ran out at random.
    maxWorkers: Math.min(4, Math.max(1, availableParallelism() - 2)),
    include: ['tests/**/*.test.js'],
    // Silence the expected `emitDrift` WARN that several golden fixtures trip on
    // purpose (override-vs-rollup divergence). See the setup file for rationale.
    setupFiles: ['./test/suppress-expected-drift.js'],
  },
});
