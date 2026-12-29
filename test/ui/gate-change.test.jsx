/**
 * What an approval is about, on the screen (COMP-ROOM-REVIEW 093): before, after and the difference in every place that
 * offers the decision, a sentence where there is no difference, and a page for each fixed address. The replies used here
 * are checked against the contract, the service itself is tested in test/gate-change.test.js.
 */
import '../helpers/idle-socket.js'; // first: the store connects when it is loaded
import React from 'react';
import { it, expect, vi, beforeEach, afterEach } from 'vitest';
import { readFileSync } from 'node:fs';
import Ajv from 'ajv';
import { createTwoFilesPatch } from 'diff';
import { render, screen, fireEvent, cleanup, waitFor, within } from '@testing-library/react';

vi.mock('mermaid', () => ({ default: { initialize: vi.fn(), render: vi.fn().mockResolvedValue({ svg: '<svg></svg>' }) } }));
vi.mock('../../src/contexts/WorkspaceContext.jsx', () => ({ useWorkspace: () => ({ workspace: { id: 'ws-1', root: '/home/me/report-desk' }, loading: false, error: null }) }));
const { default: GateControls } = await import('../../src/components/cockpit/notify/GateControls.jsx');
const { default: GateChange } = await import('../../src/components/shared/GateChange.jsx');
const { default: GatePromptSheet } = await import('../../src/mobile/components/GatePromptSheet.jsx');
const { default: PopoutView } = await import('../../src/components/PopoutView.jsx');
const { popoutName } = await import('../../src/components/popoutName.js');
const { priorRevisionOf } = await import('../../src/components/cockpit/notify/gatePublishers.js');
const { default: DashboardView } = await import('../../src/components/vision/DashboardView.jsx');
const { DialogProvider } = await import('../../src/components/ui/DialogProvider.jsx');
const { NavigationContext } = await import('../../src/lib/navigation.jsx');
const { setWorkspaceId } = await import('../../src/lib/wsFetch.js');

const contract = JSON.parse(readFileSync('docs/features/COMP-ROOM-REVIEW/gate-change-contract.json', 'utf8'));
const ajv = new Ajv({ allErrors: true });
ajv.addSchema(contract);
const isChange = ajv.getSchema(`${contract.$id}#/definitions/change`);

const ID = 'f:plan_gate:1';
const API = `/api/vision/gates/${encodeURIComponent(ID)}`;
const [H1, H2, H3] = ['1', '2', '3'].map((c) => c.repeat(64));
const GATE = { id: ID, flowId: 'f', stepId: 'plan_gate', itemId: 'i', status: 'pending', createdAt: '2026-12-24T10:00:00Z',
  artifact: 'docs/secret-folder/plan.md', artifactSnapshot: 'second line\n', reviewVersion: 'one' };
const before = { source: 'commit', commit: 'abcdef1234567890', version: H1, at: '2026-12-23T10:00:00Z', text: 'first line\n', address: `${API}/versions/${H1}` };
const after = (text, version, over) => ({ version, role: 'opened', text, now: true, address: `${API}/versions/${version}`, ...over });
function reply(over = {}, text = 'second line\n', version = H2) {
  const body = { gateId: ID, file: GATE.artifact, state: 'changed', before, after: after(text, version), reviewVersion: 'one',
    difference: { added: 1, removed: 1, patch: createTwoFilesPatch('plan.md', 'plan.md', 'first line\n', text, 'before', 'after'), address: `${API}/change?to=${version}` }, ...over };
  expect(isChange(body), JSON.stringify(isChange.errors)).toBe(true);
  return body;
}
let answers;
beforeEach(() => {
  setWorkspaceId('ws-1');
  answers = { [`${API}/change`]: reply() };
  vi.stubGlobal('BroadcastChannel', class { postMessage() {} close() {} });
  vi.stubGlobal('fetch', vi.fn(async (url) => {
    const body = answers[String(url)];
    return { ok: !!body, status: body ? 200 : 404, json: async () => body ?? {} };
  }));
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); localStorage.clear(); window.history.replaceState(null, '', '/'); });

const drawer = (gate, resolveGate = vi.fn()) => (
  <NavigationContext.Provider value={{ resolveGate, gateOf: () => ({ gate, actionable: true }) }}>
    <GateControls gateId={gate.id} scope="ws-1" />
  </NavigationContext.Provider>
);
const page = (path) => { window.history.replaceState(null, '', '/?popout=' + encodeURIComponent(path) + '&workspace=ws-1'); return render(<PopoutView path={path} />); };

