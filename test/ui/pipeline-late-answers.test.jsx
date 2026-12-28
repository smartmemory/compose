/**
 * COMP-V2-ACCEPTANCE-FIXES-1 (the class of E1 and E2), flow editor: a save clears only what was sent, and a late answer to an
 * older question changes nothing. Real store, fetch stubbed.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

const text = (step) => `version: 1
contracts:
  Note: { text: string }
flows:
  entry: main
  main:
    input: {}
    output: { from: "\${${step}.output}", contract: Note }
    steps:
      - { id: ${step}, do: Work, agent: claude, out: Note }
  other:
    input: {}
    output: { from: "\${far.output}", contract: Note }
    steps:
      - { id: far, do: Work, agent: claude, out: Note }
`;
const A = 'first.stratum.yaml', B = 'second.stratum.yaml';
const FILES = { [A]: text('one'), [B]: text('two') };
let asked;
const reply = (body, status = 200) => ({ ok: status < 400, status, json: async () => body, clone() { return this; } });
globalThis.WebSocket = class { close() {} send() {} };
/** Every question waits until the test answers it. */
globalThis.fetch = vi.fn((url, opts = {}) => new Promise((resolve) => {
  asked.push({ url: String(url), body: opts.body && JSON.parse(opts.body), answer: (body, status) => resolve(reply(body, status)) });
}));
asked = [];
const { useVisionStore } = await import('../../src/components/vision/useVisionStore.js');
const { setWorkspaceId } = await import('../../src/lib/wsFetch.js');
const store = () => useVisionStore.getState();
const flow = (name = 'main') => store().editorModel.flows.find((f) => f.name === name);
const question = (part) => vi.waitFor(() => { const q = asked.findLast((a) => a.url.includes(part)); if (!q) throw new Error(`not asked: ${part}`); return q; });
/** The same question asked again, for the project the page went to (wsFetch asks a read of the project left there). */
const again = (part, older) => vi.waitFor(() => { const q = asked.findLast((a) => a.url.includes(part)); if (!q || q === older) throw new Error(`not asked again: ${part}`); return q; });
const onDisk = (file) => ({ file, text: FILES[file], hash: `hash-${file}` });
const open = async (file) => { const done = store().loadSpecForEdit(file); (await question(encodeURIComponent(file))).answer(onDisk(file)); await done; asked = []; };

beforeEach(async () => {
  asked = [];
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  setWorkspaceId('one');
  useVisionStore.setState({ editorAside: {}, editorSpecFile: null, editorModel: null, editorDirty: false, editorSpecs: [], chatByFile: {} });
  await open(A);
});
afterEach(() => vi.restoreAllMocks());

describe('an edit made while a save is on its way', () => {
  it('stays unsaved work, and the next save is made on the version just written', async () => {
    store().updateStep('one', { intent: 'sent' });
    const saving = store().saveSpec();
    const save = await question('/api/pipeline/save');
    store().updateStep('one', { intent: 'sent and more' });
    save.answer({ ok: true, hash: 'saved' });
    await saving;
    expect(flow().steps[0].intent).toBe('sent and more');
    expect(store().editorDirty).toBe(true);
    expect(store().editorSpecHash).toBe('saved');
  });
  it('is not replaced when it came from the text pane', async () => {
    store().updateStep('one', { intent: 'sent' });
    const saving = store().saveSpec();
    const save = await question('/api/pipeline/save');
    store().setYamlBuffer(FILES[A].replace('do: Work', 'do: From the pane'));
    store().flushYaml();
    save.answer({ ok: true, hash: 'saved' });
    await saving;
    expect(flow().steps[0].intent).toBe('From the pane');
    expect(store().editorDirty).toBe(true);
    expect(store().editorSaveScope).toBe('spec');
  });
  it('a second new name points at the name that was saved', async () => {
    store().renameStep('one', 'sent_name');
    const saving = store().saveSpec();
    const save = await question('/api/pipeline/save');
    store().renameStep('sent_name', 'newer_name');
    save.answer({ ok: true, hash: 'saved' });
    await saving;
    expect(flow().steps[0]).toMatchObject({ id: 'newer_name', _renamedFrom: 'sent_name' });
  });
  it('is kept when another workflow was opened before the answer', async () => {
    store().updateStep('one', { intent: 'sent' });
    const saving = store().saveSpec();
    const save = await question('/api/pipeline/save');
    store().updateStep('one', { intent: 'sent and more' });
    await open(B);
    const savedText = '# saved a\n' + FILES[A];
    save.answer({ ok: true, hash: 'saved', text: savedText });
    await saving;
    expect(store().editorSpecText).toBe(FILES[B]);
    expect(Object.values(store().editorAside).map((kept) => kept.editorSpecFile)).toEqual([A]);
    await store().openSpec(A);
    expect(store().editorSpecText).toBe(savedText);
    expect(flow().steps[0].intent).toBe('sent and more');
    expect(store().editorSpecHash).toBe('saved');
  });
  it('nothing typed meanwhile: all is saved', async () => {
    store().renameStep('one', 'sent_name');
    const saving = store().saveSpec();
    (await question('/api/pipeline/save')).answer({ ok: true, hash: 'saved' });
    await saving;
    expect(store().editorDirty).toBe(false);
    expect(flow().steps[0]._renamedFrom).toBeUndefined();
  });
});

