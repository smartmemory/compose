/**
 * COMP-ROOM-ROADMAP, flow 118 (C9-G04-4): after an edit made in Compose the history keeps every change that came from Git.
 * A change stands in the timeline once: a commit's change is left out only where a receipt says that very change.
 * No server, no store: histories in the form the reader's route answers.
 */
import React, { useState } from 'react';
import { describe, it, expect, afterEach } from 'vitest';
import { render, screen, cleanup } from '@testing-library/react';
import { Changes } from '../../src/components/roadmap/reader/Changes.jsx';
import { compare, joinPages, timeline } from '../../src/components/roadmap/reader/historyModel.js';

afterEach(cleanup);

const row = (more = {}) => ({ title: 'Export', status: 'PLANNED', priority: 'P1', phase: null, depends_on: [], ...more });
const at = (minute) => new Date(Date.UTC(2026, 9, 20, 10, minute)).toISOString();
const commitTime = (minute) => at(minute).replace('.000Z', '+00:00');
const ID = 'app:F-1';
/** Commits oldest first as [minute, changes]; the oldest one is the plan the others start from. */
const git = (...list) => [[0, null], ...list].map(([minute, changes], i, all) => ({
  sha: String(minute).padStart(40, 'c'), ts: commitTime(minute), actor: 'Ann', reason: 'commit ' + minute, kind: 'records', omitted: [],
  changes, base: i ? String(all[i - 1][0]).padStart(40, 'c') : null,
})).reverse();
let sequence = 0;
// Receipts hold more than a plan in Git: the class, the level, and "backlog" for an item nobody chose.
const receipt = (minute, before, after, id = ID, more = {}) => {
  const full = (r) => r && { class: 'feature', level: 'feature', commitment: 'backlog', ...r };
  return { ts: new Date(Date.parse(at(minute)) + 432).toISOString(), actor: 'planner', reason: 'receipt ' + minute, id, operation: 'edit',
    sequence: ++sequence, before: full(before), after: full(after), ...more };
};
const history = (revisions, events, next = null) => ({ events, revisions, next, invalid: 0, hasLog: events.length > 0 });
const change = (before, after, id = ID) => ({ id, before, after });
/** What the timeline says, oldest first: "receipt 5: Status changed" */
const said = (h) => timeline(h).reverse().map((e) => e.reason + ': ' + e.title + (e.overlap ? ' (' + e.overlap + ')' : ''));

const [A, B, C] = [row(), row({ status: 'IN_PROGRESS' }), row({ status: 'BLOCKED' })];

