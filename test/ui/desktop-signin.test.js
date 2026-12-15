/**
 * COMP-OVERVIEW-4: the desktop shell signs in with the browser's stored device pairing, and the pairing page's way back
 * is same-origin only. Real wsFetch module; fetch is stubbed (no network).
 */
import { describe, it, expect, beforeEach, vi } from 'vitest';
import { REFRESH_KEY, ACCESS_KEY, EXPIRY_KEY, setSensitiveToken } from '../../src/lib/compose-api.js';
import { adoptStoredPairing, getAuthMode, setAuthMode, wsFetch, safeNextPath, pairLinkBackTo } from '../../src/lib/wsFetch.js';

beforeEach(() => { localStorage.clear(); setAuthMode('cockpit'); setSensitiveToken(null); });

describe('adoptStoredPairing', () => {
  it('stays in cockpit mode with no stored pairing', () => {
    expect(adoptStoredPairing()).toBe(false);
    expect(getAuthMode()).toBe('cockpit');
  });

  it('enters paired mode with a stored pairing, and wsFetch then sends the access token as a Bearer credential', async () => {
    localStorage.setItem(REFRESH_KEY, 'refresh-tok');
    localStorage.setItem(ACCESS_KEY, 'access-jwt');
    localStorage.setItem(EXPIRY_KEY, String(Date.now() + 600_000));
    expect(adoptStoredPairing()).toBe(true);
    expect(getAuthMode()).toBe('mobile-paired');
    const seen = [];
    globalThis.fetch = vi.fn(async (url, opts) => { seen.push({ url, opts }); return { ok: true, status: 200, json: async () => ({ reply: 'accepted' }), clone() { return this; } }; });
    await wsFetch('/api/fleet/owner-answer', { method: 'POST', body: '{}' });
    expect(seen.length).toBe(1);
    expect(seen[0].opts.headers.Authorization).toBe('Bearer access-jwt');
  });
});

describe('safeNextPath and pairLinkBackTo', () => {
  it('keeps a same-origin path and refuses the rest', () => {
    expect(safeNextPath('/?view=first&tab=review')).toBe('/?view=first&tab=review');
    for (const bad of ['//evil.example', 'https://evil.example/', '/\\evil', 'review', '/m/pair?code=x', null, '/a\u0000b']) expect(safeNextPath(bad)).toBe(null);
  });
  it('links to the pairing page with the way back', () => {
    expect(pairLinkBackTo('/?view=first&tab=review')).toBe('/m/pair?next=' + encodeURIComponent('/?view=first&tab=review'));
    expect(pairLinkBackTo('//evil')).toBe('/m/pair?next=%2F');
  });
});
