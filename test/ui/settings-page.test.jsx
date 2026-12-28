/** The Settings page: a look is tried before it is used, a rule change can wait as a draft (COMP-ROOM-SETTINGS, rows 105, 106, B-ST2). */
import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import SettingsPanel from '../../src/components/vision/SettingsPanel.jsx';
import { DialogProvider } from '../../src/components/ui/DialogProvider.jsx';

const saved = (default_) => ({ origin: 'saved', default: default_ });
const base = {
  policies: { explore_design: null, prd: 'skip', architecture: 'skip', blueprint: 'gate', verification: 'gate', plan: 'gate', execute: 'flag', report: 'skip', docs: 'flag', ship: 'gate' },
  policySources: { plan: { inherited: true, defaultMode: 'gate', stepMode: 'gate' }, docs: { inherited: false, defaultMode: 'skip', stepMode: 'flag' } },
  iterations: { review: { maxIterations: 3 }, coverage: { maxIterations: 15 } },
  models: { interactive: 'model-a', agentRun: 'model-a', summarizer: 'model-b' },
  modelChoices: ['model-a', 'model-b'],
  ui: { theme: 'dark', density: 'comfortable', textSize: 13, contrast: 'standard', motion: 'system', defaultView: 'first' },
  capabilities: { enforcement: 'log' },
  revision: 'r1',
  fields: {
    'ui.theme': { scope: 'personal', ...saved('system') }, 'ui.textSize': { scope: 'personal', origin: 'default', default: 13 },
    'iterations.review.maxIterations': { scope: 'project', ...saved(10) }, 'models.agentRun': { scope: 'project', origin: 'environment' },
    'policies.plan': { scope: 'rule', origin: 'default', default: 'gate' },
  },
};
const items = [{ status: 'planned' }, { status: 'planned' }, { status: 'complete' }];
const calls = () => ({ onSettingsChange: vi.fn(async () => ({})), onSaveDraft: vi.fn(async () => ({})), onApplyDraft: vi.fn(async () => ({})), onDiscardDraft: vi.fn(async () => ({})), onReset: vi.fn(), onPairDevice: vi.fn() });
const page = (props) => <DialogProvider><SettingsPanel settings={base} items={items} {...props} /></DialogProvider>;
const row = (path) => screen.getByTestId(`setting-${path}`);
const press = (name) => act(async () => { fireEvent.click(screen.getByRole('button', { name })); });
const pick = (name, value) => fireEvent.change(screen.getByLabelText(name), { target: { value } });

beforeEach(() => {
  localStorage.clear();
  // The part about Devin asks the server by itself; what it does with the answer has its own tests below.
  vi.stubGlobal('fetch', vi.fn(async () => Response.json({ available: false, on: false, path: null, problem: null, warning: null, refusal: null, mayChange: false })));
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); document.documentElement.className = ''; });

describe('Devin in builds', () => {
  const WARNING = 'Devin can write everywhere (words of Stratum).';
  const off = { available: true, on: false, path: '/home/me/.stratum/config.toml', problem: null, warning: WARNING, refusal: 'Off.', mayChange: true };
  const server = (state, answer) => {
    const posts = [];
    vi.stubGlobal('fetch', vi.fn(async (url, options = {}) => {
      if (!String(url).includes('/api/settings/devin')) return new Response('{}', { status: 404 });
      if (options.method !== 'POST') return Response.json(state);
      posts.push(JSON.parse(options.body));
      return answer?.() ?? Response.json({ ...state, on: posts.at(-1).on, refusal: null });
    }));
    return posts;
  };
  const part = () => screen.findByTestId('devin-switch');
  const open = async (state, answer) => { const posts = server(state, answer); render(page(calls())); await screen.findByText(/^(Not allowed|Allowed on this computer)\.$/); return posts; };
  afterEach(() => vi.unstubAllGlobals());

  it('shows the warning of Stratum, asks once more with it, and only then turns it on', async () => {
    const posts = await open(off);
    expect((await part()).textContent).toContain(WARNING);
    await press('Allow Devin in builds');
    const dialog = await screen.findByRole('dialog');
    expect(dialog.textContent).toContain(WARNING);
    fireEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(posts).toEqual([]);
    await press('Allow Devin in builds');
    await press('Allow Devin');
    await screen.findByText('Allowed on this computer.');
    expect(posts).toEqual([{ on: true, warning: WARNING }]);
  });

  it('goes off without a question', async () => {
    const posts = await open({ ...off, on: true, refusal: null });
    await press('Stop allowing Devin');
    await screen.findByText('Not allowed.');
    expect(posts).toEqual([{ on: false }]);
  });

  it('a refusal is shown as it is and nothing looks allowed', async () => {
    await open(off, () => Response.json({ error: 'A build is running now (A-1).', state: off }, { status: 409 }));
    await press('Allow Devin in builds');
    await press('Allow Devin');
    expect((await screen.findByRole('alert')).textContent).toContain('A build is running now (A-1).');
    expect(screen.getByText('Not allowed.')).toBeTruthy();
  });

  it('a phone sees it and has no button, and a Stratum without the switch says so', async () => {
    await open({ ...off, mayChange: false });
    expect(screen.queryByRole('button', { name: 'Allow Devin in builds' })).toBeNull();
    cleanup();
    server({ ...off, available: false, warning: null });
    render(page(calls()));
    expect(await screen.findByText(/The installed Stratum has no switch for Devin/)).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Allow Devin in builds' })).toBeNull();
  });
});

