// COMP-OVERVIEW-1 fix r1: capacity read times. sm_status stamps its inner sources in epoch seconds, the fleet route in ms;
// the real session on the SmartMemory workspace showed "Busy sessions: read 22 Jan" (seconds read as ms) before this fix.
import { describe, it, expect } from 'vitest';
import { figureTimes } from '../../src/overview/figures.js';

const NOW_MS = 1797336815163;
const fleet = {
  sources: {
    stratum: { ts: NOW_MS - 5000, stale: false, value: {} },
    cadence: { ts: NOW_MS - 20000, stale: true, value: {} },
    sm_status: { ts: NOW_MS, stale: false, value: { sessions: { ts: 1797336805.496022, value: [] }, jobs: { ts: 1797336805.153773, error: 'jobs unknown', value: null } } },
  },
};

describe('figureTimes', () => {
  it('reads sm_status inner times in seconds as the same moment in ms', () => {
    const t = figureTimes({ asOf: '2026-12-15T12:13:00.000Z', sources: {} }, fleet);
    expect(t.busy.at).toBe(1797336805496);
    expect(new Date(t.busy.at).toISOString()).toBe('2026-12-15T12:13:25.496Z');
    expect(t.jobs.at).toBe(1797336805154);
    expect(t.jobs.error).toBe('jobs unknown');
  });
  it('leaves the fleet route ms times as they are', () => {
    const t = figureTimes({ asOf: null, sources: {} }, fleet);
    expect(t.slots.at).toBe(NOW_MS - 5000);
    expect(t.queue.at).toBe(NOW_MS - 20000);
    expect(t.queue.stale).toBe(true);
  });
});
