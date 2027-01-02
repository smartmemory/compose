import React from 'react';
import { afterEach, expect, it } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { currentSelection, heldOrigin, restoreHeld, heldSelection, HeldStepContext, HeldSteps, HeldStepCount } from '../../src/overview/HeldSteps.jsx';
import { heldPieces, heldSteps } from '../../src/overview/Alerts.jsx';

afterEach(cleanup);
const p = { id: 'report', unit: 'FEE-1', name: 'Monthly fees', state: 'held', text: 'Monthly fees: report missing',
  recorded: { number: 2, run: 'test-report', step: 'fees', at: '2026-12-31T10:00:00Z' } };
const e = { name: 'General ledger', id: 'test-ledger', state: 'you', pieces: [p, { ...p, state: 'moving', id: 'other' }] };
const alt = { id: 'test-history', name: 'April archive', state: 'held',
  pieces: [{ ...p, name: 'April fees', recorded: { ...p.recorded, run: 'test-april' } }] };
const data = { efforts: [e, alt] };
const selection = heldSelection({ p, e }, 'books');

it('counts held pieces across effort statuses, with no shortcut on missing or empty readings', () => {
  expect(heldSteps(data.efforts)).toBe(2);
  expect(heldPieces(data.efforts).map(item => item.e.id)).toEqual(['test-ledger', 'test-history']);
  const view = data => <HeldStepCount data={data} workspaceId="books" show={() => { throw Error('Unexpected drawer'); }} />;
  const { rerender } = render(view({ efforts: [], heldUnread: true }));
  expect(screen.getByText('Held steps unknown')).toBeTruthy();
  expect(screen.queryByRole('button')).toBeNull();
  rerender(view({ efforts: [] }));
  expect(screen.getByText('0 held steps')).toBeTruthy();
  expect(screen.queryByRole('button')).toBeNull();
});

it('only one step goes directly to the exact attempt, even with a decision on its effort', () => {
  let next;
  const show = item => { next = item; };
  const { rerender } = render(<HeldStepCount data={{ efforts: [e] }} show={show} workspaceId="books" />);
  fireEvent.click(screen.getByRole('button', { name: '1 held step' }));
  expect(next).toEqual(selection);
  rerender(<HeldStepContext {...next} data={{ ...data, heldUnread: true }} />);
  expect(screen.getByText(/General ledger · Needs you/)).toBeTruthy();
  expect(screen.getByText(/Only some work/)).toBeTruthy();
  rerender(<HeldStepContext {...next} data={data} error="offline" />);
  expect(screen.getByRole('status').textContent).toContain('Last known step');
});

it('the panel says where requests to the person are, and does not call held steps requests', () => {
  render(<HeldSteps data={data} workspaceId="books" show={() => {}} />);
  expect(screen.getByText('Held steps across this project. Requests to you are under Decisions.')).toBeTruthy();
  expect(screen.queryByText(/need your decision/)).toBeNull();
});

it('finds a held step by reason or effort, then updates the search in place if the reading changes', () => {
  let chosen;
  const view = data => <HeldSteps data={data} workspaceId="books" show={layer => { chosen = layer; }} />;
  const { rerender } = render(view(data));
  const search = text => fireEvent.change(screen.getByRole('searchbox'), { target: { value: text } });
  search('report missing');
  expect(screen.getAllByRole('button')).toHaveLength(2);
  search('APRIL ARCHIVE');
  fireEvent.click(screen.getByRole('button', { name: /April fees/ }));
  expect(chosen.e).toBe(alt);
  expect(chosen.p.recorded.run).toBe('test-april');
  rerender(view({ efforts: [e] }));
  expect(screen.getByText('No matching steps.')).toBeTruthy();
  search('monthly fees');
  expect(screen.getByRole('button').textContent).toContain('Attempt 2');
  rerender(view({ efforts: [] }));
  expect(screen.queryByRole('button')).toBeNull();
});

it.each([
  ['new attempt', { ...p, recorded: { ...p.recorded, number: 3 } }],
  ['new run', { ...p, recorded: { ...p.recorded, run: 'another' } }],
  ['reused number', { ...p, recorded: { ...p.recorded, at: '2027-01-01T04:00:00Z' } }],
  ['same name, different unit', { ...p, unit: 'TEST-2' }],
  ['disappeared step', null],
  ['ambiguous step', p, 'books', true],
  ['project change', p, 'other'],
])('never substitutes work on refresh after a %s', (_, item, workspace = 'books', twice = false) => {
  const pieces = item ? (twice ? [item, item] : [item]) : [];
  const result = currentSelection(selection, { efforts: [{ ...e, pieces }, alt] }, workspace);
  expect(result).toEqual({ kind: 'Missing held step' });
});

it('the same attempt can progress and reports the new state while the detail remains open', () => {
  const step = { ...p, state: 'done' };
  const result = currentSelection(selection, { efforts: [{ ...e, pieces: [step] }] }, 'books');
  expect(result.p).toEqual(step);
  render(<HeldStepContext {...result} data={data} />);
  expect(screen.getByRole('status').textContent).toContain('Done');
});

it('restores a search only for the same round trip and holds no task copy in the return information', () => {
  const decision = { id: 'format', version: 'test' };
  const stack = [{ kind: 'Held steps' }, { ...selection, query: 'Monthly', back: { scroll: 420 } }];
  const origin = heldOrigin(stack, decision);
  expect(origin).not.toHaveProperty('p');
  expect(origin).not.toHaveProperty('e');
  expect(restoreHeld(origin, { ...decision }, { p, e }, 'books', document)).toBeNull();
  expect(restoreHeld(origin, decision, { p, e }, 'other', document)).toBeNull();
  expect(restoreHeld(origin, decision, { p, e }, 'books', document)).toMatchObject([
    { kind: 'Held steps', query: 'Monthly' }, { kind: 'Step', p, e, back: { scroll: 420 } },
  ]);
});
