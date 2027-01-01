/** Open and kept build copies: what is said about them, and the two requests a person can make. */
import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import BuildFolders, { BuildCopy, BuildFoldersSummary } from '../../src/components/build/BuildFolders.jsx';
import { factsOf, resultWords, sizeWords, withWork, workState } from '../../src/lib/buildWork.js';
import { buildDisposition } from '../../src/lib/buildDisposition.js';
import { refreshBuildWork } from '../../src/lib/useBuildWork.js';

const MERGE = null;
const row = (over = {}) => ({
  id: 'w1', code: 'SHOP-1', mode: 'feature', flowId: 'f1', phase: 'retained', result: 'complete', live: false, interrupted: false,
  project: '/p/shop', path: '/h/.compose/builds/w1/repo', folder: true, branch: 'main', base: 'aaaaaaa111', createdAt: '2026-12-27T01:00:00Z',
  updatedAt: '2026-12-27T02:00:00Z', reason: 'Your project changed in the same places.', drafts: null,
  seal: { commit: 'bbbbbbb222', count: 2, files: ['a', 'b'] }, checks: null, conflict: null, delivery: null, hold: null, ready: true,
  discarded: null, reclaimed: null, refused: { integrate: MERGE, discard: null }, busy: false, ...over,
});
const merged = (over) => row({ phase: 'removed', folder: false, reason: null, delivery: { commit: 'ccccccc333', at: 'x', count: 2, files: [] },
  refused: { integrate: 'This work is already merged.', discard: 'This work is already merged.' }, ...over });

let rows;
let contents;
let answers;
let posts;
const json = (body, status = 200) => new Response(JSON.stringify(body), { status });

beforeEach(() => {
  rows = [row()];
  contents = json;
  answers = {};
  posts = [];
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  globalThis.fetch = vi.fn(async (url, opts = {}) => {
    const path = String(url);
    if (opts.method === 'POST') {
      const action = path.split('/').pop();
      posts.push({ path, body: JSON.parse(opts.body) });
      return answers[action]();
    }
    if (path.endsWith('/contents')) return contents({ id: 'w1', count: 3, files: ['src/new.js', 'src/desk.js'], commit: 'x' });
    if (path.endsWith('/work-sizes')) return json({ sizes: Object.fromEntries((rows ?? []).map((r) => [r.id, 5 * 1024 * 1024])), bytes: 5 * 1024 * 1024 * (rows ?? []).length, unread: 0 });
    if (path.endsWith('/api/build/work')) return rows ? json({ work: rows }) : json({ error: 'no' }, 503);
    return json({});
  });
});
afterEach(() => { cleanup(); vi.restoreAllMocks(); });

const show = async (props) => {
  render(<BuildFolders {...props} />);
  await act(() => refreshBuildWork()); // the page keeps one reading for all its places, also between two tests
  return screen.findAllByTestId('build-folder');
};
const retry = () => screen.getByRole('button', { name: 'Retry integration of SHOP-1' });
const openDiscard = async () => {
  fireEvent.click(screen.getByRole('button', { name: 'Discard the build of SHOP-1' }));
  return screen.findByRole('dialog');
};