it('edits in two flows of one workflow are both in the save', async () => {
  store().updateStep('one', { intent: 'first edit' });
  store().selectFlow('other');
  store().updateStep('far', { intent: 'second edit' });
  const saving = store().saveSpec();
  const save = await question('/api/pipeline/save');
  save.answer({ ok: true, hash: 'saved' });
  await saving;
  expect(save.body.flowName).toBeUndefined();
});

describe('a late answer', () => {
  it('to the workflow chosen before does not replace the one chosen last', async () => {
    const first = store().loadSpecForEdit(A);
    const older = await question(encodeURIComponent(A));
    await open(B);
    older.answer(onDisk(A));
    await first;
    expect(store().editorSpecFile).toBe(B);
  });
  it('does not replace a kept edit that was opened again', async () => {
    store().updateStep('one', { intent: 'mine' });
    await open(B);
    const reading = store().loadSpecForEdit(B);
    const older = await question(encodeURIComponent(B));
    await store().openSpec(A);
    older.answer(onDisk(B));
    await reading;
    expect(store().editorSpecFile).toBe(A);
  });
  it('to a reload does not drop what was typed since', async () => {
    const reading = store().handleSpecChanged({ currentHash: 'newer' });
    const read = await question(encodeURIComponent(A));
    store().updateStep('one', { intent: 'typed since' });
    read.answer({ ...onDisk(A), hash: 'newer' });
    await reading;
    expect(flow().steps[0].intent).toBe('typed since');
    expect(store().editorConflict).toEqual({ currentHash: 'newer' });
  });
  it('to a reload of a file that was emptied or damaged meanwhile keeps the workflow and asks (C9-G12-9)', async () => {
    for (const text of ['', 'version: 1\nflows:\n  main: { steps: [', 'version: 1\n']) {
      const reading = store().handleSpecChanged({ currentHash: 'damaged' });
      (await question(encodeURIComponent(A))).answer({ file: A, text, hash: 'damaged' });
      await reading;
      expect(flow().steps[0].id).toBe('one');
      expect(store().editorConflict).toEqual({ currentHash: 'damaged' });
      useVisionStore.setState({ editorConflict: null });
    }
  });
  it('from the project left shows nothing in the one that is open', async () => {
    const list = store().loadSpecList();
    const reading = store().loadSpecForEdit(B);
    const [specs, spec] = [await question('/api/pipeline/specs'), await question(encodeURIComponent(B))];
    setWorkspaceId('two');
    specs.answer({ specs: [{ file: 'of-one.stratum.yaml' }] });
    spec.answer(onDisk(B));
    (await again('/api/pipeline/specs', specs)).answer({ specs: [] });
    (await again(encodeURIComponent(B), spec)).answer({ error: 'no such workflow' }, 404);
    await Promise.all([list, reading]);
    expect(store().editorSpecs).toEqual([]);
    expect(store().editorSpecFile).toBe(A);
  });
  it('about a talk in another project is not shown for the same file name here', async () => {
    const reading = store().loadChat(A);
    const talk = await question('/api/pipeline/chat');
    setWorkspaceId('two');
    await open(A);
    talk.answer({ messages: [{ role: 'user', text: 'said in one' }] });
    (await again('/api/pipeline/chat', talk)).answer({ messages: [] });
    await reading;
    expect(store().chatByFile[A]?.messages ?? []).toEqual([]);
  });
  it('about the file this page just wrote is no change made by somebody else', async () => {
    store().updateStep('one', { intent: 'sent' });
    const saving = store().saveSpec();
    const save = await question('/api/pipeline/save');
    store().updateStep('one', { intent: 'sent and more' });
    save.answer({ ok: true, hash: 'saved' });
    await saving;
    store().handleSpecChanged({ currentHash: 'saved' });
    expect(store().editorConflict).toBeNull();
  });
});

it('after a project switch the workflow of the project left is not open any more, and its edit is kept', async () => {
  store().updateStep('one', { intent: 'mine' });
  setWorkspaceId('two');
  store().loadSpecList();
  expect(store().editorSpecFile).toBeNull();
  expect((await store().saveSpec()).error).toBeTruthy();
  setWorkspaceId('one');
  await store().openSpec(A);
  expect(flow().steps[0].intent).toBe('mine');
});
