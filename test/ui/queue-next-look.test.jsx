/**
 * queue-next-look.test.jsx — COMP-ROOM-DAY G8 (A06-G2): the queue screen says when Cadence looks next, from the time Cadence recorded. A check
 * every 15 minutes means a decision passes 10 minutes in every round: the next time must not vanish then. No network, no live store.
 */
import React from 'react';
import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import { readCadence } from '../../server/fleet-routes.js';
import { Queue } from '../../src/overview/Capacity.jsx';

const at = (min) => new Date(Date.now() + min * 60_000).toISOString();
const belt = (over) => (req, res) => { res.statusCode = 200; res.setHeader?.('content-type', 'application/json'); res.end(JSON.stringify({ generatedAt: at(0), units: [], readiness: null, errors: [], ...over })); };
const line = (over) => {
  render(<Queue data={{ queue: [], stale: [], fleetStale: false, nextEvaluation: null, times: { queue: { decided: true, at: at(-3), stale: false } }, ...over }} />);
  return screen.getByTestId('queue-next').textContent;
};
afterEach(cleanup);

describe('the next look at the queue', () => {
  it('Cadence\'s time passes the fleet reader; unknown is left out', async () => {
    const readers = { shadowPath: '/nonexistent/shadow.jsonl', cadenceSnapshot: async () => null };
    const next = at(9);
    expect((await readCadence(belt({ nextEvaluationAt: next }), readers)).nextEvaluationAt).toBe(next);
    expect(await readCadence(belt({ nextEvaluationAt: null }), readers)).not.toHaveProperty('nextEvaluationAt');
  });
  it('is shown while it is ahead, also when the decision is older than 10 minutes', () => {
    expect(line({ nextEvaluation: at(12) })).toMatch(/^Next evaluation · /);
    cleanup();
    expect(line({ nextEvaluation: at(3), times: { queue: { decided: true, at: at(-12), stale: true } } })).toMatch(/^Next evaluation · /);
  });
  it('a time that has passed is named as passed, not as unavailable', () => {
    expect(line({ nextEvaluation: at(-2) })).toMatch(/^The next evaluation was due .+ and is not recorded yet\. Refresh for a new reading\.$/);
  });
  it('no recorded time, or a fleet reading that is out of date, says unavailable', () => {
    expect(line({})).toBe('Next evaluation time unavailable. Refresh for a new reading.');
    cleanup();
    expect(line({ nextEvaluation: at(5), fleetStale: true })).toMatch(/unavailable/);
  });
});