describe('the words of a build copy', () => {
  it('no phase and no result is ever called complete, done or approved', () => {
    for (const phase of ['creating', 'setup', 'setup-failed', 'working', 'running', 'paused', 'sealing', 'sealed', 'checking', 'checked', 'delivering', 'retained', 'removing', 'removed']) {
      for (const result of [null, 'running', 'complete', 'failed', 'aborted', 'killed']) {
        for (const live of [true, false]) {
          const work = row({ phase, result, live });
          expect(workState(work).word + ' ' + (resultWords(work) ?? '')).not.toMatch(/\b(complete[d]?|done|approved|merged as)\b/i);
          expect(workState(work).word).not.toBe('Merged');
        }
      }
    }
    expect(workState(merged()).word).toBe('Merged');
    const gone = { phase: 'removed', folder: false, reclaimed: { at: 'x' } };
    expect(workState(row({ ...gone, result: null })).word).toBe('Never used, cleaned up');
    expect(workState(row({ ...gone, result: 'complete' })).word).toBe('Nothing changed, cleaned up');
    expect(factsOf(row({ checks: 'passed' }))).toContain('Combined version checked');
    expect(factsOf(row({ checks: 'no-signal' })).join()).not.toMatch(/checked/);
  });

  it('a run that ended well but is not merged needs review; the same run is complete once it is merged', () => {
    const build = { featureCode: 'SHOP-1', flowId: 'f1', status: 'complete' };
    const words = (work) => JSON.stringify(buildDisposition(withWork(build, [work])));
    expect(words(row())).not.toEqual(words(merged()));
    expect(words(row())).toMatch(/review/i);
    expect(words(merged())).not.toMatch(/review/i);
    expect(withWork({ ...build, flowId: 'another' }, [row()]).copy).toBeUndefined();
  });

  it('size', () => {
    expect([sizeWords(0), sizeWords(1.5 * 1024 ** 2), sizeWords(20 * 1024 ** 3), sizeWords(null)]).toEqual(['0 KB', '1.5 MB', '20 GB', 'size unknown']);
  });
});

