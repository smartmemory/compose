// The Roadmap room of a project without a roadmap (COMP-V2-ACCEPTANCE-FIXES-1, row 10).
import React from 'react';
import { afterEach, expect, it, vi } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import RoadmapReader from '../../src/components/roadmap/reader/RoadmapReader.jsx';
import { NO_ROADMAP_YET } from '../../lib/roadmap-start.js';

afterEach(() => { cleanup(); vi.unstubAllGlobals(); });
const answer = (status, body) => vi.stubGlobal('fetch', vi.fn(async (url) => (String(url).includes('/api/roadmap/reader')
  ? { ok: false, status, json: async () => body } : { ok: false, status: 404, json: async () => ({}) })));

it('says that there is none yet and how one starts, without a Retry', async () => {
  answer(404, { error: NO_ROADMAP_YET, code: 'NO_ROADMAP' });
  render(<RoadmapReader workspace="demo" />);
  expect(await screen.findByText(NO_ROADMAP_YET, { exact: false })).toBeTruthy();
  expect(screen.queryByRole('button', { name: 'Retry' })).toBeNull();
});

it('still offers a Retry when the roadmap could not be read', async () => {
  answer(500, { error: 'x' });
  render(<RoadmapReader workspace="demo" />);
  expect(await screen.findByText(/Source unavailable in this workspace/)).toBeTruthy();
  expect(screen.getByRole('button', { name: 'Retry' })).toBeTruthy();
});