it('the alert shows before, after and the changed lines, in plain words and with no path or id', async () => {
  render(drawer(GATE));
  const box = await screen.findByTestId('gate-change');
  expect(within(box).getByRole('heading').textContent).toBe('What changed in plan.md');
  expect(within(box).getByTestId('gate-change-before').textContent).toMatch(/commit abcdef1, /);
  expect(within(box).getByTestId('gate-change-after').textContent).toMatch(/as the file is now/);
  expect(within(box).getByTestId('gate-change-counts').textContent).toBe('1 line added, 1 line removed');
  expect(within(box).getByTestId('gate-change-lines').textContent).toBe('From line 1- first line+ second line');
  // Each side names its version by the first signs only (COMP-ROOM-ACCEPTANCE, A14); the full number stays out.
  expect(within(box).getByTestId('gate-change-before').textContent).toMatch(/Version 1{12}(?!1)/);
  expect(within(box).getByTestId('gate-change-after').textContent).toMatch(/Version 2{12}(?!2)/);
  expect(box.textContent).not.toMatch(/secret-folder|plan_gate|1{13}|2{13}|api/);
});

it('a text that changes while the page is open is shown at once, and the old answer waits for a look', async () => {
  const resolveGate = vi.fn(async () => ({ ok: true }));
  const { rerender } = render(drawer(GATE, resolveGate));
  await screen.findByText(/second line/);
  answers[`${API}/change`] = reply({ reviewVersion: 'two' }, 'third line\n', H3);
  rerender(drawer({ ...GATE, reviewVersion: 'two', artifactChange: 'changed', artifactNow: 'third line\n' }, resolveGate));
  expect(screen.queryByText(/second line/)).toBeNull();
  expect((await screen.findByTestId('gate-change-lines')).textContent).toMatch(/third line/);
  expect(screen.getByTestId('gate-approve').disabled).toBe(true);
  fireEvent.click(screen.getByText('Review latest version'));
  fireEvent.click(screen.getByTestId('gate-approve'));
  expect(resolveGate).toHaveBeenCalledWith(ID, 'approved', undefined, { workspaceId: 'ws-1', reviewVersion: 'two' });
});

it.each([
  ['first', { before: null }, /^This is the first version\./],
  ['unknown', { before: null }, /was not recorded, so what changed is unknown/],
  ['gone', { before: { ...before, text: null, address: null } }, /its text is no longer there/],
  ['same', {}, /^Nothing changed\./],
  ['withheld', { before: null, after: null, file: null, reason: 'Only on the computer.' }, /^Only on the computer\.$/],
])('%s is said in a sentence, with no empty difference', async (state, over, words) => {
  answers[`${API}/change`] = reply({ state, difference: null, ...over });
  render(<GateChange gate={GATE} />);
  expect((await screen.findByTestId('gate-change-sentence')).textContent).toMatch(words);
  expect(screen.queryByTestId('gate-change-lines')).toBeNull();
  expect(screen.queryByTestId('gate-change-counts')).toBeNull();
});

it('a gate about no file asks for nothing, and a failed read says so and can be tried again', async () => {
  const { unmount } = render(<GateChange gate={{ ...GATE, artifact: undefined }} />);
  expect(fetch).not.toHaveBeenCalled();
  unmount();
  const kept = answers[`${API}/change`];
  delete answers[`${API}/change`];
  render(<GateChange gate={GATE} />);
  await screen.findByRole('alert');
  answers[`${API}/change`] = kept;
  fireEvent.click(screen.getByText('Try again'));
  await screen.findByTestId('gate-change-lines');
});

it('Project home shows the change under each waiting gate of the current feature, once', async () => {
  const last = { ...GATE, id: 'e', status: 'resolved', resolvedAt: '2026-12-24T09:00:00Z', outcome: 'revise', comment: 'More.', artifactSnapshot: 'old\n', artifact: 'docs/letter.md' };
  render(<DialogProvider><DashboardView items={[{ id: 'i', title: 'Report', featureCode: 'R-1' }]} gates={[last, GATE]} featureCode="R-1" onResolveGate={vi.fn()} /></DialogProvider>);
  expect((await screen.findByTestId('gate-change-lines')).textContent).toMatch(/second line/);
  expect(screen.getAllByTestId('gate-change')).toHaveLength(1);
  expect(document.body.textContent).not.toMatch(/Since the last round/); // that round was about another file
});

it('the changes since the last round are only shown for the same file, not between two files of one step', () => {
  const last = { ...GATE, id: 'e', status: 'resolved', resolvedAt: '2026-12-24T09:00:00Z', outcome: 'revise', comment: 'More.', artifactSnapshot: 'old\n' };
  expect(priorRevisionOf([last, GATE], GATE).priorSnapshot).toBe('old\n');
  expect(priorRevisionOf([{ ...last, artifact: 'docs/letter.md' }, GATE], GATE)).toMatchObject({ comment: 'More.', priorSnapshot: null });
});