describe('every change once', () => {
  it('a change before the first receipt stays, and the receipt that a commit saved is there once', () => {
    const h = history(git([10, [change(A, B)]], [30, [change(B, row({ status: 'IN_PROGRESS', title: 'Export v2' }))]]),
      [receipt(20, B, row({ status: 'IN_PROGRESS', title: 'Export v2' }))]);
    expect(said(h)).toEqual(['commit 10: Status changed', 'receipt 20: Title changed']);
    expect(timeline(h)[0].saved.ts).toBe(commitTime(30));
  });

  it('a hand edit after a receipt stays', () => {
    expect(said(history(git([20, [change(A, B)]], [30, [change(B, C)]]), [receipt(10, A, B)])))
      .toEqual(['receipt 10: Status changed', 'commit 30: Status changed']);
  });

  it('a receipt that no commit carries hides nothing', () => {
    const other = change(A, C, 'app:F-2');
    const h = history(git([10, [change(A, B)]], [30, [other]]), [receipt(20, B, C)]);
    expect(said(h)).toEqual(['commit 10: Status changed', 'receipt 20: Status changed', 'commit 30: Status changed']);
    expect(timeline(h)[1].saved).toBeUndefined();
  });

  it('a receipt made after the commit is not in it, also with the same values', () => {
    expect(said(history(git([10, [change(A, B)]]), [receipt(20, A, B)])))
      .toEqual(['commit 10: Status changed', 'receipt 20: Status changed']);
  });

  it('one commit with several receipts', () => {
    const last = row({ status: 'BLOCKED', priority: 'P0' });
    expect(said(history(git([30, [change(A, last)]]), [receipt(10, A, B), receipt(15, B, C), receipt(20, C, last)])))
      .toEqual(['receipt 10: Status changed', 'receipt 15: Status changed', 'receipt 20: Priority changed']);
  });

  it('one commit with a receipt and a hand edit of another field: only the hand edit is its own', () => {
    const h = history(git([30, [change(A, row({ status: 'IN_PROGRESS', priority: 'P0' }))]]), [receipt(10, A, B)]);
    expect(said(h)).toEqual(['receipt 10: Status changed', 'commit 30: Priority changed (rest)']);
  });

  it('one commit with a receipt and a hand edit of the same field: the step that no receipt says', () => {
    const after = history(git([30, [change(A, C)]]), [receipt(10, A, B)]);
    expect(said(after)).toEqual(['receipt 10: Status changed', 'commit 30: Status changed (rest)']);
    expect(timeline(after)[0]).toMatchObject({ before: { status: 'IN_PROGRESS' }, after: { status: 'BLOCKED' } });
    const first = history(git([30, [change(A, C)]]), [receipt(10, B, C)]);
    expect(timeline(first).find((e) => e.overlap)).toMatchObject({ before: { status: 'PLANNED' }, after: { status: 'IN_PROGRESS' } });
  });

  it('an item removed by hand, and one removed or added in Compose', () => {
    expect(said(history(git([20, [change(A, B)]], [30, [change(B, null)]]), [receipt(10, A, B)])))
      .toEqual(['receipt 10: Status changed', 'commit 30: Removed from roadmap']);
    expect(said(history(git([30, [change(A, null)]]), [receipt(10, A, null)]))).toEqual(['receipt 10: Removed from roadmap']);
    expect(said(history(git([30, [change(null, A)]]), [receipt(10, null, A)]))).toEqual(['receipt 10: Added to roadmap']);
    expect(said(history(git([30, [change(null, B)]]), [receipt(10, null, A)])))
      .toEqual(['receipt 10: Added to roadmap', 'commit 30: Status changed (rest)']);
  });

  it('an item added by hand and edited in Compose before the first commit is still an added item', () => {
    const h = history(git([30, [change(null, B)]]), [receipt(10, A, B)]);
    expect(said(h)).toEqual(['receipt 10: Status changed', 'commit 30: Added to roadmap (rest)']);
    expect(timeline(h)[0].after.status).toBe('PLANNED');
  });

  it('a value changed and changed back', () => {
    const events = [receipt(10, A, B), receipt(15, B, A)];
    // Never seen in Git, then the same step by hand: it is the commit's own.
    expect(said(history(git([20, [change(A, B, 'app:F-2')]], [30, [change(A, B)]]), events))).toEqual([
      'receipt 10: Status changed', 'receipt 15: Status changed', 'commit 20: Status changed', 'commit 30: Status changed']);
    // Saved, put back by hand, made again by hand: three rows, not one.
    expect(said(history(git([12, [change(A, B)]], [20, [change(B, A)]], [30, [change(A, B)]]), [receipt(11, A, B)]))).toEqual([
      'receipt 11: Status changed', 'commit 20: Status changed', 'commit 30: Status changed']);
  });

  it('what cannot be said for certain stays twice and is marked', () => {
    // The commit has the value of the first receipt only: saved in between, or put back by hand.
    const h = history(git([30, [change(A, B)]]), [receipt(10, A, B), receipt(20, B, C)]);
    expect(said(h)).toEqual(['receipt 10: Status changed (maybe)', 'receipt 20: Status changed (maybe)', 'commit 30: Status changed (maybe)']);
    // A step is missing between the receipts, and neither end is the commit's.
    const D = row({ status: 'COMPLETE' });
    expect(said(history(git([30, [change(A, D)]]), [receipt(10, B, C)])))
      .toEqual(['receipt 10: Status changed (maybe)', 'commit 30: Status changed (maybe)']);
  });

  it('what a receipt writes in another form is the same change', () => {
    const before = row({ depends_on: ['app:F-3'] });
    const after = row({ depends_on: ['app:F-2', 'app:F-3'], commitment: 'active' });
    const h = history(git([30, [change(before, after)]]),
      [receipt(10, before, { ...after, depends_on: ['app:F-3', 'app:F-9 (advisory)', 'app:F-2'] })]);
    expect(said(h)).toEqual(['receipt 10: Plan selection, Prerequisites changed']);
    const untitled = [row({ title: 'F-1' }), row({ title: 'Export' })];
    expect(said(history(git([30, [change(...untitled)]]), [receipt(10, row({ title: undefined }), untitled[1])]))).toEqual(['receipt 10: Title changed']);
  });

  it('a batch: each item for itself', () => {
    const batch = { batch: 'b-1' };
    const events = [receipt(10, A, B, 'app:F-1', batch), { ...receipt(10, A, B, 'app:F-2', batch), sequence }];
    expect(said(history(git([30, [change(A, B, 'app:F-1'), change(A, C, 'app:F-2')]]), events)))
      .toEqual(['receipt 10: Status changed', 'receipt 10: Status changed', 'commit 30: Status changed (rest)']);
  });

  it('a commit of a roadmap kept as text is never touched', () => {
    const [newest, first] = git([30, [change(A, B)]]);
    expect(said(history([{ ...newest, kind: undefined }, first], [receipt(10, A, B)]))).toHaveLength(2);
  });
});