describe('the list', () => {
  it('shows place, size, result, reason, next step, and that a retry runs no model', async () => {
    const [li] = await show();
    await waitFor(() => expect(li.textContent).toContain('5.0 MB'));
    for (const words of ['Kept, not merged', 'The run ended well.', 'Why it is kept: Your project changed in the same places.', 'Next: ', '/h/.compose/builds/w1/repo', 'Saved as bbbbbbb', 'No agent runs and no model is called']) {
      expect(li.textContent).toContain(words);
    }
    expect(screen.getByTestId('build-folders-total').textContent).toBe('1 build is not merged · 5.0 MB on disk');
    expect(document.getElementById(retry().getAttribute('aria-describedby')).textContent).toContain('no model');
  });

  it('a build that waits for a test slot says since when, claims no running test, and the wait can be ended here', async () => {
    const waitingSince = new Date(Date.now() - 3.5 * 60_000).toISOString();
    rows = [row({ phase: 'checking', live: true, checks: 'running', reason: null, testSlot: { waitingSince, stop: true }, refused: { integrate: 'busy', discard: 'busy' } })];
    const [li] = await show();
    const at = new Date(waitingSince).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
    expect(li.textContent).toContain('Waits for a test slot since ' + at + ' (3 minutes)');
    expect(li.getAttribute('aria-label')).toBe('SHOP-1, Waiting for a test slot');
    expect(li.textContent).not.toContain('Tests are running');
    answers['stop-waiting'] = () => { rows = [row({ reason: 'You stopped the wait for a test slot.' })]; return json({ ok: true }); };
    fireEvent.click(screen.getByRole('button', { name: 'Stop waiting for a test slot for SHOP-1' }));
    await waitFor(() => expect(retry()).toBeTruthy());
    expect(posts.map(({ path }) => path.split('/').slice(-2).join('/'))).toEqual(['w1/stop-waiting']);
    expect(posts[0].body.waitingSince).toBe(waitingSince);
  });

  it('the wait of a build in another program is shown without a button, and a refused end is said', async () => {
    const waitingSince = new Date().toISOString();
    rows = [row({ phase: 'running', live: true, testSlot: { waitingSince, stop: false } })];
    const [li] = await show();
    expect(li.textContent).toContain('To end the wait, stop the build where it was started.');
    expect(screen.queryByRole('button', { name: /Stop waiting/ })).toBeNull();
    rows = [row({ phase: 'running', live: true, testSlot: { waitingSince, stop: true } })];
    await act(() => refreshBuildWork());
    answers['stop-waiting'] = () => json({ error: 'It does not wait any more.' }, 409);
    fireEvent.click(screen.getByRole('button', { name: /Stop waiting/ }));
    expect((await screen.findByRole('alert')).textContent).toContain('It does not wait any more.');
  });

  it('merged and cleaned up copies are not listed; merged ones with a folder left are, without actions', async () => {
    rows = [merged(), merged({ id: 'w2', code: 'SHOP-2', phase: 'delivering', folder: true })];
    const list = await show();
    expect(list).toHaveLength(1);
    expect(list[0].textContent).toContain('Its copy is still there and will be cleaned up.');
    expect(within(list[0]).queryByRole('button', { name: /Retry|Discard/ })).toBeNull();
  });

  it('a refused action is not offered, and its reason is said', async () => {
    rows = [row({ result: 'failed', ready: false, refused: { integrate: 'The run did not end well, so there is no checked result to merge.', discard: null } })];
    const [li] = await show();
    expect(li.textContent).toContain('The run failed.');
    expect(li.textContent).toContain('no checked result to merge');
    expect(screen.queryByRole('button', { name: /Retry integration/ })).toBeNull();
  });

  it('a document that changed since the build read it is named before a retry accepts it', async () => {
    rows = [row({ inputsChanged: ['plan.md'] })];
    const [li] = await show();
    expect(li.textContent).toContain('Read the change in plan.md. A retry accepts it');
    expect(within(li).getByRole('button', { name: /Retry integration/ })).toBeTruthy();
  });

  it('conflict, missing folder, interrupted run and unreadable record each say what to do', async () => {
    rows = [
      row({ conflict: { ours: 'bbbbbbb222', theirs: 'ddddddd444', files: ['src/desk.js'] } }),
      row({ id: 'w2', code: 'SHOP-2', folder: false, refused: { integrate: 'gone', discard: null } }),
      row({ id: 'w3', code: 'SHOP-3', phase: 'running', result: 'running', interrupted: true, ready: false, refused: { integrate: 'The run did not end well.', discard: null } }),
      { id: null, file: 'x.json', phase: 'unreadable', live: false, reason: 'not JSON', refused: { integrate: 'u', discard: 'u' } },
    ];
    const text = (await show()).map((li) => li.textContent);
    expect(text[0]).toContain('Settle src/desk.js in the copy');
    expect(text[0]).toContain('your project has ddddddd');
    expect(text[1]).toContain('Folder missing');
    expect(text[2]).toContain('Interrupted, not merged');
    expect(text[2]).toContain('The program ended before the run did.');
    expect(text[3]).toContain('Look at x.json');
    expect(within(screen.getAllByTestId('build-folder')[3]).queryByRole('button')).toBeNull();
  });

  it('a failed reading keeps the last rows and says so; it is never an empty list', async () => {
    await show();
    rows = null;
    await act(() => refreshBuildWork());
    expect(screen.getAllByTestId('build-folder')).toHaveLength(1);
    expect(screen.getByTestId('build-folders-error').textContent).toContain('This is the last state that was read.');
    rows = [];
    fireEvent.click(screen.getByRole('button', { name: 'Read again' }));
    await waitFor(() => expect(screen.queryByTestId('build-folders')).toBeNull());
  });

  it('is read again when the page is looked at again', async () => {
    await show();
    rows = [row({ phase: 'removed', folder: false, discarded: { at: 'x' } })];
    fireEvent.focus(window);
    await waitFor(() => expect(screen.queryByTestId('build-folder')).toBeNull());
  });

  it('many copies: what can be finished now comes first, the rest is one press away', async () => {
    const failed = (n) => row({ id: 'x' + n, code: 'FAIL-' + n, refused: { integrate: 'The run did not end well.', discard: null } });
    rows = [row({ id: 'live', code: 'LIVE-1', phase: 'running', live: true }), ...Array.from({ length: 6 }, (_, n) => failed(n)), row()];
    const list = await show();
    expect(list).toHaveLength(5);
    expect(list[0].textContent).toContain('SHOP-1');
    expect(screen.getByTestId('build-folders-total').textContent).toContain('7 builds are not merged');
    const more = screen.getByRole('button', { name: 'Show 3 more' });
    fireEvent.click(more);
    expect(more.getAttribute('aria-expanded')).toBe('true');
    expect(screen.getAllByTestId('build-folder').at(-1).textContent).toContain('LIVE-1');
  });

  it('the search narrows the rows and says that others exist', async () => {
    rows = [row(), row({ id: 'w2', code: 'DESK-2' })];
    expect(await show({ search: 'desk' })).toHaveLength(1);
    expect(screen.getByTestId('build-folders-total').textContent).toContain('2 builds are not merged');
    expect(screen.getByTestId('build-folders-total').textContent).toContain('1 match the search');
  });

  it('the phone has no Open (the folder is on the computer) but the path', async () => {
    await show({ phone: true });
    expect(screen.queryByRole('button', { name: /^Open/ })).toBeNull();
    expect(screen.getByRole('button', { name: 'Copy the path of SHOP-1' })).toBeTruthy();
  });

  it('a build record shows its own copy, another attempt of the same item does not', async () => {
    render(<><BuildCopy build={{ featureCode: 'SHOP-1', flowId: 'f1' }} /><BuildCopy build={{ featureCode: 'SHOP-1', flowId: 'f0' }} /></>);
    expect(await screen.findAllByTestId('build-copy')).toHaveLength(1);
  });

  it('Home says how many wait and leads to them', async () => {
    const onOpen = vi.fn();
    render(<BuildFoldersSummary onOpen={onOpen} />);
    fireEvent.click(await screen.findByRole('button', { name: /1 build is not merged/ }));
    expect(onOpen).toHaveBeenCalled();
  });
});

