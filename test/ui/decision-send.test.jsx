import { once } from 'node:events';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import express from 'express';
import { it, expect } from 'vitest';
import { act, cleanup, renderHook } from '@testing-library/react';
import { useAnswer } from '../../src/components/first/shared/useAnswer.js';
import { resetNotifyState } from '../../src/components/cockpit/notify/useNotifyState.js';

const local = createRequire(join(process.cwd(), 'package.json'));
const { attachFleetRoutes } = local('./server/fleet-routes.js');

it('two sends before React updates make one request, with the draft kept on a changed posting', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'test-compose-send-'));
  const queue = join(dir, 'queue.jsonl');
  const request = globalThis.fetch;
  const prior = process.env.COMPOSE_API_TOKEN;
  const token = 'test-compose-send';
  const row = { id: 'test-cutoff', unit: 'TEST-DATE', version: '101', src: 'owner-queue' };
  const latest = JSON.stringify({ id: row.id, unit: row.unit, ts: 102, by: 'test', status: 'open', text: 'Which day?' }) + '\n';
  let server;
  try {
    writeFileSync(queue, latest);
    process.env.COMPOSE_API_TOKEN = token;
    const app = express();
    const writes = [];
    app.use(express.json());
    app.post('/api/fleet/owner-answer', (req, res, next) => { writes.push(req.body); next(); });
    attachFleetRoutes(app, { env: { HOME: dir, PATH: process.env.PATH }, ownerQueueFile: queue, warn: () => {} });
    server = app.listen(0, '127.0.0.1');
    await once(server, 'listening');
    const origin = 'http://127.0.0.1:' + server.address().port;
    globalThis.fetch = (url, options) => {
      const headers = new Headers(options.headers);
      headers.set('x-compose-token', token);
      return request(new URL(url, origin), { ...options, headers });
    };
    const { result } = renderHook(() => useAnswer({ row, action: { kind: 'reply', confirm: false } }));
    act(() => result.current.setDraft('Tuesday'));
    const { draft, offer } = result.current;
    await act(async () => { await Promise.all([offer({ label: draft }), offer({ label: draft })]); });
    expect(writes).toEqual([{ id: row.id, unit: row.unit, version: row.version, text: 'Tuesday' }]);
    expect(result.current.phase).toMatchObject({ phase: 'rejected', changed: true });
    expect(result.current.draft).toBe('Tuesday');
    expect(readFileSync(queue, 'utf8')).toBe(latest);
  } finally {
    cleanup();
    resetNotifyState();
    globalThis.fetch = request;
    if (prior === undefined) delete process.env.COMPOSE_API_TOKEN;
    else process.env.COMPOSE_API_TOKEN = prior;
    if (server?.listening) await new Promise(resolve => server.close(resolve));
    rmSync(dir, { recursive: true, force: true });
  }
});
