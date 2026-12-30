// tree-wide: copies test/fixtures/efforts
/**
 * effort-summaries.test.js — COMP-EFFORT-SUMMARIES-1: the citation checker, the digest cache, the daily cap, the
 * model-off fallback and the no-real-spawn guard, on the efforts fixtures copied from real files (test/fixtures/efforts/).
 * Every test works in an mkdtemp copy; the model is always an injected function; nothing spawns `claude`.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import Ajv2020 from 'ajv/dist/2020.js';
import { buildEfforts } from '../lib/efforts.js';
import { readEffortsSources } from '../lib/efforts-sources.js';
import { buildPrompt, checkEffort, modelPieces, createEffortSummarizer, effortInputs, inputDigest, sentenceProblem, CACHE_FILE } from '../lib/effort-summaries.js';
import { defaultSummaryRunner } from '../server/efforts-routes.js';

const HERE = dirname(fileURLToPath(import.meta.url));
const FIX = join(HERE, 'fixtures', 'efforts');
const NOW = Date.parse('2026-12-14T02:00:00Z');
const schema = JSON.parse(readFileSync(join(HERE, '..', 'contracts', 'efforts.schema.json'), 'utf8'));
const validate = new Ajv2020({ allErrors: true, strict: false }).compile(schema);

function sandbox(t) {
  const root = mkdtempSync(join(tmpdir(), 'effort-summaries-'));
  cpSync(FIX, root, { recursive: true });
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const paths = { opsRoot: join(root, 'ops'), targetRoot: join(root, 'target'), stratumRoot: join(root, 'flows'), claimsDir: join(root, 'claims'), ownerQueueFile: join(root, 'ops', 'coordination', 'owner-queue.jsonl') };
  return { root, paths, dataDir: join(root, 'target', '.compose', 'data') };
}
async function model(paths) {
  const src = await readEffortsSources({ ...paths, now: NOW, warn: () => {} });
  return { src, doc: buildEfforts(src) };
}
const fresh = async (paths) => model(paths); // a new document, as a later poll builds it

/** A model that answers every effort with one true sentence per field, citing its first line. */
function honestModel(calls) {
  return async (prompt) => {
    calls.push(prompt);
    const efforts = [];
    for (const block of prompt.split(/\n(?=E\d+: )/).slice(1)) {
      const key = block.match(/^(E\d+):/)[1];
      const first = Number(block.match(/\[(\d+)\]/)?.[1]);
      const pieces = [...block.matchAll(/piece (P\d+):/g)].map((m) => ({ key: m[1], line: [{ text: 'This piece is named in its source.', src: [first] }],
        story: { for: [{ text: 'It is part of this effort.', src: [first] }], happened: [], blocks: [], who: [] } }));
      efforts.push({ key, line: [{ text: 'This effort is moving, as its source says.', src: [first] }], pieces });
    }
    return { ok: true, data: { efforts }, usage: { input_tokens: 100, output_tokens: 20 }, durationMs: 5, costUsd: 0 };
  };
}
function summarizer(dataDir, { run, settings = {}, warnings = [], now = () => NOW } = {}) {
  return createEffortSummarizer({ dataDir, settings: () => settings, run, warn: (w) => warnings.push(w), now });
}

// ---- checker --------------------------------------------------------------------------------------------------------
test('checker: a sentence citing a line not in its own input is dropped; the source title shows', async (t) => {
  const { src, doc } = await model(sandbox(t).paths);
  const [a, b] = doc.efforts.filter((e) => e.pieces.length).slice(0, 2);
  const { batch } = buildPrompt([a, b].map((effort) => ({ effort, lines: effortInputs(effort, { ledger: src.ledger }) })));
  const otherN = [...batch[1].numbers.keys()][0];
  assert.match(sentenceProblem({ text: 'Moving along.', src: [otherN] }, batch[0].numbers), /not in its input/);
  assert.match(sentenceProblem({ text: 'Moving along.', src: [] }, batch[0].numbers), /no source cited/);
  assert.match(sentenceProblem({ text: 'Moving along.', src: [99999] }, batch[0].numbers), /not in its input/);
  const r = checkEffort(batch[0], { line: [{ text: 'Moving along.', src: [otherN] }] });
  assert.equal(r.line, null);
  assert.equal(r.dropped.length, 1);
});

