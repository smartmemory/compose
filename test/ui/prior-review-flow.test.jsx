/**
 * "Last round asked" is about the review on screen: the earlier rounds of its own design, never another design's, also when
 * neither review has a tracker item yet. Real review writer and store, real drawer controls.
 */
import '../helpers/idle-socket.js';
import React from 'react';
import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import { designReviewRecords } from '../helpers/design-review-fixture.js';

const { default: GateControls } = await import('../../src/components/cockpit/notify/GateControls.jsx');
const { gateStateFor } = await import('../../src/components/cockpit/notify/gatePublishers.js');
const { NavigationContext } = await import('../../src/lib/navigation.jsx');

afterEach(cleanup);

/** What the controls of the waiting AX-1 review say about an earlier round, after these rounds came before it. */
async function lastRound(rounds) {
  const { gates } = await designReviewRecords([], { rounds });
  const waiting = gates.find((gate) => gate.status === 'pending' && gate.flowId === 'design-AX-1');
  expect(waiting.itemId).toBeNull();
  const gateOf = (gateId, scope) => gateStateFor({ gates, gateId, scope, workspaceId: 'ws', connected: true });
  render(
    <NavigationContext.Provider value={{ gateOf, resolveGate: async () => {} }}>
      <GateControls gateId={waiting.id} scope="ws" />
    </NavigationContext.Provider>);
  return screen.queryByTestId('gate-prior-revision')?.textContent ?? null;
}

const other = { code: 'BX-1', id: 'b-1', comment: 'rename the button' };
const own = { code: 'AX-1', id: 'a-1', comment: 'cover the empty export' };

describe('the comment shown as the last round', () => {
  it('is not another design\'s, when neither review has an item', async () => {
    expect(await lastRound([other])).toBeNull();
  });

  it('is the own design\'s earlier one, also when another design was revised later', async () => {
    const shown = await lastRound([own, other]);
    expect(shown).toContain('Last round asked: cover the empty export');
    expect(shown).not.toContain(other.comment);
  });
});
