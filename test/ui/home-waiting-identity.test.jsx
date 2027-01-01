import React from 'react';
import { describe, it, expect, vi } from 'vitest';
import { designReviewRecords } from '../helpers/design-review-fixture.js';

vi.stubGlobal('WebSocket', class IdleSocket { readyState = 0; send() {} close() {} });
const { deriveHomeSections } = await import('../../src/components/vision/homeSectionsState.js');

// A records AX-1 as its lifecycle code only. B is titled like that code and records another.
const a = { title: 'Alpha export', lifecycle: { featureCode: 'AX-1', currentPhase: 'explore_design' } };
const b = { title: 'AX-1', lifecycle: { featureCode: 'BX-1', currentPhase: 'explore_design' } };
const waiting = ({ items, gates }, featureCode = 'AX-1') => deriveHomeSections({
  items, gates, activeBuild: { featureCode, status: 'running', currentStepId: 'design_gate', flowId: 'flow-build' },
}).running.waiting;
const on = ({ items, gates }, code) => {
  const item = items.find(row => row.lifecycle?.featureCode === code);
  return { items, gates: [{ id: 'g', status: 'pending', stepId: 'plan_gate', flowId: 'flow-' + code, itemId: item.id }], all: gates };
};

describe('Home: Running now says which feature waits by its recorded code', () => {
  it('does not call A waiting for the approval of an item titled like its code', async () => {
    const records = await designReviewRecords([], { before: [b, a] });
    expect(waiting(on(records, 'BX-1'))).toBe(false);
  });

  it('calls a feature waiting when only its lifecycle records the code', async () => {
    const records = await designReviewRecords([], { before: [b, a] });
    expect(waiting(on(records, 'AX-1'))).toBe(true);
    expect(waiting(on(records, 'BX-1'), 'BX-1')).toBe(true);
  });

  it('does not take a title that begins with the code as the feature', async () => {
    const { items } = await designReviewRecords([], { before: [{ type: 'task', title: 'AX-1: notes' }] });
    expect(waiting({ items, gates: [{ id: 'g', status: 'pending', stepId: 'plan_gate', itemId: items[0].id }] })).toBe(false);
  });
});
