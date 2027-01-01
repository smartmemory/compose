import React from 'react';
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, expect, it } from 'vitest';
import { HistoryEvent } from '../../src/overview/DecisionEvidence.jsx';

afterEach(cleanup);

const scope = { id: 'test-rows', project: 'accounts', topic: 'exports', repositories: ['app', 'site'],
  work: [], except: [], gateId: 'test-approved', version: 'test-version', start: 100 };
const decision = { kind: 'decision', title: 'Review exports by hand', reason: 'Check the totals.',
  state: 'open', id: scope.id, scope, verified: true };
const current = { project: 'accounts', topic: 'exports', repo: 'app', current: scope, previous: [] };
const show = (row, effective) => <HistoryEvent row={row} effective={effective} />;

it('labels the approval separately from current and past applicability in each repository', () => {
  const page = render(show(decision, [current]));
  const event = screen.getByTestId('decision-event');
  expect(event.textContent).toContain('Decision · Approved');
  expect(event.textContent).toContain('In effect for app');
  expect(screen.getByText('Record').closest('details').textContent).toContain('Record state · open');
  const newer = { ...scope, id: 'test-new', gateId: 'test-new-gate' };
  page.rerender(show({ ...decision, state: 'partly_replaced' }, [
    { ...current, current: newer, previous: [scope] }, { ...current, repo: 'site' },
  ]));
  expect(event.textContent).toContain('Decision · Partly replaced');
  expect(event.textContent).toContain('In effect for site');
  expect(event.textContent).toContain('Replaced for app');
  expect(event.textContent).not.toContain('In effect for app');
});

it('never infers current scope from an open record, a shared ID, or incomplete proof', () => {
  const page = render(show(decision, []));
  const event = screen.getByTestId('decision-event');
  for (const row of [
    { ...current, problem: 'Conflict' }, { ...current, project: 'other' }, { ...current, topic: 'other' },
    { ...current, repo: 'other' }, { ...current, current: { ...scope, version: 'older' } },
    { ...current, current: { ...scope, gateId: 'other' } },
  ]) {
    page.rerender(show(decision, [row]));
    expect(event.textContent).toContain('Decision · Approved');
    expect(event.textContent).not.toContain('In effect for');
  }
  page.rerender(show({ ...decision, scope: { ...scope, except: ['app'] } }, [current]));
  expect(event.textContent).not.toContain('In effect for');
  for (const partial of [
    { verified: false, scope: null }, { scope: { ...scope, gateId: '' } },
    { scope: { ...scope, version: '' } }, { id: 'other' },
  ]) {
    page.rerender(show({ ...decision, ...partial }, [current]));
    expect(event.textContent).toContain('Decision · Open');
    expect(event.textContent).not.toMatch(/Approved|In effect for/);
  }
});