describe('pages and comparison', () => {
  const all = git([10, [change(A, B)]], [20, [change(B, C)]], [40, [change(C, A)]]);
  const events = [receipt(5, A, B), receipt(30, C, A)];
  const older = { ...history(all.slice(2), []), next: null };
  const newer = history([...all.slice(0, 2), { ...all[2], changes: null, base: null }], events, all[2].sha);

  it('two pages joined say the same as one, and the first page alone loses nothing', () => {
    const joined = joinPages([newer, older]);
    expect(joined.next).toBeNull();
    expect(said(joined)).toEqual(said(history(all, events)));
    expect(said(joined)).toEqual(['receipt 5: Status changed', 'commit 20: Status changed', 'receipt 30: Status changed']);
    expect(said(newer)).toEqual(said(joined));
  });

  it('a receipt older than the pages read is not taken for certain', () => {
    const page = history(git([20, [change(A, B)]]).map((r, i) => (i ? { ...r, ts: commitTime(10) } : r)), [receipt(5, A, B)], 'older');
    expect(said(page)).toEqual(['receipt 5: Status changed (maybe)', 'commit 20: Status changed (maybe)']);
    expect(said({ ...page, next: null })).toEqual(['receipt 5: Status changed']);
  });

  it('two plans differ in exactly the items the steps between them name', () => {
    const revisions = git([10, [change(A, B)]], [20, [change(A, B, 'app:F-2')]], [40, [change(B, C), change(B, null, 'app:F-2')]]);
    const h = history(revisions, [receipt(15, B, C)]); // made before the commit at 20, saved by the one at 40
    for (const [old, recent] of [[3, 0], [2, 1], [1, 0], [2, 0]]) {
      const [from, to] = [old, recent].map((i) => Date.parse(revisions[i].ts));
      const steps = timeline(h).filter((e) => { const t = Date.parse((e.saved ?? e).ts); return t > from && t <= to; });
      const rows = compare(revisions, old, recent).rows;
      for (const r of rows) expect(steps.map((e) => e.id), old + '-' + recent).toContain(r.id);
    }
    expect(compare(revisions, 2, 1).rows.map((r) => r.id)).toEqual(['app:F-2']);
  });
});

describe('the page', () => {
  function Page({ data, start = {} }) {
    const [route, set] = useState({ feature: '', since: '', until: '', group: '', member: '', event: '', compare: '', ...start });
    return <Changes {...{ route, go: (c) => set((r) => ({ ...r, ...c })), data: { workspace: 'ws', project: 'App', blocks: [] },
      index: { byId: new Map([[ID, { id: ID }]]) }, report: { data, error: '', more: null } }} />;
  }
  const list = () => [...document.querySelectorAll('.rr-event')].map((b) => b.textContent);
  const data = history(git([10, [change(A, B)]], [20, [change(A, null, 'app:F-5')]]), [receipt(30, B, C)]);

  it('a removed item is found by its short code after the first edit in Compose, one that never was is said', () => {
    render(<Page data={data} start={{ feature: 'F-5' }} />);
    expect(list()).toHaveLength(1);
    expect(screen.queryByText(/There is no item/)).toBeNull();
    cleanup();
    render(<Page data={data} start={{ feature: 'F-77' }} />);
    expect(screen.getByText(/There is no item "F-77"/)).toBeTruthy();
  });

  it('a filter that cuts off the receipt does not bring the commit back as a second change', () => {
    const late = history(git([10, [change(A, B)]], [60 * 24 * 3, [change(B, C)]]), [receipt(30, B, C)]);
    render(<Page data={late} start={{ since: '2026-10-22' }} />);
    expect(list()).toHaveLength(0);
    cleanup();
    render(<Page data={late} />);
    expect(list()).toHaveLength(2);
  });

  // C9-G04-5
  it('in a parent, a short code finds the item of a member, and one that lives in two members names both', () => {
    const member = (workspace, id, ids) => ({ ...history(git([10, ids.map((name) => change(A, B, name))]), []),
      workspace, blocks: [], items: [{ id }] });
    const family = { ...history([], []), members: [member('edit-desk', 'ED-2', ['ED-2', 'HD-2']), member('hist-desk', 'app:HD-2', ['app:HD-2'])] };
    render(<Page data={family} start={{ feature: 'ED-2' }} />);
    expect(list()).toHaveLength(1);
    cleanup();
    render(<Page data={family} start={{ feature: 'HD-2' }} />);
    expect(list()).toHaveLength(0);
    expect(screen.getByText(/means more than one item: edit-desk\/HD-2, hist-desk\/app:HD-2/)).toBeTruthy();
    cleanup();
    render(<Page data={family} start={{ feature: 'hist-desk/HD-2' }} />);
    expect(list()).toHaveLength(1);
  });

  it('says of both rows that they are possibly the same', () => {
    render(<Page data={history(git([30, [change(A, B)]]), [receipt(10, A, B), receipt(20, B, C)])} />);
    expect(list().filter((t) => t.includes('Possibly the same change as one made in Compose'))).toHaveLength(1);
    expect(list().filter((t) => t.includes('Possibly the same change as one saved in Git'))).toHaveLength(2);
  });
});