test('checker: a number, time, number word, unit id or path that no cited line holds is dropped', async (t) => {
  const numbers = new Map([[1, { cite: 'ledger:2026-12-13:a', text: 'Release 2.0.28 shipped core at 14:05; 3 repos left' }], [2, { cite: 'wave:W#s', text: 'build step: in build' }]]);
  assert.equal(sentenceProblem({ text: 'Release 2.0.28 shipped core at 14:05.', src: [1] }, numbers), null);
  assert.equal(sentenceProblem({ text: 'Three repos are left for the release.', src: [1] }, numbers), null);
  assert.match(sentenceProblem({ text: 'Release 2.0.29 shipped core.', src: [1] }, numbers), /number "2.0.29"/);
  assert.match(sentenceProblem({ text: 'The build started at 14:05.', src: [2] }, numbers), /number "14:05"/);
  assert.match(sentenceProblem({ text: 'Five repos are left.', src: [1] }, numbers), /number "Five"/);
  const ids = new Map([[1, { cite: 'wave:W#a', text: 'DEMO-3 done at a3f9c1d; step 3b waits' }]]);
  assert.match(sentenceProblem({ text: 'Three pieces are done.', src: [1] }, ids), /number "Three"/, 'a 3 inside an id or sha is no source for "three"');
  assert.match(sentenceProblem({ text: 'It took 3 tries.', src: [1] }, ids), /number "3"/);
  assert.equal(sentenceProblem({ text: 'It is done at a3f9c1d.', src: [1] }, ids), null);
  assert.equal(checkEffort({ numbers, pieceKeys: new Map() }, { line: [{ text: '', src: [] }] }).dropped.length, 0, 'an empty sentence is not written, not dropped');
  assert.match(sentenceProblem({ text: 'COMP-EFFORT-SUMMARIES-1 is in build.', src: [2] }, numbers), /unit id/);
  assert.match(sentenceProblem({ text: 'It changed lib/efforts.js today.', src: [2] }, numbers), /file path/);
  const kept = checkEffort({ numbers, pieceKeys: new Map() }, { line: [{ text: 'Release 2.0.28 shipped core.', src: [1] }, { text: 'It took 9 hours.', src: [1] }] });
  assert.deepEqual(kept.line, { text: 'Release 2.0.28 shipped core.', cites: ['ledger:2026-12-13:a'] });
  assert.equal(kept.dropped.length, 1);
});

