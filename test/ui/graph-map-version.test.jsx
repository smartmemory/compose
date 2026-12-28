/**
 * The page says for which map saved card positions were made (B-GL1), and the project map shows its version (B-PG).
 */
import React from 'react';
import { afterEach, expect, it, vi } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';

vi.mock('../../src/components/vision/GraphView.jsx', () => ({ default: () => null }));
const { default: SavedLayoutNote } = await import('../../src/components/vision/SavedLayoutNote.jsx');
const { default: ProjectGraphView } = await import('../../src/components/vision/ProjectGraphView.jsx');

afterEach(() => { cleanup(); vi.unstubAllGlobals(); });
const NOW = 'a'.repeat(14), OLD = 'b'.repeat(14);
const note = (madeFor, used = true) => {
  cleanup();
  render(<SavedLayoutNote layout={{ project: 'here', madeFor }} version={NOW} used={used} />);
  return screen.queryByTestId('graph-layout-note')?.textContent ?? null;
};

it('says that the map has changed, or that nobody recorded the map, and nothing when they fit', () => {
  expect(note({ project: 'here', version: NOW })).toBeNull();
  expect(note({ project: 'here', version: OLD })).toContain('The map has changed since');
  expect(note({ project: 'there', version: NOW })).toContain('another project');
  expect(note(null)).toContain('unknown');
  expect(note({ project: 'here', version: OLD }, false)).toBeNull();
});

it('shows the version of a project map, and none when the answer names none', async () => {
  let graph = { revision: '0123456789abcdef', items: [], connections: [], focus: { modules: [] } };
  vi.stubGlobal('fetch', vi.fn(async () => ({ ok: true, status: 200, json: async () => graph })));
  render(<ProjectGraphView project="suite" />);
  expect((await screen.findByTestId('project-graph-version')).textContent).toBe('Map version 01234567');
  cleanup();
  graph = { ...graph, revision: undefined };
  render(<ProjectGraphView project="suite" />);
  expect((await screen.findByTestId('project-graph-counts')).textContent).toContain('0 items');
  expect(screen.queryByTestId('project-graph-version')).toBeNull();
});
