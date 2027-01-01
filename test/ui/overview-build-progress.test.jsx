import React from 'react';
import { afterEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';

vi.mock('../../src/components/ExpandVisual.jsx', () => ({ default: ({ name }) => <button>Expand {name}</button> }));

import { PathView } from '../../src/overview/Paths.jsx';
import { Detail } from '../../src/overview/Work.jsx';
import { shortNames } from '../../src/overview/stepNames.js';

afterEach(cleanup);

const SHARED = 'Join the finished lanes and prepare the release candidate';
const piece = (id, name, extra = {}) => ({ id, name, state: 'wait', ...extra });
const wave = (pieces) => ({ id: 'W-1', kind: 'wave', name: 'Wave one', state: 'moving', pieces });
const pieces = [
  piece('W-1#journey', 'Journey through the product'),
  piece('W-1#integrate', SHARED),
  piece('W-1#fix_round', SHARED),
  piece('W-1#s4', SHARED, { workflow: { run: 'r', step: 'full_run', wave: 'W-1' } }),
];
const edges = [['journey', 'integrate'], ['integrate', 'fix_round'], ['fix_round', 's4']]
  .map(([from, to]) => ({ from: 'W-1#' + from, to: 'W-1#' + to, kind: 'after' }));
const show = (compact) => render(
  <PathView data={{ efforts: [wave(pieces)], edges }} compact={compact} open={() => {}} choose={() => {}} go={() => {}}
    plan={[]} toggle={() => {}} />);
const node = (container, id) => container.querySelector('.canvas [data-step="W-1#' + id + '"]');

it('Monitor calls the graph Build progress and draws arrows toward the following step', () => {
  const { container } = show(true);
  expect(screen.getByRole('heading', { name: 'Build progress' })).toBeTruthy();
  expect(screen.getByRole('button', { name: 'Expand Build progress' })).toBeTruthy();
  expect(screen.getByRole('combobox', { name: 'Select effort for build progress' })).toBeTruthy();
  expect(container.textContent).not.toMatch(/Dependency path/);
  expect(screen.getByText('A → B means A comes before B')).toBeTruthy();
  expect(container.querySelector('[marker-start]')).toBeNull();
  const arrows = container.querySelectorAll('.canvas [marker-end]');
  expect(arrows).toHaveLength(3);
  expect([...arrows].map((arrow) => arrow.querySelector('title').textContent)).toEqual([
    pieces[0].name + ' comes before Integrate', 'Integrate comes before Fix round', 'Fix round comes before Full run',
  ]);
  // The curve starts at the prerequisite, so its end marker points at the following step.
  const [from, to] = [arrows[0].getAttribute('d').match(/^M([\d.]+)/)[1], arrows[0].getAttribute('d').match(/ ([\d.]+) [\d.]+$/)[1]];
  expect(Number(from)).toBeLessThan(Number(to));
});

it('the planner keeps its dependency wording and arrows', () => {
  const { container } = show(false);
  expect(screen.getByRole('heading', { name: 'Recorded dependencies' })).toBeTruthy();
  expect(screen.getByRole('button', { name: 'Expand Dependency path' })).toBeTruthy();
  expect(screen.getByText('A → B means A depends on B')).toBeTruthy();
  expect(container.querySelector('[marker-end]')).toBeNull();
  expect(container.querySelectorAll('.canvas [marker-start]')).toHaveLength(3);
});

it('steps that share a title are told apart, with the full name on hover and for screen readers', () => {
  const { container } = show(true);
  expect(['integrate', 'fix_round', 's4'].map((id) => node(container, id).textContent))
    .toEqual(['Integrate', 'Fix round', 'Full run']);
  expect(node(container, 'journey').textContent).toBe('Journey through the product');
  for (const attr of ['title', 'aria-label']) {
    expect(node(container, 'integrate').getAttribute(attr)).toContain('Integrate');
    expect(node(container, 'integrate').getAttribute(attr)).toContain(SHARED);
  }
  const row = container.querySelector('.smallPath [data-step="W-1#fix_round"]');
  expect(row.querySelector(':scope > span:last-child').firstChild.textContent).toBe('Fix round');
  expect(row.textContent).toContain(SHARED);
  expect(row.textContent).toContain('After Integrate');
  expect(row.getAttribute('aria-label')).toContain(SHARED);
});

it('the step drawer says which step was opened and keeps its full title', () => {
  render(<Detail p={{ ...pieces[1], text: 'line', cites: [], waits: [] }} e={wave(pieces)} open={() => {}}
    data={{ efforts: [wave(pieces)], edges, links: [], workElsewhere: true }} plan={[]} toggle={() => {}} />);
  expect(screen.getByRole('heading', { name: SHARED })).toBeTruthy();
  expect(screen.getByText('Workflow step · Integrate')).toBeTruthy();
});

it('names only the steps that cannot be told apart', () => {
  const names = (list) => Object.fromEntries(shortNames({ id: 'W-1', pieces: list }));
  expect(names([piece('W-1#a', 'API review'), piece('W-1#b', 'UI review')])).toEqual({});
  // An opaque unit id as a title gives way to the step's own name.
  expect(names([piece('W-1#learning', 'COMP-V9-NEXT-LEARNING-1')])).toEqual({ 'W-1#learning': 'Learning' });
  // A long repeated start with no usable step name keeps only what differs.
  expect(names([
    piece('U-1', 'Make the saved planning proposals readable on phones'),
    piece('U-2', 'Make the saved planning proposals readable in exports'),
  ])).toEqual({ 'U-1': 'on phones', 'U-2': 'in exports' });
  // A number or a code is never a label.
  expect(names([piece('W-1#2', SHARED), piece('W-1#s3', SHARED)])).toEqual({});
});

it('the links of the step under the pointer are drawn over the others', () => {
  const { container } = show(true);
  const last = () => [...container.querySelectorAll('.canvas [marker-end]')].at(-1).querySelector('title').textContent;
  expect(last()).toBe('Fix round comes before Full run');
  fireEvent.mouseEnter(node(container, 'journey'));
  expect(last()).toBe(pieces[0].name + ' comes before Integrate');
});
