/** OWNER 2027-01-02: "the roadmap Graph should open with Fit applied". A view a person chose is then left alone. */
import React from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { ProjectMap } from '../../src/components/roadmap/reader/ProjectMap.jsx';
import { catalog } from '../../src/components/roadmap/reader/model.js';

// A long chain: far wider than the window, so the whole of it is smaller than readable text.
const features = Array.from({ length: 30 }, (_, i) => ({
  id: 'A-' + i, parent: 'g', title: 'Step ' + i, status: i % 2 ? 'PLANNED' : 'BLOCKED', depends_on: i ? ['A-' + (i - 1)] : [],
}));
const index = catalog(features);
const data = { blocks: [{ id: 'g', title: 'Group' }] };
const view = (route, rows = data) => <ProjectMap index={index} data={rows} route={{ scale: 'features', ...route }} go={() => {}} />;

let width, watched;
beforeEach(() => {
  [width, watched] = [1000, new Set()];
  vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockImplementation(() => width);
  vi.stubGlobal('ResizeObserver', class {
    constructor(told) { this.told = told; }
    observe() { watched.add(this.told); }
    disconnect() { watched.delete(this.told); }
  });
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

const zoom = () => screen.getByRole('button', { name: 'Actual size' }).textContent;
const press = (name) => fireEvent.click(screen.getByRole('button', { name }));
const resize = (to) => act(async () => { width = to; for (const told of [...watched]) told([]); });

/** What the Fit button gives in this window. */
function fitted() {
  const before = zoom();
  press('Fit');
  return [before, zoom()];
}

it('opens fitted, and a filter that loads another graph is fitted again', () => {
  const page = render(view({}));
  const [opened, fit] = fitted();
  expect(parseInt(fit)).toBeLessThan(68);
  expect(opened).toBe(fit);

  press('Zoom in');
  expect(zoom()).not.toBe(fit);
  page.rerender(view({ status: 'BLOCKED' }));
  const [again, filtered] = fitted();
  expect(again).toBe(filtered);
});

it('a zoom that a person chose stays through a refresh of the same data and a resize', async () => {
  const page = render(view({}));
  press('Zoom in');
  const chosen = zoom();
  page.rerender(view({}, { blocks: [...data.blocks] }));
  await resize(600);
  expect(zoom()).toBe(chosen);
});

it('a graph nobody touched stays fitted when the window changes', async () => {
  render(view({}));
  const first = zoom();
  await resize(600);
  const [after, fit] = fitted();
  expect(after).toBe(fit);
  expect(after).not.toBe(first);
});
