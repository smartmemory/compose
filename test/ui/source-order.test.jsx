/**
 * COMP-V2-ACCEPTANCE-FIXES-1 (B-OBS, B-UI): an answer that is older than the one on the screen, of the same source, is refused.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('../../src/lib/wsFetch.js', () => ({ wsFetch: vi.fn() }));
const { wsFetch } = await import('../../src/lib/wsFetch.js');
const { olderReading } = await import('../../src/lib/sourceState.js');
const { subscribeFleet, refreshFleet, resetFleetPoller } = await import('../../src/lib/fleetPoller.js');
const { subscribeUnitIndex, refreshUnitIndex, resetUnitIndex } = await import('../../src/lib/useUnitIndex.js');

const at = (number, { run = 'r1', cursor = number * 1000, ...rest } = {}) => ({ revision: { run, number }, cursor, ...rest });
const answers = (...bodies) => { for (const b of bodies) wsFetch.mockResolvedValueOnce({ ok: true, status: 200, json: async () => b }); };
const settle = () => new Promise((r) => { setTimeout(r, 0); });

afterEach(() => { resetFleetPoller(); resetUnitIndex(); wsFetch.mockReset(); });

describe('an older answer of the same source', () => {
  it('is told by its number, after a restart of the server by its moment, and never guessed', () => {
    expect(olderReading(at(2), at(1))).toBe(true);
    expect(olderReading(at(2), at(2))).toBe(false);
    expect(olderReading(at(9), at(1, { run: 'r2', cursor: 9001 }))).toBe(false);
    expect(olderReading(at(1, { run: 'r2', cursor: 9001 }), at(9))).toBe(true);
    expect(olderReading({}, at(1))).toBe(false);
    expect(olderReading(at(1), {})).toBe(false);
  });

  it('fleet: the source that is older keeps the shown reading, the newer one beside it is taken', async () => {
    answers({ sources: { a: at(5, { value: 'a5' }), b: at(5, { value: 'b5' }) } }, { sources: { a: at(4, { value: 'a4' }), b: at(6, { value: 'b6' }) } });
    let shown;
    const off = subscribeFleet((s) => { shown = s; });
    await settle();
    expect(shown.data.sources.a.value).toBe('a5');
    await refreshFleet();
    expect([shown.data.sources.a.value, shown.data.sources.b.value]).toEqual(['a5', 'b6']);
    off();
  });

  it('units index: the late older index is not drawn; one of a restarted server is', async () => {
    const index = (id, reading) => ({ units: [{ id }], asOf: '2026-12-25T00:00:00Z', reading });
    answers(index('NEW', at(3)), index('OLD', at(2)), index('RESTARTED', at(1, { run: 'r2', cursor: 9999 })));
    let shown;
    const off = subscribeUnitIndex((s) => { shown = s; });
    await settle();
    await refreshUnitIndex();
    expect(shown.data.units[0].id).toBe('NEW');
    await refreshUnitIndex();
    expect(shown.data.units[0].id).toBe('RESTARTED');
    off();
  });
});
