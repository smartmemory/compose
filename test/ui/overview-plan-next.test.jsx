/**
 * COMP-OVERVIEW-1 (plan section 4, Plan next): the draft is scoped to the chosen effort, else the chosen area, else it asks
 * for a scope; it offers only ready steps whose recorded prerequisites are done, explains unresolved, cyclic, waiting and
 * held steps, keeps outside prerequisites as context, keeps each scope's draft apart, rechecks on a refresh and sends
 * nothing. The Overview is rendered directly over src/overview/model.js, and a refresh is a new reading (rerender).
 */
import React from 'react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, cleanup, within } from '@testing-library/react';
import { Overview } from '../../src/overview/Overview.jsx';
import { model } from '../../src/overview/model.js';

const piece = (id, name, state, waits = []) => ({ id, name, state, waits, line: { text: name, cites: [] }, today: { unit: id } });
const effort = (id, name, area, pieces, state = 'moving') => ({ id, kind: 'wave', name, state, area, line: null, beats: [], next: null, updatedAt: null, pieces });
const payload = (p1 = 'done') => ({
  asOf: '2026-12-15T05:00:00Z', sources: {}, waiting: [],
  areas: [{ id: 'A1', name: 'Area one', efforts: 2 }, { id: 'A2', name: 'Area two', efforts: 1 }],
  efforts: [
    effort('E1', 'Payments', 'A1', [
      piece('P1', 'Schema', p1), piece('P2', 'Ready after schema', 'next'), piece('P3', 'Needs export', 'next'),
      piece('P5', 'Lost prerequisite', 'next'), piece('P6', 'Loop one', 'next'), piece('P7', 'Loop two', 'next'),
      piece('P8', 'Held step', 'held', ['a free seat']), piece('P11', 'Asks the owner', 'next'),
    ]),
    effort('E2', 'Exports', 'A1', [piece('P4', 'Export step', 'moving'), piece('P9', 'Export docs', 'next')]),
    effort('E3', 'Other work', 'A2', [piece('P10', 'Elsewhere', 'next')]),
  ],
  edges: [
    { from: 'P1', to: 'P2', kind: 'steps' }, { from: 'P4', to: 'P3', kind: 'after' }, { from: 'GHOST-1', to: 'P5', kind: 'after' },
    { from: 'P6', to: 'P7', kind: 'steps' }, { from: 'P7', to: 'P6', kind: 'steps' },
    { from: 'ask:Q1', to: 'P11', kind: 'owner', cite: 'ask:Q1', label: 'waits on your answer' },
    { from: 'E3', to: 'E1', kind: 'after' },
  ],
});
const view = (p1) => model('W', payload(p1), null);
const show = (data = view()) => render(<Overview data={data} page="plan" go={() => {}} />);
const scopeTo = (value) => fireEvent.change(screen.getByTestId('plan-scope-picker'), { target: { value } });
const offered = () => screen.queryAllByTestId('plan-offer').map((r) => r.querySelector('.textButton').textContent);
const drafted = () => screen.queryAllByTestId('plan-draft-row').map((r) => r.textContent.replace(/Remove$/, ''));
const notOffered = () => Object.fromEntries(screen.getAllByTestId('plan-not-offered-row').map((r) => [r.querySelector('.textButton').textContent, r.querySelector('small').textContent]));
const add = (name) => fireEvent.click(within(screen.getAllByTestId('plan-offer').find((r) => r.textContent.includes(name))).getByText('Add to plan'));

let fetchSpy;
beforeEach(() => { fetchSpy = vi.fn(); vi.stubGlobal('fetch', fetchSpy); });
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

describe('COMP-OVERVIEW-1 Plan next', () => {
  it('with no effort or area chosen it asks for a scope and offers nothing, workspace-wide or otherwise', () => {
    show();
    expect(screen.getByTestId('plan-scope-prompt').textContent).toMatch(/Choose what to plan first/);
    expect(offered()).toEqual([]);
    expect(screen.queryByTestId('plan-scope')).toBeNull();
  });

  it('an effort scope: named, offers only ready steps with recorded prerequisites done, explains every other one', () => {
    show();
    scopeTo('E1');
    expect(screen.getByTestId('plan-scope').textContent).toBe('Payments');
    expect(offered()).toEqual(['Ready after schema']);
    const why = notOffered();
    expect(why['Needs export']).toMatch(/^waits on Export step \(moving\)\. Outside this scope: after Export step, moving/);
    expect(why['Lost prerequisite']).toMatch(/^a prerequisite is not in this reading: GHOST-1/);
    expect(why['Loop one']).toMatch(/^its recorded prerequisites loop back to it/);
    expect(why['Loop two']).toMatch(/^its recorded prerequisites loop back to it/);
    expect(why['Held step']).toMatch(/^held: waits on a free seat/);
    expect(why['Asks the owner']).toMatch(/^waits on your answer \(ask:Q1\)/);
    // The effort's own outside prerequisite stays visible as context on what is offered.
    expect(screen.getByTestId('plan-offer').textContent).toMatch(/Outside this scope: after Other work \(its effort\), moving/);
  });

  it('an area scope (no effort chosen) offers that area only, by name', () => {
    show();
    fireEvent.change(screen.getByLabelText('Work area'), { target: { value: 'A1' } });
    expect(screen.getByTestId('plan-scope').textContent).toBe('Area one');
    expect(offered()).toEqual(['Ready after schema', 'Export docs']);
    expect(offered()).not.toContain('Elsewhere');
    // Inside the area the export step is no longer outside context; the effort's link from Area two still is.
    expect(notOffered()['Needs export']).toBe('waits on Export step (moving). Outside this scope: after Other work (its effort), moving');
  });

  it('changing scope never mixes drafts, and each scope finds its own draft again', () => {
    show();
    fireEvent.change(screen.getByLabelText('Work area'), { target: { value: 'A1' } });
    scopeTo('E1');
    add('Ready after schema');
    expect(drafted()).toEqual(['1. Ready after schema']);
    scopeTo('');
    expect(screen.getByTestId('plan-scope').textContent).toBe('Area one');
    expect(drafted()).toEqual([]);
    add('Export docs');
    expect(drafted()).toEqual(['1. Export docs']);
    scopeTo('E1');
    expect(drafted()).toEqual(['1. Ready after schema']);
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('a refresh rechecks readiness: a drafted step whose prerequisite is no longer done says so', () => {
    const v = show();
    scopeTo('E1');
    add('Ready after schema');
    v.rerender(<Overview data={view('moving')} page="plan" go={() => {}} />);
    expect(drafted()[0]).toMatch(/^1\. Ready after schema no longer offered: waits on Schema \(moving\)/);
    expect(offered()).toEqual([]);
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('the step drawer offers the draft only inside the chosen scope, and says why otherwise', () => {
    show();
    scopeTo('E1');
    fireEvent.click(screen.getByTestId('plan-offer').querySelector('.textButton'));
    const drawer = screen.getByTestId('overview-drawer');
    fireEvent.click(within(drawer).getByText('Add to draft plan'));
    expect(within(drawer).getByText('Remove from draft')).toBeTruthy();
    fireEvent.click(within(drawer).getByLabelText('Close'));
    fireEvent.click(screen.getAllByTestId('plan-not-offered-row').find((r) => r.textContent.includes('Needs export')).querySelector('.textButton'));
    expect(within(screen.getByTestId('overview-drawer')).getByTestId('draft-not-offered').textContent).toBe('Not offered for the draft: waits on Export step (moving).');
  });
});
