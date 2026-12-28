import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { it } from 'node:test';
import express from 'express';

import { attachDecisionsRoutes } from '../server/decisions-routes.js';

it('reads one complete cited line from the same ledger as the Decisions feed', async () => {
  const opsRoot = await mkdtemp(join(tmpdir(), 'ops-uiw-n2-ledger-'));
  const path = 'coordination/ledger.md';
  const line = 22710;
  const text = '  Exact citation with Unicode: 界  ';
  const app = express();
  let server;
  try {
    await mkdir(join(opsRoot, 'coordination'));
    await writeFile(join(opsRoot, path), 'Earlier entry\r\n'.repeat(line - 1) + text + '\r\n\r\nFinal entry');
    attachDecisionsRoutes(app, { env: {}, deps: { opsRoot, hostRoot: opsRoot, dataDir: () => opsRoot } });
    server = app.listen(Number(process.env.COMPOSE_LEDGER_LINE_TEST_PORT || 0), '127.0.0.1');
    await once(server, 'listening');
    const get = (params, headers) => fetch(
      `http://127.0.0.1:${server.address().port}/api/decisions/ledger-line?${new URLSearchParams(params)}`,
      { headers },
    );
    const response = await get({ path, line });
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), { line, text });
    assert.deepEqual(await (await get({ path, line: line + 1 })).json(), { line: line + 1, text: '' });
    assert.deepEqual(await (await get({ path, line: line + 2 })).json(), { line: line + 2, text: 'Final entry' });
    assert.equal((await get({ path, line: line + 3 })).status, 404);
    assert.equal((await get({ path, line: '0' })).status, 400);
    assert.equal((await get({ path: '../other.md', line })).status, 404);
    assert.equal((await get({ path, line }, { origin: 'https://example.invalid' })).status, 403);
  } finally {
    if (server) await new Promise((resolve) => server.close(resolve));
    await rm(opsRoot, { recursive: true, force: true });
  }
});
