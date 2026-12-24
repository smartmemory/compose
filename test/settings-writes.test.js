/** Saves from one page go out one after the other, each on the version the page shows (A13-F5, row B-ST2). */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createSettingsWrites } from '../src/lib/settingsWrites.js';

/** A server with versions 1, 2, 3 and flat merge of `policies` and `ui`. */
function rig() {
  let settings = { revision: 'r1', policies: { plan: 'gate', prd: 'skip' }, ui: { theme: 'dark' } };
  const server = { settings, sent: [], n: 1 };
  const page = { settings, workspace: 'a', said: [] };
  const change = (patch) => {
    server.n += 1;
    server.settings = { ...server.settings, policies: { ...server.settings.policies, ...patch.policies }, ui: { ...server.settings.ui, ...patch.ui }, revision: `r${server.n}` };
    return server.settings;
  };
  const writes = createSettingsWrites({
    send: async (path, method, body) => {
      server.sent.push({ path, method, body });
      await new Promise((r) => setTimeout(r, 2));
      if (body.revision !== server.settings.revision) return { error: 'changed', code: 'SETTINGS_CHANGED', settings: server.settings };
      return change(body);
    },
    getSettings: () => page.settings, setSettings: (s) => { page.settings = s; },
    getWorkspace: () => page.workspace, notify: (m) => page.said.push(m),
  });
  return { server, page, writes, change };
}

test('three quick changes of one page all arrive, in order', async () => {
  const { server, page, writes } = rig();
  await Promise.all([writes.update({ policies: { plan: 'flag' } }), writes.update({ policies: { plan: 'skip' } }), writes.update({ ui: { theme: 'light' } })]);
  assert.equal(server.settings.policies.plan, 'skip');
  assert.equal(server.settings.ui.theme, 'light');
  assert.deepEqual(server.sent.map((s) => s.body.revision), ['r1', 'r2', 'r3']);
  assert.deepEqual(page.said, []);
  assert.equal(page.settings.revision, 'r4');
});

test('a value changed elsewhere is not overwritten: the page shows it and says that its own was not saved', async () => {
  const { server, page, writes, change } = rig();
  change({ policies: { plan: 'flag' } }); // another window, this page has not heard of it
  const res = await writes.update({ policies: { plan: 'skip' } });
  assert.equal(res.error, 'changed');
  assert.equal(server.settings.policies.plan, 'flag');
  assert.equal(page.settings.policies.plan, 'flag');
  assert.equal(page.said.length, 1);
});

test('another value changed elsewhere does not stand in the way', async () => {
  const { server, page, writes, change } = rig();
  change({ ui: { theme: 'light' } });
  const res = await writes.update({ policies: { plan: 'skip' } });
  assert.equal(res.error, undefined);
  assert.equal(server.settings.policies.plan, 'skip');
  assert.equal(server.settings.ui.theme, 'light');
  assert.deepEqual(page.said, []);
});

test('a reset is made on the version that was shown, never repeated on a newer one', async () => {
  const { server, page, writes, change } = rig();
  change({ ui: { theme: 'light' } });
  const res = await writes.reset();
  assert.equal(res.error, 'changed');
  assert.equal(server.sent.length, 1);
  assert.equal(page.said.length, 1);
});

test('a save still waiting when the project is switched does not reach the other project', async () => {
  const { server, page, writes } = rig();
  const first = writes.update({ policies: { plan: 'flag' } });
  const second = writes.update({ policies: { prd: 'gate' } });
  await new Promise((r) => setTimeout(r, 0));
  page.workspace = 'b'; page.settings = { revision: 'other', policies: {}, ui: {} };
  await first;
  assert.match((await second).error, /project/);
  assert.equal(server.sent.length, 1);
  assert.equal(page.settings.revision, 'other');
});

test('the draft goes out with the draft that was shown', async () => {
  const { server, page, writes } = rig();
  page.settings = { ...page.settings, draft: { revision: 'd1', changes: {} } };
  await writes.saveDraft({ policies: { plan: 'flag' } });
  await writes.saveDraft({ policies: { plan: 'flag' } });
  assert.deepEqual(server.sent[0], { path: '/api/settings/draft', method: 'PUT', body: { changes: { policies: { plan: 'flag' } }, revision: 'r1', draftRevision: 'd1' } });
  assert.equal(server.sent[1].body.draftRevision, null); // the rig's answer holds no draft
});

test('a reset asked for while an own save is on its way is not taken for a conflict', async () => {
  const { server, page, writes } = rig();
  await Promise.all([writes.update({ ui: { theme: 'light' } }), writes.reset()]);
  assert.deepEqual(server.sent.map((s) => s.body.revision), ['r1', 'r2']);
  assert.deepEqual(page.said, []);
});
