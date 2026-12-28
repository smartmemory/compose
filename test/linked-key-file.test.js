/**
 * A document that is a link to a file that holds keys by its name: nothing of that file reaches a page.
 * All values here are made up.
 */
import { test, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { tmpdir } from 'node:os';
import { scanFeatures } from '../server/feature-scan.js';
import { readProjectDoc } from '../server/project-graph.js';
import { readProjects } from '../server/project-model.js';
import { attachJournalRoutes } from '../server/journal-routes.js';
import { makeWorld } from './helpers/project-world.js';
import express from 'express';

const MADE_UP = 'made-up-value-0002';
const made = [];
afterEach(() => made.splice(0).forEach((dir) => fs.rmSync(dir, { recursive: true, force: true })));
function project() {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(tmpdir(), 'linked-key-')));
  made.push(root);
  fs.mkdirSync(path.join(root, 'docs/features/RD-4'), { recursive: true });
  fs.mkdirSync(path.join(root, 'docs/journal'), { recursive: true });
  return root;
}
const put = (root, name, text) => fs.writeFileSync(path.join(root, name), text);
async function ask(root, url) {
  const app = express();
  attachJournalRoutes(app, { projectRoot: () => root, requireSensitiveToken: (_req, _res, next) => next() });
  const server = await new Promise((done) => { const s = app.listen(0, '127.0.0.1', () => done(s)); });
  try {
    const res = await fetch(`http://127.0.0.1:${server.address().port}${url}`, { headers: { connection: 'close' } });
    return { status: res.status, body: await res.json() };
  } finally { server.close(); }
}
const link = (root, to, name) => fs.symlinkSync(path.join(root, to), path.join(root, name));

for (const doc of ['design.md', 'spec.md', 'plan.md', 'report.md', 'prd.md']) test(`a ${doc} linked to a key file gives no description, status or date`, () => {
  const root = project();
  put(root, 'prod.env', `# Settings\n**Status:** ${MADE_UP}\nTOKEN=${MADE_UP}\n`);
  link(root, 'prod.env', `docs/features/RD-4/${doc}`);
  const [feature] = scanFeatures(path.join(root, 'docs/features'));
  assert.equal(feature.name ?? feature.featureCode ?? 'RD-4', 'RD-4');
  assert.ok(!JSON.stringify(feature).includes(MADE_UP));
});

test('neither the record, the links file nor the head of the design is read from a key file', () => {
  const root = project();
  put(root, 'a.env', JSON.stringify({ code: 'RD-4', group: MADE_UP, description: MADE_UP }));
  put(root, 'b.env', `depends_on: [${MADE_UP}]\n`);
  put(root, 'c.env', `---\ntrack: ${MADE_UP}\n---\n`);
  link(root, 'a.env', 'docs/features/RD-4/feature.json');
  link(root, 'b.env', 'docs/features/RD-4/deps.yaml');
  link(root, 'c.env', 'docs/features/RD-4/design.md');
  assert.ok(!JSON.stringify(scanFeatures(path.join(root, 'docs/features'))).includes(MADE_UP));
});

test('a design linked to an ordinary file is read as before', () => {
  const root = project();
  put(root, 'docs/shared.md', '# Four\nThe fourth one.\n');
  link(root, 'docs/shared.md', 'docs/features/RD-4/design.md');
  assert.match(JSON.stringify(scanFeatures(path.join(root, 'docs/features'))), /The fourth one/);
});

test('a journal note linked to a key file is listed with the reason and nothing else', async () => {
  const root = project();
  put(root, 'prod.env', `---\ndate: 2026-12-20\nsummary: ${MADE_UP}\n---\n## What happened\n${MADE_UP}\n`);
  link(root, 'prod.env', 'docs/journal/2026-12-20-session-1-x.md');
  const { entries } = (await ask(root, '/api/journal')).body;
  assert.equal(entries.length, 1);
  assert.ok(!JSON.stringify(entries).includes(MADE_UP));
  assert.match(entries[0].problems.join(' '), /may hold keys, so it is not shown/);
});

test('a changelog linked to a key file is refused with the reason', async () => {
  const root = project();
  put(root, 'prod.env', `# Changelog\n\n## 2026-12-20\n\n### RD-4 — ${MADE_UP}\n`);
  link(root, 'prod.env', 'CHANGELOG.md');
  const { status, body } = await ask(root, '/api/changelog');
  assert.equal(status, 403);
  assert.match(body.error, /may hold keys, so it is not shown/);
  assert.ok(!JSON.stringify(body).includes(MADE_UP));
});

test('the document of an item in the project graph is not read from a key file', () => {
  const w = makeWorld();
  made.push(w.base);
  const file = path.join(w.compose, 'docs/features/SHARED-1/design.md');
  fs.writeFileSync(path.join(w.compose, 'prod.env'), MADE_UP);
  fs.rmSync(file);
  fs.symlinkSync(path.join(w.compose, 'prod.env'), file);
  const forge = readProjects(w.host, []).projects.find((p) => p.name === 'forge');
  const answer = readProjectDoc(forge, 'compose:c1');
  assert.equal(answer.status, 404);
  assert.ok(!JSON.stringify(answer).includes(MADE_UP));
});
