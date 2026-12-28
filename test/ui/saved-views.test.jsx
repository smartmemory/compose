/** Named views kept in this tab (COMP-ROOM-PROJECT, R01): the store, what it may hold, and the drawer. */
import React from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { draftSlot, readDraft, saveDraft } from '../../src/lib/formDraft.js';
import { keepRuns, readRuns } from '../../src/components/cockpit/runsMemory.js';
import { setWorkspaceId } from '../../src/lib/wsFetch.js';
import useKeptFilter from '../../src/lib/useKeptFilter.js';
import { keepView, readViews, removeView, restorePlace, takePlace } from '../../src/lib/savedViews.js';
import SavedViews from '../../src/components/cockpit/SavedViews.jsx';

const filter = (ws, ...place) => draftSlot(ws, 'filter', ...place);
const place = (more = {}) => ({ ...takePlace({ workspace: 'one', root: '/w/one', view: 'build-history' }), label: 'Build › History', ...more });

beforeEach(() => {
  sessionStorage.clear();
  setWorkspaceId('one');
  window.history.replaceState(null, '', '/?view=build-history');
});
afterEach(() => { cleanup(); setWorkspaceId(null); vi.restoreAllMocks(); });

it('keeps the address, the filters, the decisions list and the runs of one project, never the text of a form', () => {
  saveDraft(filter('one', 'past builds', 'search'), { value: 'totals' }, 'kept');
  saveDraft(filter('two', 'past builds', 'search'), { value: 'of another project' }, 'kept');
  saveDraft(draftSlot('/w/one', 'decisions'), { scope: 'all', deciders: '', standing: '', q: 'price' }, 'all');
  saveDraft(draftSlot('one', 'create item'), { title: 'half typed secret' });
  saveDraft(draftSlot('one', 'gate comment', 'g1'), 'half typed comment');
  keepRuns('one', { filter: 'failed', query: 'pay', run: { id: 'run-1' } });
  expect(keepView('one', 'Failed totals', place()).error).toBeUndefined();

  const raw = sessionStorage.getItem('compose:saved-views:one');
  expect(raw).toContain('totals');
  expect(raw).not.toMatch(/half typed|another project/);

  saveDraft(filter('one', 'past builds', 'search'), { value: 'other' }, 'kept');
  saveDraft(filter('one', 'sessions', 'search'), { value: 'set later' }, 'kept');
  saveDraft(draftSlot('/w/one', 'decisions'), { scope: 'mine', q: '' }, 'mine');
  keepRuns('one', { filter: null, query: '', run: { id: null } });
  restorePlace(readViews('one')[0], '/w/one');
  expect(readDraft(filter('one', 'past builds', 'search'))).toEqual({ value: 'totals' });
  expect(readDraft(filter('one', 'sessions', 'search'))).toBeNull();
  expect(readDraft(filter('two', 'past builds', 'search'))).toEqual({ value: 'of another project' });
  expect(readDraft(draftSlot('/w/one', 'decisions')).q).toBe('price');
  expect(readRuns('one')).toMatchObject({ filter: 'failed', query: 'pay', run: { id: 'run-1' } });
  expect(readDraft(draftSlot('one', 'create item'))).toEqual({ title: 'half typed secret' });
  expect(readDraft(draftSlot('one', 'gate comment', 'g1'))).toBe('half typed comment');
});

it('lists the newest first, per project, and removes one', () => {
  keepView('one', 'First', place());
  keepView('one', 'Second', place());
  keepView('two', 'Elsewhere', { ...place(), workspace: 'two' });
  expect(readViews('one').map((v) => v.name)).toEqual(['Second', 'First']);
  removeView('one', readViews('one')[0].id);
  expect(readViews('one').map((v) => v.name)).toEqual(['First']);
  expect(readViews('two').map((v) => v.name)).toEqual(['Elsewhere']);
  expect(readViews(null)).toEqual([]);
});

it('asks for a name, refuses a second view of the same name, and says when nothing can be kept', () => {
  expect(keepView('one', '  ', place()).error).toBe('Enter a view name.');
  keepView('one', 'Mine', place());
  expect(keepView('one', ' mine ', place()).error).toMatch(/already/);
  expect(keepView(null, 'Mine', place()).error).toMatch(/project/);
  vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new Error('full'); });
  expect(keepView('one', 'More', place()).error).toMatch(/not saved/i);
  expect(readViews('one').map((v) => v.name)).toEqual(['Mine']);
});

it('leaves out a damaged entry and one of another project, and keeps the rest', () => {
  keepView('one', 'Good', place());
  const [good] = JSON.parse(sessionStorage.getItem('compose:saved-views:one'));
  sessionStorage.setItem('compose:saved-views:one', JSON.stringify([null, { id: 'x' }, { ...good, id: 'y', workspace: 'two' },
    { ...good, id: 'z', address: '//elsewhere.example/' }, good]));
  expect(readViews('one').map((v) => v.name)).toEqual(['Good']);
  sessionStorage.setItem('compose:saved-views:one', '{');
  expect(readViews('one')).toEqual([]);
});

it('a filter that is on screen follows a restored view', () => {
  const Box = () => { const [v, set] = useKeptFilter(['overview', 'efforts']); return <input aria-label="f" value={v} onChange={(e) => set(e.target.value)} />; };
  render(<Box />);
  const box = screen.getByLabelText('f');
  fireEvent.change(box, { target: { value: 'pay' } });
  keepView('one', 'Pay', place());
  fireEvent.change(box, { target: { value: 'ship' } });
  act(() => restorePlace(readViews('one')[0], '/w/one'));
  expect(box.value).toBe('pay');
  fireEvent.change(box, { target: { value: 'pays' } });
  expect(box.value).toBe('pays');
});

it('the drawer saves under a name, opens and removes', () => {
  const onOpen = vi.fn();
  render(<SavedViews workspace="one" suggest="Build › History" take={() => place()} onOpen={onOpen} />);
  fireEvent.click(screen.getByRole('button', { name: 'Saved views' }));
  const drawer = screen.getByTestId('saved-views');
  expect(within(drawer).getByText('No saved views yet.')).toBeTruthy();
  expect(within(drawer).getByText(/Unsaved form edits stay out/)).toBeTruthy();
  const name = within(drawer).getByLabelText('Save this view');
  expect(name.value).toBe('Build › History');
  fireEvent.change(name, { target: { value: '' } });
  fireEvent.click(within(drawer).getByRole('button', { name: 'Save view' }));
  expect(within(drawer).getByRole('alert').textContent).toBe('Enter a view name.');
  for (const text of ['Failed', 'Passed']) {
    fireEvent.change(name, { target: { value: text } });
    fireEvent.click(within(drawer).getByRole('button', { name: 'Save view' }));
  }
  expect(within(drawer).queryByText('No saved views yet.')).toBeNull();
  fireEvent.click(within(drawer).getByRole('button', { name: 'Remove Passed' }));
  expect(within(drawer).queryByText('Passed')).toBeNull();
  fireEvent.click(within(drawer).getByRole('button', { name: /^Failed/ }));
  expect(onOpen).toHaveBeenCalledWith(expect.objectContaining({ name: 'Failed', workspace: 'one' }));
  expect(screen.queryByTestId('saved-views')).toBeNull();
});
