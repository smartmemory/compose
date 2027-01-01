// Run Monitor's actual history hook through the HTTP reader with a temporary portfolio.
import React from 'react';
import express from 'express';
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { once } from 'node:events';
import { expect, test } from 'vitest';
import { render, screen, waitFor, cleanup } from '@testing-library/react';
import { createRequire } from 'node:module';
import { useHistory } from '../../src/components/roadmap/reader/useHistory.js';
import { ProductMonitor } from '../../src/overview/monitor/ProductMonitor.jsx';
import { inspectIndex } from '../../src/overview/monitor/profile.js';

const { attachReader } = createRequire(join(process.cwd(), 'package.json'))('./server/roadmap-reader.js');

function project(root) {
  mkdirSync(join(root, '.compose'));
  const manifest = { version: 1, products: [{ id: 'globe', name: 'Atlas', root: 'atlas' }] };
  writeFileSync(join(root, '.compose/roadmap-portfolio.json'), JSON.stringify(manifest));
  const dir = join(root, 'atlas/docs/features/MAP-1');
  mkdirSync(dir, { recursive: true });
  const record = { code: 'MAP-1', description: 'Show routes', status: 'PLANNED', level: 'feature', links: [] };
  writeFileSync(join(dir, 'feature.json'), JSON.stringify(record));
}

const asOf = '2026-12-31T05:00:00Z';
const unit = { lane: 'build', state: 'review', dispatchedAt: asOf };
const read = inspectIndex({ asOf, projectLanes: ['build'], units: [
  { ...unit, id: 'ONE', roadmapId: 'MAP-1', title: 'Map' },
  { ...unit, id: 'TWO', product: 'Atlas', project: 'Atlas', title: 'Read a route' },
] });

function Room({ id }) {
  const roadmap = useHistory(id);
  return <ProductMonitor workspaceId={id} selection={{ layout: 'command', product: 'globe' }} read={read} roadmap={roadmap} />;
}

test('the product directory reaches Monitor and returning after a different workspace failed reads it again', async () => {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'compose-monitor-directory-')));
  const app = express(), fetch = globalThis.fetch;
  let server;
  try {
    project(root);
    const seen = [];
    app.use((req, res, next) => {
      const id = req.get('X-Compose-Workspace-Id');
      seen.push([req.method, id, req.path]);
      if (id === 'first') req.workspace = { root, id };
      next();
    });
    attachReader(app);
    server = app.listen(0, '127.0.0.1');
    await once(server, 'listening');
    // Node fetch needs an absolute URL. All responses come from the application route.
    const host = 'http://127.0.0.1:' + server.address().port;
    globalThis.fetch = (path, opts) => {
      if (!path.startsWith('/api/roadmap/reader')) throw new Error('Unexpected route');
      return fetch(host + path, opts);
    };
    const { rerender } = render(<Room id="first" />);
    await screen.findByText('Read a route');
    expect(screen.getByText(/^2 records/)).toBeTruthy();
    expect(screen.getByText('Atlas', { selector: 'option' }).value).toBe('globe');
    rerender(<Room id="second" />);
    expect(screen.queryByText('Read a route')).toBeNull();
    await screen.findByRole('alert');
    expect(screen.queryByText('Read a route')).toBeNull();
    rerender(<Room id="first" />);
    await waitFor(() => expect(seen.filter(([method, id, path]) =>
      method === 'GET' && id === 'first' && path.endsWith('/history'))).toHaveLength(2));
    await screen.findByText('Read a route');
    expect(screen.queryByRole('alert')).toBeNull();
    expect(screen.getByText(/Roadmap links read/)).toBeTruthy();
  } finally {
    cleanup();
    globalThis.fetch = fetch;
    if (server) {
      server.closeAllConnections();
      await new Promise(resolve => server.close(resolve));
    }
    rmSync(root, { recursive: true, force: true });
  }
});
