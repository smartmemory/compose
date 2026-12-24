/**
 * COMP-V2-ACCEPTANCE-FIXES-1 (N4, and N1 as the person sees it): a new design never deletes a completed one.
 */
import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve, dirname } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';

process.env.NODE_ENV = 'test'; // no model call

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const express = (await import('express')).default;
const { DesignSessionManager } = await import(`${ROOT}/server/design-session.js`);
const { attachDesignRoutes } = await import(`${ROOT}/server/design-routes.js`);

const dirs = [];
const freshDir = () => { const dir = mkdtempSync(join(tmpdir(), 'design-earlier-')); dirs.push(dir); return dir; };
after(() => { for (const dir of dirs) rmSync(dir, { recursive: true, force: true }); });

/** One completed design with a decision and its reason. */
function complete(mgr, scope, code, title) {
  mgr.startSession(scope, code);
  mgr.appendMessage(scope, code, { role: 'human', type: 'text', content: `about ${title}` });
  mgr.recordDecision(scope, code, 'Which store?', { id: 'A', title }, `because of ${title}`);
  mgr.completeSession(scope, code, `# ${title}`);
}

describe('a new design keeps the completed one', () => {
  test('product and feature designs, newest first, also after a restart', () => {
    const dir = freshDir();
    const mgr = new DesignSessionManager(dir);
    complete(mgr, 'product', null, 'Postgres');
    complete(mgr, 'product', null, 'SQLite');
    complete(mgr, 'feature', 'RD-4', 'Files');
    mgr.startSession('product');
    mgr.startSession('feature', 'RD-4');
    mgr.destroy();

    const again = new DesignSessionManager(dir);
    assert.equal(again.getSession('product').decisions.length, 0);
    const earlier = again.getEarlierDesigns();
    assert.deepEqual(earlier.map(d => d.decisions[0].selectedOption.title), ['Files', 'SQLite', 'Postgres']);
    assert.equal(earlier[2].decisions[0].comment, 'because of Postgres');
    assert.equal(earlier[2].messages[0].content, 'about Postgres');
    assert.equal(earlier[2].document, '# Postgres');
    again.appendMessage('product', null, { role: 'human', type: 'text', content: 'next' });
    assert.equal(new DesignSessionManager(dir).getEarlierDesigns().length, 3);
  });

  test('a file whose earlier designs are damaged is kept, not read as none', () => {
    const dir = freshDir();
    const text = '{"product": null, "features": {}, "earlier": {"a": 1}}';
    writeFileSync(join(dir, 'design-sessions.json'), text);
    const mgr = new DesignSessionManager(dir);
    assert.throws(() => mgr.startSession('product'), { code: 'DESIGNS_UNREADABLE' });
    assert.equal(readFileSync(join(dir, 'design-sessions.json'), 'utf-8'), text);
  });
});

describe('the design document', () => {
  test('an earlier text at the same place is copied beside it, the same text is not', async () => {
    const { writeDesignDoc } = await import(`${ROOT}/server/design-doc.js`);
    const file = join(freshDir(), 'docs', 'design.md');
    assert.equal(writeDesignDoc(file, 'one'), null);
    assert.equal(writeDesignDoc(file, 'one'), null);
    const kept = writeDesignDoc(file, 'two');
    const keptNext = writeDesignDoc(file, 'three');
    assert.equal(readFileSync(kept, 'utf-8'), 'one');
    assert.equal(readFileSync(keptNext, 'utf-8'), 'two');
    assert.equal(readFileSync(file, 'utf-8'), 'three');
  });
});

describe('over the service', () => {
  let server;
  let base;
  let dir;
  before(async () => {
    dir = freshDir();
    let mgr = new DesignSessionManager(dir);
    const app = express();
    app.use(express.json());
    attachDesignRoutes(app, { getSessionManager: () => mgr, getProjectRoot: () => dir });
    server = createServer(app);
    await new Promise(done => server.listen(0, '127.0.0.1', done));
    base = `http://127.0.0.1:${server.address().port}`;
    server.reload = () => { mgr = new DesignSessionManager(dir); };
  });
  after(() => new Promise(done => { server.closeAllConnections?.(); server.close(done); }));

  const post = async (path, body) => {
    const res = await fetch(base + path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    return { status: res.status, body: await res.json() };
  };
  const get = async (path) => { const res = await fetch(base + path); return { status: res.status, body: await res.json() }; };

  test('complete without a model, start a new one: the first is listed with its edited draft', async () => {
    await post('/api/design/start', { scope: 'product' });
    await post('/api/design/message', { scope: 'product', type: 'text', content: 'first' });
    await post('/api/design/complete', { scope: 'product', draftDoc: '# edited by hand' });
    assert.deepEqual((await get('/api/design/earlier')).body, { designs: [] });
    assert.equal((await post('/api/design/start', { scope: 'product' })).status, 200);
    const { status, body } = await get('/api/design/earlier');
    assert.equal(status, 200);
    assert.equal(body.designs[0].messages[0].content, 'first');
    assert.equal(body.designs[0].document, '# edited by hand');
  });

  test('a damaged file is said on every way in, and nothing is written', async () => {
    const file = join(dir, 'design-sessions.json');
    writeFileSync(file, '{"product":');
    server.reload();
    for (const answer of [await get('/api/design/session?scope=product'), await get('/api/design/earlier'),
      await post('/api/design/start', { scope: 'product' }), await post('/api/design/message', { scope: 'product', type: 'text', content: 'x' }),
      await post('/api/design/complete', { scope: 'product' })]) {
      assert.equal(answer.status, 503);
      assert.match(answer.body.error, /^The file with your saved designs cannot be read\./);
    }
    assert.equal(readFileSync(file, 'utf-8'), '{"product":');
    assert.ok(existsSync(file));
  });
});