describe('Retry integration', () => {
  it('sends the state the person saw, once for a double press, and says what was merged', async () => {
    let finish;
    answers.integrate = () => new Promise((resolve) => { finish = () => resolve(json({ ok: true, work: merged() })); });
    await show();
    fireEvent.click(retry());
    fireEvent.click(retry());
    await waitFor(() => expect(finish).toBeTruthy());
    expect(retry().disabled).toBe(true);
    rows = [merged()];
    finish();
    await waitFor(() => expect(screen.getByTestId('build-folders-said').textContent).toBe('SHOP-1 is merged into main as ccccccc.'));
    expect(posts).toEqual([{ path: expect.stringContaining('/api/build/work/w1/integrate'), body: { expected: { phase: 'retained', updatedAt: '2026-12-27T02:00:00Z' } } }]);
    expect(document.activeElement.textContent).toBe('Build copies');
  });

  it('a merge that does not finish the item says that the item stays open', async () => {
    answers.integrate = () => { rows = [merged()]; return json({ ok: true, work: merged(), completion: { held: true, reason: 'The release check is missing.' } }); };
    await show();
    fireEvent.click(retry());
    await waitFor(() => expect(screen.getByTestId('build-folders-said').textContent).toContain('The item itself stays open. The release check is missing.'));
  });

  it('a refusal is shown as it is and the work stays', async () => {
    answers.integrate = () => json({ error: 'Your project has changes that are not committed.', work: row() }, 409);
    await show();
    fireEvent.click(retry());
    expect((await screen.findByRole('alert')).textContent).toBe('Your project has changes that are not committed.');
    await waitFor(() => expect(retry().disabled).toBe(false));
  });

  it('a lost answer is not called a failure or a success', async () => {
    answers.integrate = () => { throw new TypeError('network'); };
    await show();
    fireEvent.click(retry());
    expect((await screen.findByRole('alert')).textContent).toContain('it is not known whether the work was merged');
  });

  it('a new combined version is approved by name, never by a plain retry', async () => {
    rows = [row({ hold: { kind: 'approval', commit: 'eeeeeee555', reason: 'moved' } })];
    answers.integrate = () => json({ ok: true, work: merged() });
    await show();
    expect(screen.queryByRole('button', { name: /Retry integration/ })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Approve eeeeeee and merge SHOP-1' }));
    await waitFor(() => expect(posts[0]?.body.approve).toBe('eeeeeee555'));
  });
});

describe('A build that never reached its end', () => {
  it('names the open approval, and only the button with the version gives the yes', async () => {
    rows = [row({ hold: { kind: 'approval', commit: 'eeeeeee555', reason: 'never asked', owed: ['ship_gate', 'announce'] } })];
    const [shown] = await show();
    expect(shown.textContent).toContain('Still open: ship_gate, announce. The version eeeeeee needs your approval before it is merged.');
    expect(shown.textContent).not.toContain('changed since the review');
    expect(screen.queryByRole('button', { name: /Retry integration/ })).toBeNull();
  });

  it('says what to do about a score below the limit', async () => {
    rows = [row({ hold: { kind: 'health', reason: 'The health score of this build is 60 of 100, and this project asks for at least 80.' } })];
    const [shown] = await show();
    expect(shown.textContent).toContain('change the lowest quality score in Settings and merge this one again');
  });
});

describe('What the merge does not say', () => {
  it('names the files a commit hook changed after the review, and whether they are checked', async () => {
    rows = [row({ hook: { count: 7, files: ['a.js', 'b.js', 'c.js', 'd.js', 'e.js', 'f.js', 'g.js'], unchecked: true } })];
    const [shown] = await show();
    expect(shown.textContent).toContain('After the review a commit hook of the project changed a.js, b.js, c.js, d.js, e.js and 2 more. That version is checked again before it is merged.');
    rows = [merged({ hook: { count: 1, files: ['a.js'], unchecked: false } })];
    render(<BuildCopy build={{ flowId: 'f1' }} />);
    await act(() => refreshBuildWork());
    expect(screen.getByTestId('build-copy').textContent).toContain('a commit hook of the project changed a.js.');
    expect(screen.getByTestId('build-copy').textContent).not.toContain('checked again');
  });

  it('says that Devin worked without the protection, in the list and at the build, and says nothing for the others', async () => {
    const off = { status: 'off', reason: 'devin-allowed-in-user-config' };
    rows = [row({ writeProtection: off }), row({ id: 'w2', flowId: 'f2', code: 'SHOP-2' })];
    const [first, second] = await show();
    expect(first.textContent).toContain('Devin worked in this build without the protection of your original project.');
    expect(second.textContent).not.toContain('Devin');
    cleanup();
    render(<BuildCopy build={{ flowId: 'f1' }} />);
    expect((await screen.findByTestId('build-copy')).textContent).toContain('Devin worked in this build');
  });

  it('a merged build whose item stays open is never shown as complete', async () => {
    const open = merged({ folder: true, phase: 'delivered', completion: { held: true, reason: 'The tests were not confirmed.' } });
    rows = [open];
    const [shown] = await show();
    expect(shown.textContent).toContain('The item itself stays open. The tests were not confirmed.');
    expect(shown.textContent).not.toContain('Nothing to do');
    const build = { flowId: 'f1', status: 'complete' };
    expect(buildDisposition(withWork(build, [open]))).toBe('review');
    expect(buildDisposition(withWork(build, [merged({ completion: { held: false, reason: null } })]))).toBe('complete');
  });
});

describe('Discard', () => {
  it('names what is lost, has the focus on Cancel, and Cancel sends nothing', async () => {
    await show();
    const dialog = await openDiscard();
    await waitFor(() => expect(dialog.textContent).toContain('3 files that are lost:'));
    expect(dialog.textContent).toContain('src/new.js');
    expect(dialog.textContent).toContain('and 1 more');
    expect(dialog.textContent).toContain('cannot be undone');
    expect(document.activeElement).toBe(within(dialog).getByRole('button', { name: 'Cancel' }));
    fireEvent.click(document.activeElement);
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    await waitFor(() => expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Discard the build of SHOP-1' })));
    expect(posts).toEqual([]);
  });

  it('cannot be confirmed while it is not known what is lost', async () => {
    contents = () => json({ error: 'What this folder holds could not be read.' }, 409);
    await show();
    const dialog = await openDiscard();
    await within(dialog).findByRole('alert');
    const yes = within(dialog).getByRole('button', { name: 'Discard the work' });
    expect(yes.disabled).toBe(true);
    fireEvent.click(yes);
    expect(posts).toEqual([]);
    contents = json;
    fireEvent.click(within(dialog).getByRole('button', { name: 'Try again' }));
    await waitFor(() => expect(yes.disabled).toBe(false));
  });

  it('confirms this copy and this state, once for a double press', async () => {
    answers.discard = () => { rows = []; return json({ ok: true, work: row({ phase: 'removed' }) }); };
    await show();
    const dialog = await openDiscard();
    const yes = within(dialog).getByRole('button', { name: 'Discard the work' });
    await waitFor(() => expect(yes.disabled).toBe(false));
    fireEvent.click(yes);
    fireEvent.click(yes);
    await waitFor(() => expect(screen.getByTestId('build-folders-said').textContent).toBe('The copy of SHOP-1 is deleted. Nothing of it was merged.'));
    expect(posts).toEqual([{ path: expect.stringContaining('/work/w1/discard'), body: { confirm: 'w1', expected: { phase: 'retained', updatedAt: '2026-12-27T02:00:00Z' } } }]);
  });

  it('after a refusal the question has to be asked anew', async () => {
    answers.discard = () => json({ error: 'The build changed meanwhile.' }, 409);
    await show();
    const dialog = await openDiscard();
    const yes = within(dialog).getByRole('button', { name: 'Discard the work' });
    await waitFor(() => expect(yes.disabled).toBe(false));
    fireEvent.click(yes);
    expect((await within(dialog).findByRole('alert')).textContent).toBe('The build changed meanwhile.');
    expect(within(dialog).queryByRole('button', { name: 'Discard the work' })).toBeNull();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Close' }));
    expect(await screen.findAllByTestId('build-folder')).toHaveLength(1);
  });
});

it('a no-test hold distinguishes testing again from an explicit approval of this version without tests', async () => {
  rows = [row({ reason: 'No test command found.', hold: { kind: 'approval', commit: 'bbbbbbb222', withoutTests: 'no-command' } })];
  answers.integrate = () => json({ ok: true, work: { delivery: { commit: 'bbbbbbb222', testDecision: 'person' } } });
  await show();
  expect(screen.getByText(/no tests ran/i)).toBeTruthy();
  expect(retry()).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: /approve bbbbbbb.*without tests.*SHOP-1/i }));
  await waitFor(() => expect(posts[0]?.body.approve).toBe('bbbbbbb222'));
  await waitFor(() => expect(screen.getByTestId('build-folders-said').textContent).toMatch(/merged without tests, approved for this revision only/i));
});