describe('the look', () => {
  it('changes a chart and a document together, and nothing else, until it is used', async () => {
    const on = calls();
    render(page(on));
    const sample = screen.getByTestId('display-sample');
    expect(sample.querySelector('[data-visual="chart"]').textContent).toMatch(/planned2complete1/);
    expect(sample.querySelector('.canvas-markdown')).toBeTruthy();
    for (const [name, value] of [['Theme', 'light'], ['Density', 'compact'], ['Text size', '16'], ['Contrast', 'high'], ['Motion', 'reduced']]) pick(name, value);
    for (const name of ['theme-light', 'density-compact', 'contrast-high', 'motion-reduced']) expect(sample.classList.contains(name)).toBe(true);
    expect(sample.style.getPropertyValue('--text-scale')).toBe(String(16 / 13));
    expect(document.documentElement.className).toBe('');
    expect(on.onSettingsChange).not.toHaveBeenCalled();
    await press('Use this look');
    expect(on.onSettingsChange.mock.calls).toEqual([[{ ui: { theme: 'light', density: 'compact', textSize: 16, contrast: 'high', motion: 'reduced' } }]]);
    expect(on.onPairDevice).not.toHaveBeenCalled();
  });

  it('is the saved one again after Cancel', async () => {
    render(page(calls()));
    pick('Theme', 'light');
    await press('Cancel');
    expect(screen.getByLabelText('Theme').value).toBe('dark');
    expect(screen.getByTestId('display-sample').classList.contains('dark')).toBe(true);
  });

  it('keeps the choice when the save is refused, and says why', async () => {
    render(page({ ...calls(), onSettingsChange: async () => ({ error: 'The disk is full.' }) }));
    pick('Theme', 'light');
    await press('Use this look');
    expect(screen.getByRole('alert').textContent).toContain('The disk is full.');
    expect(screen.getByLabelText('Theme').value).toBe('light');
  });

  it('A11-Na: says that another window changed the same value while this one was being chosen, for the look and for a rule', async () => {
    const on = calls();
    const view = render(page(on));
    pick('Text size', '15');
    pick('Theme', 'light');
    pick('Plan policy', 'skip');
    expect(screen.queryByText(/Changed in another window/)).toBeNull();
    const other = { ...base, revision: 'r2', policies: { ...base.policies, plan: 'flag' }, ui: { ...base.ui, textSize: 14 },
      fields: { ...base.fields, 'ui.textSize': { scope: 'personal', ...saved(13) } } };
    view.rerender(page({ ...on, settings: other }));
    const words = screen.getAllByText(/Changed in another window/).map((el) => el.textContent);
    expect(words).toHaveLength(2);
    expect(words[0]).toContain('Text size is now 14. If you go on');
    expect(words[1]).toMatch(/Plan.* policy is now flag/);
    await press('Cancel');
    expect(screen.getAllByText(/Changed in another window/)).toHaveLength(1);
    expect(screen.getByLabelText('Text size').value).toBe('14');
  });

  it('says that a project without work has no bars', () => {
    render(page({ ...calls(), items: [] }));
    expect(screen.getByTestId('display-sample').textContent).toContain('no work items yet');
  });
});

describe('every value', () => {
  it('says for whom it is, where it comes from and what it affects', () => {
    render(page(calls()));
    expect(row('ui.theme').textContent).toMatch(/Personal display · Saved in this project/);
    expect(row('iterations.review.maxIterations').textContent).toMatch(/Project default · Saved in this project.*loop that starts from now on/);
    expect(row('models.agentRun').textContent).toMatch(/Set where Compose was started.*No part of Compose uses this value/);
    expect(row('policies.plan').textContent).toMatch(/Project rule · Default/);
    expect(row('policies.docs').textContent).toMatch(/Project override, default is skip/);
    expect(row('ui.density').textContent).toContain('Origin unknown');
  });

  it('has a name for every control', () => {
    render(page(calls()));
    for (const control of [...screen.getAllByRole('combobox'), ...screen.getAllByRole('spinbutton')]) {
      expect(control.labels.length + (control.getAttribute('aria-label') ? 1 : 0)).toBeGreaterThan(0);
    }
  });

  it('says when a model is not one Compose knows', () => {
    render(page(calls()));
    pick('Model for agent sessions', 'model-x');
    expect(row('models.interactive').textContent).toContain('Not in the list of models');
  });
});

