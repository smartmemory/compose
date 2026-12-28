/** The phone's agents and gates lists repeat a failed read while the connection stays open (COMP-ROOM-ROADMAP, report-x open point 5). */
import { act, cleanup, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const { wsFetch, socket } = vi.hoisted(() => ({ wsFetch: vi.fn(), socket: {} }));
vi.mock('../../src/lib/wsFetch.js', () => ({ wsFetch, getWorkspaceId: () => 'w' }));
vi.mock('../../src/lib/wsReconnect.js', () => ({ createReconnectingWS: (o) => { Object.assign(socket, o); return { close() {} }; } }));

import { useLiveAgents } from '../../src/mobile/hooks/useLiveAgents.js';
import { usePendingGates } from '../../src/mobile/hooks/usePendingGates.js';

const reply = (status, body) => new Response(JSON.stringify(body), { status });
const wait = (ms) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });

beforeEach(() => vi.useFakeTimers());
afterEach(() => { cleanup(); vi.useRealTimers(); wsFetch.mockReset(); });

describe.each([
  ['agents', useLiveAgents, 'agents'],
  ['gates', usePendingGates, 'gates'],
])('the list of %s', (_, hook, key) => {
  const start = async () => {
    const { result } = renderHook(() => hook());
    await wait(0);
    await act(async () => { socket.onOpen(); });
    return result;
  };

  it('comes back by itself after a failed read, then stops asking', async () => {
    wsFetch.mockImplementation(async () => reply(500, { error: 'no' }));
    const result = await start();
    expect(result.current.error).toBe('no');
    wsFetch.mockImplementation(async () => reply(200, { [key]: [{ id: 'a' }] }));
    await wait(5100);
    expect(result.current.error).toBeNull();
    expect(result.current[key]).toEqual([{ id: 'a' }]);
    const calls = wsFetch.mock.calls.length;
    await wait(20_000);
    expect(wsFetch.mock.calls.length).toBe(calls);
  });

  it('does not repeat a refusal, and not while the connection is lost', async () => {
    wsFetch.mockImplementation(async () => reply(403, { error: 'not allowed' }));
    await start();
    let calls = wsFetch.mock.calls.length;
    await wait(20_000);
    expect(wsFetch.mock.calls.length).toBe(calls);
    act(() => socket.onClose());
    calls = wsFetch.mock.calls.length;
    await wait(20_000);
    expect(wsFetch.mock.calls.length).toBe(calls);
  });

  it('a lost connection after a refusal is read again when it is back', async () => {
    wsFetch.mockImplementation(async () => reply(403, { error: 'not allowed' }));
    const result = await start();
    act(() => socket.onClose());
    wsFetch.mockImplementation(async () => reply(500, { error: 'starting' }));
    await act(async () => { socket.onOpen(); });
    wsFetch.mockImplementation(async () => reply(200, { [key]: [] }));
    await wait(5100);
    expect(result.current.error).toBeNull();
  });
});
