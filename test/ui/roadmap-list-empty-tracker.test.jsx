/** A06-N4: Roadmap, List of a project whose roadmap has entries never says that there are none. */
import React from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { act, cleanup, render, screen } from '@testing-library/react';

vi.mock('../../src/contexts/WorkspaceContext.jsx', () => ({ useWorkspace: () => ({ workspace: { id: 'demo' }, error: null }) }));
vi.mock('../../src/components/roadmap/reader/RoadmapReader.jsx', () => ({ default: ({ classic }) => <div>the roadmap list{classic}</div> }));
import RoadmapRoom from '../../src/components/roadmap/reader/RoadmapRoom.jsx';
import { useVisionStore } from '../../src/components/vision/useVisionStore.js';

const answer = (status, body) => vi.stubGlobal('fetch', vi.fn(async () => ({ ok: status === 200, status, json: async () => body })));
const room = async (listEmpty = true) => { render(<RoadmapRoom entry="tree" listEmpty={listEmpty} listTools={<p>No items yet</p>} />); await act(async () => {}); };
beforeEach(() => { history.replaceState({}, '', '/?view=tree'); useVisionStore.setState({ snapshotWorkspace: 'demo' }); });
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

it('an empty tracker shows the list of the roadmap, and the tracker on request', async () => {
  answer(200, { features: [{ id: 'RD-1' }] });
  await room();
  expect(await screen.findByText('the roadmap list')).toBeTruthy();
  await act(async () => {});
  expect(screen.queryByText('No items yet')).toBeNull();
  await act(async () => screen.getByRole('button', { name: 'Tracker list' }).click());
  expect(screen.getByText('No items yet')).toBeTruthy();
});

it('a roadmap that cannot be read is said there, never "no items"', async () => {
  answer(500, {});
  await room();
  expect(await screen.findByText('the roadmap list')).toBeTruthy();
});

it('without a roadmap, before the items are there, and with items the tracker stays', async () => {
  answer(404, { code: 'NO_ROADMAP', error: 'none' });
  await room();
  expect(await screen.findByText('No items yet')).toBeTruthy();
  cleanup();
  answer(200, { features: [{ id: 'RD-1' }] });
  await room(false);
  expect(screen.getByText('No items yet')).toBeTruthy();
  cleanup();
  useVisionStore.setState({ snapshotWorkspace: null });
  await room();
  expect(screen.getByText('No items yet')).toBeTruthy();
});