describe('the rules', () => {
  it('are changed only when they are put into effect, after the page said what changes', async () => {
    const on = calls();
    render(page(on));
    pick('Plan policy', 'skip');
    pick('Review max iterations', '5');
    const box = screen.getByTestId('rules-changes');
    expect(box.textContent).toMatch(/Plan policy: gate → skip/);
    expect(box.textContent).toMatch(/Review max iterations: 3 → 5/);
    expect(box.textContent).toMatch(/A build that is running stops at its next step/);
    expect(on.onSettingsChange).not.toHaveBeenCalled();
    await press('Put into effect');
    expect(on.onSettingsChange.mock.calls).toEqual([[{ policies: { plan: 'skip' }, iterations: { review: { maxIterations: 5 } } }]]);
    expect(screen.queryByTestId('rules-changes')).toBeNull();
  });

  it('can be kept as a draft', async () => {
    const on = calls();
    render(page(on));
    pick('Plan policy', 'skip');
    await press('Keep as draft');
    expect(on.onSaveDraft.mock.calls).toEqual([[{ policies: { plan: 'skip' } }]]);
    expect(on.onSettingsChange).not.toHaveBeenCalled();
  });

  const draft = { changes: { iterations: { review: { maxIterations: 7 } } }, before: { 'iterations.review.maxIterations': 2 }, savedAt: '2026-12-24T14:00:00.000Z', revision: 'd1', moved: ['iterations.review.maxIterations'] };
  it('open the kept draft again, say it is not in effect and what moved since', async () => {
    const on = calls();
    render(page({ ...on, settings: { ...base, draft } }));
    const box = screen.getByTestId('rules-changes');
    expect(screen.getByLabelText('Review max iterations').value).toBe('7');
    expect(box.textContent).toMatch(/It is not in effect.*Changed since then: Review max iterations \(was 2\)/);
    expect(box.textContent).toMatch(/Review max iterations: 3 → 7/);
    await press('Put into effect');
    expect(on.onApplyDraft).toHaveBeenCalledTimes(1);
    expect(on.onSaveDraft).not.toHaveBeenCalled();
  });

  it.each([['', 'empty'], ['0', 'too low'], ['101', 'too high'], ['2.5', 'not whole']])('do not take the limit "%s" (%s), the draft stays', async (value) => {
    const on = calls();
    render(page({ ...on, settings: { ...base, draft } }));
    pick('Review max iterations', value);
    expect(row('iterations.review.maxIterations').textContent).toContain('Use a whole number from 1 to 100. In effect: 3.');
    expect(screen.getByRole('button', { name: 'Put into effect' }).disabled).toBe(true);
    expect(screen.getByRole('button', { name: 'Keep as draft' }).disabled).toBe(true);
    await press('Undo what is not saved');
    expect(screen.getByLabelText('Review max iterations').value).toBe('7');
    expect(on.onSaveDraft).not.toHaveBeenCalled();
  });

  it('keep the change on the page when somebody else was faster, over the newer value', async () => {
    let answer;
    const on = { ...calls(), onSettingsChange: () => new Promise((done) => { answer = done; }) };
    const view = render(page(on));
    pick('Plan policy', 'skip');
    await press('Put into effect');
    view.rerender(page({ ...on, settings: { ...base, policies: { ...base.policies, plan: 'flag' } } }));
    await act(async () => answer({ error: 'This was not saved: the settings changed.' }));
    const box = screen.getByTestId('rules-changes');
    expect(within(box).getByRole('alert').textContent).toContain('This was not saved');
    expect(box.textContent).toMatch(/Plan policy: flag → skip/);
  });
});

it('the reset question names the look too', async () => {
  render(page({ ...calls(), settings: { ...base, ui: { ...base.ui, density: 'compact', textSize: 16 } } }));
  fireEvent.click(screen.getByText('Reset to Defaults'));
  await waitFor(() => expect(screen.getByRole('dialog').textContent).toMatch(/density compact, text size 16/));
});

it('a change of a rule stays when the page is left, for its project only, until it is discarded', async () => {
  const { setWorkspaceId } = await import('../../src/lib/wsFetch.js');
  const reopen = (project) => { cleanup(); setWorkspaceId(project); render(page(calls())); };
  try {
    reopen('one');
    pick('Plan policy', 'skip');
    pick('Design policy', 'gate');
    pick('Design policy', 'null');
    reopen('one');
    expect(screen.getByLabelText('Plan policy').value).toBe('skip');
    expect(screen.getByLabelText('Design policy').value).toBe('null');
    expect(screen.getByRole('heading', { name: 'Changes that are not saved' })).toBeTruthy();
    reopen('two');
    expect(screen.getByLabelText('Plan policy').value).toBe('gate');
    reopen('one');
    await press('Discard changes');
    reopen('one');
    expect(screen.getByLabelText('Plan policy').value).toBe('gate');
  } finally { setWorkspaceId(null); sessionStorage.clear(); }
});
