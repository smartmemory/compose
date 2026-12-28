/**
 * COMP-APICALL-ERRORS-1: a failed server call through the vision store's apiCall
 * must show a toast (compose:notify, level error), return {error}, and never throw.
 */
import '../helpers/idle-socket.js'; // first: the store connects when it is loaded
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { useVisionStore } from '../../src/components/vision/useVisionStore.js';

let toasts;
const onNotify = (e) => toasts.push(e.detail);
const reply = (status, body) => vi.fn(async () => new Response(JSON.stringify(body), { status }));

beforeEach(() => { toasts = []; window.addEventListener('compose:notify', onNotify); vi.spyOn(console, 'error').mockImplementation(() => {}); });
afterEach(() => { window.removeEventListener('compose:notify', onNotify); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

describe('apiCall failure surfacing', () => {
  it('HTTP 500 on createItem: toast with server error, returns {error}', async () => {
    vi.stubGlobal('fetch', reply(500, { error: 'boom' }));
    const r = await useVisionStore.getState().createItem({ type: 'task', title: 'x' });
    expect(r.error).toBe('boom');
    expect(toasts).toHaveLength(1);
    expect(toasts[0].level).toBe('error');
    expect(toasts[0].message).toContain('boom');
  });

  // COMP-V2-ACCEPTANCE-FIXES-1: the sentence is for the person, the raw text beside it for the console.
  it('shows the sentence of a change that was not saved as it is, and logs the raw text', async () => {
    vi.stubGlobal('fetch', reply(500, { error: 'Compose could not save this.', code: 'VisionStateNotSaved', detail: '[vision] failed to persist ENOSPC' }));
    const r = await useVisionStore.getState().createItem({ type: 'task', title: 'x' });
    expect(r).toEqual({ error: 'Compose could not save this.', notified: true });
    expect(toasts.map(t => t.message)).toEqual(['Compose could not save this.']);
    expect(JSON.stringify(console.error.mock.calls)).toContain('failed to persist ENOSPC');
  });

  it('stopped server (fetch rejects) on deleteItem: toast, returns {error}, no throw', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => { throw new TypeError('Failed to fetch'); }));
    const r = await useVisionStore.getState().deleteItem('abc');
    expect(r.error).toContain('Failed to fetch');
    expect(toasts.map(t => t.level)).toEqual(['error']);
  });

  it('resolveGate on a 409 expired gate: toast + {error}', async () => {
    vi.stubGlobal('fetch', reply(409, { error: 'gate expired' }));
    useVisionStore.setState({ snapshotWorkspace: 'ws-1' }); // r2: a decision is made on records the server placed
    const r = await useVisionStore.getState().resolveGate('g1', 'approved', undefined, { workspaceId: 'ws-1' }); // r3: callers name their gate's project
    expect(r.error).toBe('gate expired');
    expect(toasts[0].message).toContain('gate expired');
  });

  it('non-JSON error body falls back to HTTP status', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response('<html>', { status: 502 })));
    const r = await useVisionStore.getState().updateSettings({});
    expect(r.error).toBe('HTTP 502');
    expect(toasts).toHaveLength(1);
  });

  it('saveAsTemplate failure is silent (caller shows it inline) but still returns {error}', async () => {
    vi.stubGlobal('fetch', reply(409, { error: 'id collision' }));
    useVisionStore.setState({ editorModel: { version: '0.2' }, editorErrors: { errors: [] }, editorYamlPending: false });
    const r = await useVisionStore.getState().saveAsTemplate({ filename: 'a.stratum.yaml', metadata: { id: 'a' } });
    expect(r.error).toBe('id collision');
    expect(toasts).toHaveLength(0);
  });

  it('success path unchanged: no toast, data returned', async () => {
    vi.stubGlobal('fetch', reply(200, { ok: true, id: 'n1' }));
    const r = await useVisionStore.getState().createItem({ type: 'task', title: 'x' });
    expect(r.id).toBe('n1');
    expect(toasts).toHaveLength(0);
  });
});
