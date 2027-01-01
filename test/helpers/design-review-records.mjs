// A design review opened before its feature has a tracker item, then the items filed afterwards. The gate comes from the real
// server writer, a decision goes through the real store, and both are read back through the real items projection.
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import express from 'express';
import { VisionStore } from '../../server/vision-store.js';
import { attachVisionRoutes } from '../../server/vision-routes.js';
import { withProjectContext } from '../../server/project-root.js';
import { deriveId } from '../../lib/discover-workspaces.js';

const artifact = 'docs/features/AX-1/design.md';

/** `items` are filed after the review, `{title, featureCode}` each. With `outcome` the review is decided before reading. */
async function write(items, { outcome, early = [], before = [], rounds = [] } = {}) {
  const root = mkdtempSync(join(tmpdir(), 'test_design_views_'));
  const dir = join(root, '.compose/data');
  mkdirSync(dir, { recursive: true });
  mkdirSync(join(root, 'docs/features/AX-1'), { recursive: true });
  writeFileSync(join(root, artifact), 'Design');
  const workspaceId = deriveId({ root }).id;
  const app = express();
  app.use((req, res, next) => withProjectContext({ targetRoot: root, dataDir: dir, workspaceId }, next));
  const store = new VisionStore(dir);
  const { requestDesignReview } = attachVisionRoutes(app, {
    store, projectRoot: root, scheduleBroadcast() {}, broadcastMessage() {},
  });
  // `before`: items that are already on the tracker when the review is requested.
  for (const { lifecycle, ...item } of before) {
    const { id } = store.createItem({ type: 'feature', status: 'planned', ...item });
    if (lifecycle) store.updateLifecycle(id, lifecycle); // where the writer records a feature's code
  }
  // `early`: further features whose review is also opened before they are filed.
  for (const code of early) {
    const file = `docs/features/${code}/design.md`;
    mkdirSync(join(root, 'docs/features', code), { recursive: true });
    writeFileSync(join(root, file), 'Design');
    requestDesignReview({ id: 'design-' + code, featureCode: code, documentFile: file, document: 'Design' });
  }
  // `rounds`: reviews requested one after another, {code, id} each; with `comment` that review is sent back for revision.
  for (const { code, id, comment } of rounds) {
    const file = `docs/features/${code}/design.md`;
    mkdirSync(join(root, 'docs/features', code), { recursive: true });
    writeFileSync(join(root, file), 'Design');
    const round = requestDesignReview({ id, featureCode: code, documentFile: file, document: 'Design' });
    if (comment) store.resolveGate(round.id, { outcome: 'revise', comment, root });
    await new Promise((resolve) => setTimeout(resolve, 5)); // so that no two answers carry one time
  }
  const gate = requestDesignReview({ id: 'design-one', featureCode: 'AX-1', documentFile: artifact, document: 'Design' });
  for (const item of items) store.createItem({ type: 'feature', status: 'planned', ...item });
  if (outcome) store.resolveGate(gate.id, { outcome, root });
  const server = await new Promise((resolve) => { const s = app.listen(0, '127.0.0.1', () => resolve(s)); });
  const url = 'http://127.0.0.1:' + server.address().port;
  try {
    const state = await (await fetch(url + '/api/vision/items')).json();
    // `pending`: the waiting approvals as the phone reads them.
    return { ...state, pending: (await (await fetch(url + '/api/vision/gates')).json()).gates };
  } finally {
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
    rmSync(root, { recursive: true, force: true });
  }
}

// Run as a program, so that a browser-like test environment never has to load the server.
const [items, options] = JSON.parse(process.argv[2]);
process.stdout.write(JSON.stringify(await write(items, options)), () => process.exit(0));