it('an answered gate reads its change only when asked, and names the version that was answered', async () => {
  answers[`${API}/change`] = reply({ after: after('second line\n', H2, { role: 'answered', now: false }) });
  render(<GateChange gate={{ ...GATE, status: 'resolved' }} closed />);
  expect(fetch).not.toHaveBeenCalled();
  fireEvent.click(screen.getByText('What changed'));
  expect((await screen.findByTestId('gate-change-after')).textContent).toMatch(/as it was answered/);
});

it('two versions too far apart are said, with no invented counts', async () => {
  answers[`${API}/change`] = reply({ difference: { added: null, removed: null, patch: null, address: `${API}/change?to=${H2}` } });
  render(<GateChange gate={GATE} />);
  await screen.findByText(/too far apart to compare here/);
  expect(screen.queryByTestId('gate-change-counts')).toBeNull();
});

it('each part opens a page of its own that shows the same text', async () => {
  render(<GateChange gate={GATE} />);
  await screen.findByTestId('gate-change');
  const paths = ['before', 'after', 'difference'].map((part) => {
    const url = new URL(screen.getByTestId(`gate-change-open-${part}`).href);
    expect(url.searchParams.get('workspace')).toBe('ws-1');
    return url.searchParams.get('popout');
  });
  expect(paths.map(popoutName)).toEqual(['plan.md, version before', 'plan.md, version after', 'plan.md, what changed']);
  cleanup();
  answers = { [`${API}/versions/${H1}`]: { text: 'first line\n' }, [`${API}/versions/${H2}`]: { text: 'second line\n' }, [`${API}/change?to=${H2}`]: reply() };
  for (const [i, words] of [/first line/, /second line/, /first line.*second line/].entries()) {
    page(paths[i]);
    await waitFor(() => expect(screen.getByTestId('gate-page').textContent).toMatch(words));
    expect(document.title).toBe(`${popoutName(paths[i])} — report-desk — Compose`);
    expect(screen.getByTestId('gate-page').textContent).not.toMatch(/as the file is now/); // read again later, that would be wrong
    cleanup();
  }
});

it('an address that names nothing says so', async () => {
  page(`gate://${encodeURIComponent(ID)}/before/${H3}/plan.md`);
  expect((await screen.findByRole('alert')).textContent).toMatch(/This version is not there/);
  cleanup();
  page('gate://nonsense');
  expect(screen.getByRole('alert').textContent).toMatch(/names no version of an approval/);
});

it('the phone shows the same change and opens no second window', async () => {
  render(<GatePromptSheet gate={GATE} onResolve={vi.fn()} onClose={vi.fn()} />);
  expect((await screen.findByTestId('gate-change-lines')).textContent).toMatch(/second line/);
  expect(screen.queryByRole('link')).toBeNull();
  expect(screen.getAllByText('Read this version').length).toBe(2);
});

it('a document reading for an earlier version cannot enable approval on the current gate', async () => {
  // The gate list has advanced while the change reader still returns its previous revision.
  const resolveGate = vi.fn();
  const open = gate => <NavigationContext.Provider value={{ resolveGate, gateOf: () => ({ gate, actionable: true }) }}>
    <GateControls gateId={ID} scope="ws-1" confirmApproval />
  </NavigationContext.Provider>;
  const { rerender } = render(open({ ...GATE, reviewVersion: 'two' }));
  expect((await screen.findByTestId('gate-change-lines')).textContent).toMatch(/second line/);
  await screen.findByText(/The file changed/);
  const approve = screen.getByTestId('gate-approve');
  expect(approve.disabled).toBe(true);
  fireEvent.click(approve);
  expect(screen.queryByTestId('gate-confirm')).toBeNull();
  expect(screen.queryByTestId('gate-artifact-body')).toBeNull();
  expect(resolveGate).not.toHaveBeenCalled();
  answers[API + '/change'] = reply({ reviewVersion: 'three' }, 'third line\n', H3);
  rerender(open({ ...GATE, reviewVersion: 'three' }));
  await screen.findByText(/third line/);
  fireEvent.click(screen.getByText('Review latest version'));
  expect((await screen.findByTestId('gate-artifact-body')).textContent).toContain('third line');
  expect(approve.disabled).toBe(false);
  fireEvent.click(approve);
  expect(screen.getByTestId('gate-confirm').textContent).toContain('three');
  expect(resolveGate).not.toHaveBeenCalled();
});
