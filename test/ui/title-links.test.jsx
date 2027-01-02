// A roadmap title can hold markdown links. Where it is shown as plain text, only the words of a link are read.
import React from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { linkWords, markdownToPlain } from '../../src/lib/markdownPlain.js';
import { LatestChange } from '../../src/overview/LatestChange.jsx';
import { Feature } from '../../src/components/roadmap/reader/Feature.jsx';
import { catalog } from '../../src/components/roadmap/reader/model.js';
import CommandPalette from '../../src/components/vision/shared/CommandPalette.jsx';
import { useVisionStore } from '../../src/components/vision/useVisionStore.js';
import { resetUnitIndex } from '../../src/lib/useUnitIndex.js';

const LINKED = '[Harbor board](docs/features/HB-1/plan.md) with [tides](docs/tides.md)';
beforeEach(() => {
  resetUnitIndex();
  useVisionStore.setState({ items: [{ id: 'i1', title: LINKED, type: 'feature', status: 'planned' }], gates: [], sessions: [] });
  vi.stubGlobal('fetch', vi.fn(async () => new Response('{}', { status: 200, headers: { 'content-type': 'application/json' } })));
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); resetUnitIndex(); });
const raw = () => document.body.innerHTML.includes('](docs');

it('keeps the words of a link and everything that is not a link', () => {
  expect(linkWords(LINKED)).toBe('Harbor board with tides');
  expect(linkWords('[P1] keep [brackets] and (words)')).toBe('[P1] keep [brackets] and (words)');
  expect(linkWords('[![logo](a.png)](b.md)')).toBe('logo');
  expect(linkWords(undefined)).toBeUndefined();
  expect(markdownToPlain('[![logo](a.png)](b.md) # Head [one][ref]')).toBe('logo Head one');
});

it('the last roadmap change names the work without link code', () => {
  const plan = { priority: 'P1', phase: 'Now', depends_on: [], status: 'PLANNED' };
  const history = { events: [], invalid: 0, hasLog: true, next: null, revisions: [
    { sha: 'b'.repeat(40), ts: '2026-12-30T10:00:00Z', actor: 'Ann', reason: 'plan', base: null, omitted: [], changes: [
      { id: 'F-1', before: { ...plan, title: LINKED }, after: { ...plan, title: LINKED, depends_on: ['F-3'] } },
      { id: 'F-2', before: null, after: { ...plan, title: '[Dock](docs/dock.md)' } }] }] };
  const features = [{ id: 'F-1', title: LINKED }, { id: 'F-2', title: '[Dock](docs/dock.md)' }, { id: 'F-3', title: '[Pier](docs/pier.md)' }];
  render(<LatestChange workspaceId="ws" roadmap={{ status: 'ready', history, features }} />);
  expect(screen.getByText('Harbor board with tides')).toBeTruthy();
  expect(screen.getByText('Same step also changed: Dock')).toBeTruthy();
  expect(screen.getByText(/Pier/)).toBeTruthy();
  expect(raw()).toBe(false);
});

it('the roadmap inspector shows the words in its heading, its child items and its relations', () => {
  const row = (id, title, more = {}) => ({ id, title, status: 'PLANNED', depends_on: [], files: {}, source: { file: 'ROADMAP.md' }, ...more });
  const features = [row('F-1', LINKED, { depends_on: ['F-2'], itemLevel: 'feature' }),
    row('F-2', '[Dock](docs/dock.md)'), row('F-4', '[Crane](docs/crane.md)', { itemLevel: 'task', itemParent: 'F-1' })];
  const data = { project: 'ws', revision: 'abcdef012345', blocks: [], tasks: [], features };
  const index = catalog(features);
  render(<Feature workspace="ws" data={data} go={() => {}} tab="list" index={index} selected={index.resolve('F-1')} />);
  expect(screen.getByRole('heading', { name: 'Harbor board with tides' })).toBeTruthy();
  expect(screen.getByRole('button', { name: 'F-2' }).title).toBe('Dock');
  expect(document.body.textContent).toContain('Crane');
  expect(raw()).toBe(false);
});

it('Find work lists the words and still finds the title', async () => {
  render(<CommandPalette open workspaceId="ws" onClose={() => {}} />);
  fireEvent.change(screen.getByLabelText('Search Compose'), { target: { value: 'harbor' } });
  expect(await screen.findByText('Harbor board with tides')).toBeTruthy();
  expect(raw()).toBe(false);
});
