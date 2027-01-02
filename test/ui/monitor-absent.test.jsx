// A project without work records of its own: Monitor has no views to show and says so, and where the work is recorded.
import React from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { ActivityProfile } from '../../src/overview/monitor/ActivityProfile.jsx';
import { resetUnitIndex } from '../../src/lib/useUnitIndex.js';

const asOf = '2026-12-31T05:00:00Z';
let index;
beforeEach(() => {
  resetUnitIndex();
  index = { units: [{ id: 'ONE', lane: 'build', state: 'ready' }], projectLanes: [], projectQueues: false, asOf };
  vi.stubGlobal('fetch', vi.fn(async url => new Response(JSON.stringify(String(url).includes('/api/units/index') ? index : {}),
    { status: 200, headers: { 'content-type': 'application/json' } })));
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); resetUnitIndex(); history.replaceState(null, '', '/'); });

const monitor = (data = {}) => render(<ActivityProfile workspaceId="tools" data={{ efforts: [], ...data }} />);

it('says that the views are absent and that the work is recorded in another project', async () => {
  monitor({ workElsewhere: true });
  const line = await screen.findByRole('status');
  expect(line.textContent).toMatch(/no matching activity source, so Portfolio, Landscape, Command center and Activity are not shown/);
  expect(line.textContent).toMatch(/recorded in another project\. Open that project’s Monitor/);
  expect(screen.queryByRole('button')).toBeNull();
});

it('claims no other project when none is known', async () => {
  monitor();
  expect((await screen.findByRole('status')).textContent).not.toMatch(/another project/);
});

it('with a view in the address the same line can also clear it', async () => {
  history.replaceState(null, '', '/?monitorWorkspace=tools&monitorLayout=command');
  monitor({ workElsewhere: true });
  expect((await screen.findByRole('alert')).textContent).toMatch(/another project/);
  fireEvent.click(screen.getByRole('button', { name: 'Reset selection' }));
  expect(location.search).toBe('');
  expect(await screen.findByRole('status')).toBeTruthy();
});

it('a project whose own lists are still empty says that, not that it has no source', async () => {
  index = { units: [], projectLanes: ['build'], asOf };
  monitor();
  expect((await screen.findByRole('status')).textContent).toMatch(/hold no records yet, so Portfolio/);
});
