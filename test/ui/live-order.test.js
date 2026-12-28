/** B-HY: the reader of the live connection drops a late or doubled message and catches up after a gap. */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { createReconnectingWS } from '../../src/lib/wsReconnect.js';

let sockets; let took; let gaps; let handle;

beforeEach(() => {
  vi.useFakeTimers();
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  sockets = []; took = []; gaps = 0;
  vi.stubGlobal('WebSocket', class { constructor() { sockets.push(this); this.readyState = 1; } send() {} close() {} });
  handle = createReconnectingWS({ url: 'ws://here/ws/vision', onMessage: ev => took.push(JSON.parse(ev.data).name), onGap: () => { gaps++; } });
});
afterEach(() => { handle.close(); vi.useRealTimers(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

const say = (name, seq, more = {}) => sockets.at(-1).onmessage({ data: JSON.stringify({ type: 'agentSpawned', name, stream: { run: 'r1', seq }, ...more }) });
const state = (name, seq, number, more = {}) => say(name, seq, { type: 'visionState', revision: { run: 's1', number }, ...more });

describe('the order of live messages', () => {
  it('takes them one after another', () => { say('a', 4); say('b', 5); expect(took).toEqual(['a', 'b']); expect(gaps).toBe(0); });

  it('drops a doubled one and a late one', () => {
    say('a', 4); say('b', 5); say('b again', 5); say('a late', 4);
    expect(took).toEqual(['a', 'b']);
  });

  it('takes the one after a gap and asks for what was missed, once', () => {
    say('a', 4); say('c', 6); say('d', 7);
    expect(took).toEqual(['a', 'c', 'd']);
    expect(gaps).toBe(1);
  });

  it('does not put an older state over a newer one, also when it was sent later', () => {
    state('new', 4, 9); state('old', 5, 8); say('next', 6);
    expect(took).toEqual(['new', 'next']);
    expect(gaps).toBe(0);
  });

  it('takes a state with the same revision: gate documents change without one', () => {
    state('one', 4, 9); state('two', 5, 9);
    expect(took).toEqual(['one', 'two']);
  });

  it('the present state sent on request is taken and closes the gap', () => {
    state('a', 4, 9); say('c', 6); state('caught up', 6, 9, { type: 'hydrate' }); say('d', 7);
    expect(took).toEqual(['a', 'c', 'caught up', 'd']);
    expect(gaps).toBe(1);
  });

  it('a server that started again is followed, whatever its numbers are', () => {
    state('a', 40, 90);
    say('b', 1, { type: 'visionState', stream: { run: 'r2', seq: 1 }, revision: { run: 's2', number: 1 } });
    expect(took).toEqual(['a', 'b']);
    expect(gaps).toBe(0);
  });

  it('a new connection starts its own count', () => {
    say('a', 40); sockets.at(-1).onclose({}); vi.advanceTimersByTime(1000);
    expect(sockets.length).toBe(2);
    say('b', 90);
    expect(took).toEqual(['a', 'b']);
    expect(gaps).toBe(0);
  });

  it('takes messages without a number, as settings to one page are', () => {
    say('a', 4); say('settings', 0, { type: 'settingsState', stream: undefined });
    expect(took).toEqual(['a', 'settings']);
  });
});