it('retrying a held test never sends approval', async () => {
  rows = [row({ hold: { kind: 'approval', commit: 'bbbbbbb222', withoutTests: 'missing' } })];
  answers.integrate = () => json({ error: 'Install the runner.' }, 409);
  await show();
  fireEvent.click(retry());
  await screen.findByText('Install the runner.');
  expect(posts).toHaveLength(1);
  expect(posts[0].body).toEqual({ expected: { phase: 'retained', updatedAt: rows[0].updatedAt } });
});

describe('Review before a merge or a discard', () => {
  let inspected;
  beforeEach(() => { inspected = { commit: 'bbbbbbb222', copyRevision: 'f'.repeat(64), destination: 'ddddddd444', projectChanges: { count: 1, files: ['src/other.js'] } }; });
  const held = { kind: 'approval', commit: 'eeeeeee555', withoutTests: 'missing' };
  const saw = { phase: 'retained', updatedAt: '2026-12-27T02:00:00Z', copyRevision: 'f'.repeat(64) };
  const review = async (over, name) => {
    rows = [row({ inspectBeforeAction: true, ...over })];
    contents = (body) => json({ ...body, ...inspected });
    await show();
    fireEvent.click(screen.getByRole('button', { name }));
    return screen.findByRole('dialog');
  };
  const press = async (dialog, name) => {
    const yes = within(dialog).getByRole('button', { name });
    await waitFor(() => expect(yes.disabled).toBe(false));
    fireEvent.click(yes);
    fireEvent.click(yes);
  };

  it('shows both sides and sends what was inspected, once for a double press', async () => {
    answers.integrate = () => { rows = [merged()]; return json({ ok: true, work: merged() }); };
    const dialog = await review({}, 'Review merge of SHOP-1');
    await waitFor(() => expect(dialog.textContent).toContain('src/other.js'));
    expect(dialog.textContent).toContain('ddddddd');
    expect(dialog.textContent).toContain('src/new.js');
    expect(posts).toEqual([]);
    await press(dialog, 'Merge reviewed copy');
    await waitFor(() => expect(screen.getByTestId('build-folders-said').textContent).toContain('SHOP-1 is merged into main'));
    expect(posts.map(({ body }) => body)).toEqual([{ expected: { ...saw, destination: 'ddddddd444' } }]);
  });

  it('a cancelled merge review sends nothing', async () => {
    const dialog = await review({}, 'Review merge of SHOP-1');
    fireEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(posts).toEqual([]);
  });

  it('testing again approves nothing, also when an approval is possible', async () => {
    answers.integrate = () => json({ error: 'Install the runner.' }, 409);
    const dialog = await review({ hold: held }, 'Review merge of SHOP-1');
    await waitFor(() => expect(dialog.textContent).toContain('Nothing is approved without them.'));
    await press(dialog, 'Merge reviewed copy');
    expect((await within(dialog).findByRole('alert')).textContent).toBe('Install the runner.');
    expect(posts.map(({ body }) => body)).toEqual([{ expected: { ...saw, destination: 'ddddddd444' } }]);
  });

  it('an approval without tests names the version in the review and sends it', async () => {
    answers.integrate = () => json({ ok: true, work: merged() });
    const dialog = await review({ hold: held }, 'Review merge without tests SHOP-1');
    await waitFor(() => expect(dialog.textContent).toContain('Approval applies to eeeeeee555, without tests.'));
    await press(dialog, 'Approve eeeeeee and merge without tests');
    await waitFor(() => expect(posts.map(({ body }) => body)).toEqual([{ approve: 'eeeeeee555', expected: { ...saw, destination: 'ddddddd444' } }]));
  });

  it('a plain approval has one button, and its review says which version', async () => {
    const dialog = await review({ hold: { ...held, withoutTests: null } }, 'Review merge SHOP-1');
    expect(screen.queryByRole('button', { name: 'Review merge of SHOP-1' })).toBeNull();
    await waitFor(() => expect(dialog.textContent).toContain('Approval applies to eeeeeee555.'));
    expect(within(dialog).getByRole('button', { name: 'Approve eeeeeee and merge' })).toBeTruthy();
  });

  it('the wait for a test slot can be ended in the review that covers the row', async () => {
    let finish;
    answers.integrate = () => new Promise((resolve) => { finish = () => resolve(json({ error: 'You stopped the wait.' }, 409)); });
    answers['stop-waiting'] = () => { finish(); return json({ ok: true }); };
    const dialog = await review({}, 'Review merge of SHOP-1');
    await press(dialog, 'Merge reviewed copy');
    const waitingSince = new Date().toISOString();
    rows = [row({ inspectBeforeAction: true, phase: 'checking', live: true, testSlot: { waitingSince, stop: true } })];
    await act(() => refreshBuildWork());
    expect(dialog.textContent).toContain('Waits for a test slot');
    fireEvent.click(within(dialog).getByRole('button', { name: 'Stop waiting' }));
    await waitFor(() => expect(dialog.textContent).toContain('You stopped the wait.'));
    expect(posts.at(-1).body.waitingSince).toBe(waitingSince);
  });

  it('a browser that is not paired gets the way to pair it in the review', async () => {
    answers.integrate = () => json({ error: 'no' }, 401);
    const dialog = await review({}, 'Review merge of SHOP-1');
    await press(dialog, 'Merge reviewed copy');
    expect((await within(dialog).findByRole('link', { name: 'Pair this browser' })).getAttribute('href')).toBeTruthy();
  });

  it('a destination that cannot be read blocks the merge', async () => {
    inspected.destination = null;
    const dialog = await review({}, 'Review merge of SHOP-1');
    expect((await within(dialog).findByRole('alert')).textContent).toContain('Check out the destination branch');
    expect(within(dialog).getByRole('button', { name: 'Merge reviewed copy' }).disabled).toBe(true);
  });

  it('a discard sends the inspected copy, and a missing folder is discarded only as missing', async () => {
    answers.discard = () => json({ error: 'Changed.' }, 409);
    await press(await review({}, 'Discard the build of SHOP-1'), 'Discard the work');
    await waitFor(() => expect(posts).toHaveLength(1));
    cleanup();
    await press(await review({ folder: false }, 'Discard the build of SHOP-1'), 'Discard the work');
    await waitFor(() => expect(posts).toHaveLength(2));
    expect(posts.map(({ body }) => body)).toEqual([saw, { ...saw, copyRevision: 'absent' }].map((expected) => ({ confirm: 'w1', expected })));
  });
});