// ---- runner ---------------------------------------------------------------------------------------------------------
test('runner: one batched pass, merged on the next poll with cites from the input; schema holds', async (t) => {
  const s = sandbox(t);
  const calls = []; const warnings = [];
  const summ = summarizer(s.dataDir, { run: honestModel(calls), warnings });
  const first = summ.merge((await fresh(s.paths)).doc, (await fresh(s.paths)).src);
  assert.ok(first.doc.efforts.filter((e) => e.pieces.length).every((e) => e.summary === 'titles'), 'nothing cached yet: titles');
  await summ.schedule(first.plan);
  assert.equal(calls.length, 1, 'every changed effort in ONE model call');
  assert.doesNotMatch(calls[0], /story/, 'COMP-OVERVIEW-1: the prompt asks for the effort and piece lines only');
  assert.match(calls[0], /"line":\[/);
  const { src, doc } = await fresh(s.paths);
  const { doc: merged } = summ.merge(doc, src);
  assert.ok(validate(merged), JSON.stringify(validate.errors));
  const summed = merged.efforts.filter((e) => e.summary === 'model');
  assert.ok(summed.length >= 1);
  for (const e of summed) {
    assert.equal(e.line.text, 'This effort is moving, as its source says.');
    assert.ok(e.line.cites.length && e.line.cites.every((c) => /^(ledger|verdict|wave|ask):/.test(c)));
    const sent = new Set(modelPieces(e).map((p) => p.id));
    const titles = new Map((await fresh(s.paths)).doc.efforts.find((x) => x.id === e.id).pieces.map((p) => [p.id, p.line]));
    for (const p of e.pieces) {
      if (!sent.has(p.id)) { assert.equal(p.summary, 'titles'); assert.equal(p.story, null); assert.deepEqual(p.line, titles.get(p.id)); continue; }
      assert.equal(p.summary, 'model');
      assert.equal(p.line.text, 'This piece is named in its source.');
      assert.equal(p.story, null, 'COMP-OVERVIEW-1: a story the model sends anyway is not kept');
    }
  }
  assert.deepEqual(warnings, []);
});

test('runner: a story already in the cache still merges and holds the schema (cached work stays valid)', async (t) => {
  const s = sandbox(t);
  const summ = summarizer(s.dataDir, { run: honestModel([]) });
  await summ.schedule(summ.merge((await fresh(s.paths)).doc, (await fresh(s.paths)).src).plan);
  const file = join(s.dataDir, CACHE_FILE);
  const cache = JSON.parse(readFileSync(file, 'utf8'));
  const [id, entry] = Object.entries(cache.entries).find(([, v]) => Object.keys(v.pieces ?? {}).length);
  const pid = Object.keys(entry.pieces)[0];
  assert.equal(entry.pieces[pid].story, null, 'a fresh pass stores no story');
  entry.pieces[pid].story = { for: { text: 'It is part of this effort.', cites: ['ledger:2026-12-13:r1'] }, happened: null, blocks: null, who: null };
  writeFileSync(file, JSON.stringify(cache));
  const { src, doc } = await fresh(s.paths);
  const { doc: merged } = summ.merge(doc, src);
  assert.ok(validate(merged), JSON.stringify(validate.errors));
  const p = merged.efforts.find((e) => e.id === id).pieces.find((x) => x.id === pid);
  assert.equal(p.story.for.text, 'It is part of this effort.');
  assert.ok(p.story.happened, 'an empty cached part keeps the source title');
});

test('runner: an unchanged digest means no second pass; a changed input means one', async (t) => {
  const s = sandbox(t);
  const calls = [];
  let t0 = NOW;
  const summ = summarizer(s.dataDir, { run: honestModel(calls), now: () => t0 });
  await summ.schedule(summ.merge((await fresh(s.paths)).doc, (await fresh(s.paths)).src).plan);
  t0 += 60 * 60_000;
  assert.equal(summ.schedule(summ.merge((await fresh(s.paths)).doc, (await fresh(s.paths)).src).plan), null);
  assert.equal(calls.length, 1);
  const { src, doc } = await fresh(s.paths);
  const e = doc.efforts.find((x) => x.pieces.length);
  const lines = effortInputs(e, { ledger: src.ledger });
  modelPieces(e)[0].line.text += ' (changed)';
  assert.notEqual(inputDigest(e, effortInputs(e, { ledger: src.ledger })), inputDigest(e, lines));
  await summ.schedule(summ.merge(doc, src).plan);
  assert.equal(calls.length, 2);
  assert.ok(!calls[1].includes('\nE2: '), 'only the changed effort goes into the second pass');
});

test('runner: the daily cap stops passes with one WARNING per effort; titles show', async (t) => {
  const s = sandbox(t);
  const calls = []; const warnings = [];
  const summ = summarizer(s.dataDir, { run: honestModel(calls), warnings, settings: { max_passes_per_day: 0 } });
  const { src, doc } = await fresh(s.paths);
  const { plan, doc: merged } = summ.merge(doc, src);
  assert.equal(summ.schedule(plan), null);
  assert.equal(summ.schedule(summ.merge((await fresh(s.paths)).doc, src).plan), null);
  assert.equal(calls.length, 0);
  assert.equal(warnings.length, plan.items.length, 'one WARNING per effort per day, not per poll');
  assert.ok(warnings.every((w) => /WARNING summaries for .+ daily cap of 0 passes/.test(w)));
  assert.ok(merged.efforts.filter((e) => e.pieces.length).every((e) => e.summary === 'titles' && e.line.text.startsWith(e.name)));
  assert.equal(summ.status().cap, 0);
});

test('runner: model off or the CLI missing falls back to titles with one WARNING each', async (t) => {
  const s = sandbox(t);
  const warnings = []; const calls = [];
  const off = summarizer(s.dataDir, { run: honestModel(calls), warnings, settings: { enabled: false } });
  const { src, doc } = await fresh(s.paths);
  const { plan } = off.merge(doc, src);
  off.schedule(plan); off.schedule(plan);
  assert.equal(calls.length, 0);
  assert.equal(warnings.length, plan.items.length);
  assert.ok(warnings.every((w) => /the model is off/.test(w)));
  const w2 = [];
  const missing = summarizer(s.dataDir + '-2', { run: async () => ({ ok: false, why: 'missing' }), warnings: w2 });
  await missing.schedule(missing.merge((await fresh(s.paths)).doc, src).plan);
  assert.ok(w2.length >= 1 && w2.every((w) => /the claude CLI is missing/.test(w)));
});

test('runner: the cache survives a restart, and a dropped sentence makes the effort say titles', async (t) => {
  const s = sandbox(t);
  const warnings = [];
  const liar = async (prompt) => {
    const first = Number(prompt.match(/\[(\d+)\]/)[1]);
    return { ok: true, data: { efforts: [{ key: 'E1', line: [{ text: 'It moved 42 times overnight.', src: [first] }], pieces: [] }] } };
  };
  const a = summarizer(s.dataDir, { run: liar, warnings });
  await a.schedule(a.merge((await fresh(s.paths)).doc, (await fresh(s.paths)).src).plan);
  assert.equal(warnings.length, 1);
  assert.match(warnings[0], /dropped, the source title shows instead: line: number "42"/);
  const b = summarizer(s.dataDir, { run: async () => assert.fail('no pass after a restart: the digests match') });
  const { src, doc } = await fresh(s.paths);
  const { doc: merged, plan } = b.merge(doc, src);
  assert.equal(b.schedule(plan), null);
  const first = merged.efforts.find((e) => e.id === plan.items[0].effort.id);
  assert.equal(first.summary, 'titles');
  assert.ok(!first.line.text.includes('42'));
  assert.equal(JSON.parse(readFileSync(join(s.dataDir, CACHE_FILE), 'utf8')).passesToday, 1);
});

test('no real spawn under test: the default runner refuses under NODE_ENV=test', async () => {
  const run = defaultSummaryRunner({ NODE_ENV: 'test' }, () => tmpdir());
  await assert.rejects(run('prompt'), /refusing to spawn claude under NODE_ENV=test/);
});

test('inputs: at most max_pieces_per_effort pieces go to the model, not-done first; the rest keep titles', async (t) => {
  const { src, doc } = await model(sandbox(t).paths);
  const big = { ...doc.efforts.find((e) => e.pieces.length), pieces: Array.from({ length: 12 }, (_, i) => ({ id: 'p' + i, name: 'piece ' + i, state: i < 8 ? 'done' : 'moving', line: { text: 'piece ' + i + ': x', cites: ['wave:W#s' + i] }, story: null, today: { unit: null } })) };
  const sent = modelPieces(big, 6);
  assert.equal(sent.length, 6);
  assert.deepEqual(sent.slice(0, 4).map((p) => p.id), ['p8', 'p9', 'p10', 'p11']);
  const { prompt } = buildPrompt([{ effort: big, pieces: sent, lines: effortInputs(big, { ledger: src.ledger, maxPieces: 6 }) }]);
  assert.equal((prompt.match(/ piece P\d+:/g) ?? []).length, 6);
});
