import React from 'react';
import { afterEach, expect, it, vi } from 'vitest';
import { cleanup, render } from '@testing-library/react';

vi.mock('../../src/components/ExpandVisual.jsx', () => ({ default: () => null }));

import { PathView } from '../../src/overview/Paths.jsx';

afterEach(cleanup);

// A card is centred on its place. 55px is the .node height in details.css.
const CARD_HEIGHT = 55;

function drawn(links) {
  const ids = [...new Set(links.flat())];
  const pieces = ids.map((id) => ({ id, name: 'Step ' + id, state: 'wait' }));
  const edges = links.map(([from, to]) => ({ from, to, kind: 'after' }));
  const effort = { id: 'E', kind: 'wave', name: 'Made-up effort', state: 'moving', pieces };
  const { container } = render(
    <PathView data={{ efforts: [effort], edges }} compact open={() => {}} choose={() => {}} go={() => {}}
      plan={[]} toggle={() => {}} />);
  const svg = container.querySelector('.canvas svg');
  const width = Number(svg.getAttribute('viewBox').split(' ')[2]);
  const height = Number(svg.getAttribute('height'));
  const cards = new Map([...container.querySelectorAll('.canvas [data-step]')].map((node) => {
    const x = (parseFloat(node.style.left) / 100) * width, y = parseFloat(node.style.top);
    const half = ((parseFloat(node.style.width) / 100) * width) / 2;
    return [node.dataset.step, { left: x - half, right: x + half, top: y - CARD_HEIGHT / 2, bottom: y + CARD_HEIGHT / 2 }];
  }));
  const lines = new Map([...svg.querySelectorAll(':scope > path')].map((path) =>
    [path.querySelector('title').textContent.replace(/Step /g, '').replace(' comes before ', '>'), path.getAttribute('d')]));
  return { cards, lines, height };
}

/** Points along a path made of absolute M, C and L commands. */
function points(d) {
  const out = [];
  let at;
  for (const [, command, rest] of d.matchAll(/([MCL])([^MCL]*)/g)) {
    const n = rest.trim().split(/[\s,]+/).map(Number);
    if (command === 'M') { at = n; out.push(at); continue; }
    const [c1, c2, end] = command === 'C' ? [n.slice(0, 2), n.slice(2, 4), n.slice(4)] : [at, n, n];
    for (let i = 1; i <= 200; i++) {
      const t = i / 200, u = 1 - t;
      out.push([0, 1].map((k) => u * u * u * at[k] + 3 * u * u * t * c1[k] + 3 * u * t * t * c2[k] + t * t * t * end[k]));
    }
    at = end;
  }
  return out;
}

function hidden({ cards, lines, height }) {
  const found = [];
  for (const [link, d] of lines) {
    const ends = link.split('>');
    for (const [x, y] of points(d)) {
      if (y < 0 || y > height) found.push(link + ' leaves the drawing');
      for (const [id, box] of cards) {
        if (!ends.includes(id) && x >= box.left && x <= box.right && y >= box.top && y <= box.bottom)
          found.push(link + ' runs behind ' + id);
      }
    }
  }
  return [...new Set(found)];
}

it('links over one and over two levels pass between or beside the cards in the way', () => {
  // Level 1 is a full column of three, level 2 holds one card in the middle.
  const graph = drawn([['a', 'b1'], ['a', 'b2'], ['a', 'b3'], ['b2', 'c'], ['c', 'd'], ['a', 'c'], ['b1', 'd'], ['a', 'd']]);
  expect(graph.lines.size).toBe(8);
  expect(hidden(graph)).toEqual([]);
});

it('goes round a column of two and a lone card on the straight line', () => {
  const graph = drawn([['a', 'b1'], ['a', 'b2'], ['b1', 'c'], ['c', 'd'], ['a', 'd'], ['b2', 'd']]);
  expect(hidden(graph)).toEqual([]);
});

it('draws a link to the very next level as one curve between the two card edges', () => {
  const { lines } = drawn([['a', 'b'], ['b', 'c'], ['a', 'c']]);
  expect(lines.get('a>b')).toBe('M183.5 91 C206 91 206 91 228.5 91');
});
