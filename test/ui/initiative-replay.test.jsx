// @vitest-environment node
// Real HTTP and Git records. Only resolve the browser's relative URL for jsdom.
// The server modules read their own files by new URL('../file', import.meta.url), which the jsdom environment turns into a
// page address. So this file runs as server code and puts the page up itself.
import { mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import express from 'express';
import { afterAll, expect, it } from 'vitest';
import { builtinEnvironments } from 'vitest/runtime';
import { attachInitiativePathsRoutes } from '../../server/initiative-paths-routes.js';
import { buildWorld, put } from '../fixtures/initiative-paths/build-world.js';

const page = await builtinEnvironments.jsdom.setup(globalThis, {});
afterAll(() => page.teardown(globalThis));
const { renderHook, waitFor } = await import('@testing-library/react');
const { resetInitiativePaths, useInitiativePaths } = await import('../../src/overview/useInitiativePaths.js');

it('waits for the live answer after a held reading, even when the previous live answer is still fresh', async () => {
  const home = mkdtempSync(join(tmpdir(), 'test_compose_initiative_replay_'));
  const original = globalThis.fetch;
  let server, hook, release;
  resetInitiativePaths();
  try {
    const world = buildWorld(home);
    const app = express();
    let reads = 0;
    app.use((req, res, next) => {
      if (req.query.revision || ++reads !== 2) return next();
      release = next;
    });
    attachInitiativePathsRoutes(app, { env: world.env, deps: { paths: () => world.paths() } });
    server = await new Promise((resolve) => {
      const listener = app.listen(0, '127.0.0.1', () => resolve(listener));
    });
    const origin = 'http://127.0.0.1:' + server.address().port;
    globalThis.fetch = (path, opts) => original(new URL(path, origin).href, opts);
    hook = renderHook((revision) => useInitiativePaths('alpha', { revision }));
    const { result, rerender } = hook;
    await waitFor(() => expect(result.current.id).toBeTruthy(), { timeout: 8000 });
    const live = result.current;
    expect(live.data.state).toBe('ready');
    put(home, { 'work/alpha/.compose/initiative-graph.json': '{malformed' });
    rerender(live.id);
    await waitFor(() => expect(result.current.data).toEqual(live.data));
    expect(result.current.held).toBe(true);
    rerender(null);
    await waitFor(() => expect(release).toBeTypeOf('function'));
    expect(result.current.loading).toBe(true);
    expect(result.current.data).toBeNull();
    release();
    release = undefined;
    await waitFor(() => expect(result.current.data?.state).toBe('invalid'));
    expect(result.current.held).toBe(false);
    expect(result.current.id).toBeNull();
  } finally {
    hook?.unmount();
    globalThis.fetch = original;
    resetInitiativePaths();
    release?.();
    if (server) await new Promise((resolve) => server.close(resolve));
    rmSync(home, { recursive: true, force: true });
  }
}, 20000);
