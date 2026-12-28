/** An open graph stays in sight when its window gets another size, and a place that a person chose stays (report-fix13, open points). */
import React from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { act, cleanup, render, waitFor } from '@testing-library/react';
import { fakeCanvas } from './fake-canvas.js';
import GraphView from '../../src/components/vision/GraphView.jsx';
import { DialogProvider } from '../../src/components/ui/DialogProvider.jsx';

const items = [
  { id: 'a', title: 'Totals', status: 'planned', group: 'g' }, { id: 'b', title: 'Export', status: 'planned', group: 'g' },
  { id: 'c', title: 'Mail', status: 'planned', group: 'g' },
];
let width, height, watched;
beforeEach(() => {
  fakeCanvas();
  sessionStorage.clear();
  [width, height] = [1440, 850];
  watched = new Set();
  vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockImplementation(() => width);
  vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockImplementation(() => height);
  vi.stubGlobal('ResizeObserver', class {
    constructor(told) { this.told = told; }
    observe() { watched.add(this.told); }
    unobserve() {}
    disconnect() { watched.delete(this.told); }
  });
  globalThis.fetch = vi.fn(async () => new Response('{}'));
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

async function open(props) {
  const { container } = render(<DialogProvider><GraphView items={items} connections={[]} onSelect={() => {}} readOnly {...props} /></DialogProvider>);
  const graph = () => [...container.querySelectorAll('div')].find((el) => el._cyreg?.cy)?._cyreg.cy;
  await waitFor(() => expect(graph()?.nodes('[status]').length).toBe(3));
  await act(async () => {});
  return graph();
}
const resize = (w, h) => act(async () => { [width, height] = [w, h]; for (const told of [...watched]) told([]); });
const middle = (cy) => { const box = cy.elements().renderedBoundingBox(); return [(box.x1 + box.x2) / 2, (box.y1 + box.y2) / 2]; };
/** The point of the drawing that stands in the middle of the window. */
const looksAt = (cy) => [(cy.width() / 2 - cy.pan().x) / cy.zoom(), (cy.height() / 2 - cy.pan().y) / cy.zoom()];
const near = (got, want) => got.forEach((n, i) => expect(Math.abs(n - want[i])).toBeLessThan(40));

it('the drawing is in the middle again after 1440 to 390, and after 390 to 1024', async () => {
  const cy = await open();
  near(middle(cy), [720, 425]);
  await resize(390, 700);
  near(middle(cy), [195, 350]);
  await resize(1024, 700);
  near(middle(cy), [512, 350]);
});

it('a place that a person moved to stays in the middle, with its zoom', async () => {
  const cy = await open();
  await act(async () => { cy.zoom(2); cy.pan({ x: -300, y: -100 }); });
  const before = looksAt(cy);
  await resize(390, 700);
  expect(cy.zoom()).toBe(2);
  looksAt(cy).forEach((n, i) => expect(n).toBeCloseTo(before[i], 3));
});

it('with a picked item the drawing does not jump: what was in the middle stays there', async () => {
  const cy = await open({ selectedItemId: 'a' });
  await waitFor(() => expect(cy.animated()).toBe(false)); // the page moves to the picked item first
  const [before, zoom] = [looksAt(cy), cy.zoom()];
  await resize(1000, 850);
  expect(cy.zoom()).toBe(zoom);
  looksAt(cy).forEach((n, i) => expect(n).toBeCloseTo(before[i], 3));
});

it('a window that changes while the page still moves to the picked item: the item ends in the middle', async () => {
  const cy = await open({ selectedItemId: 'a' });
  await resize(390, 700);
  await waitFor(() => expect(cy.animated()).toBe(false));
  const at = cy.$id('a').renderedPosition();
  expect(at.x).toBeCloseTo(195, 3);
  expect(at.y).toBeCloseTo(350, 3);
});

it('a hidden graph is left alone', async () => {
  const cy = await open();
  const pan = { ...cy.pan() };
  await resize(0, 0);
  expect(cy.pan()).toEqual(pan);
});
