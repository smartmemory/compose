import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { makeRecordSandbox, requireSandboxPaths } from './helpers/record-sandbox.js';

test('test record paths must remain inside the fixture even below a linked directory', t => {
  const box = makeRecordSandbox('test_record_paths_');
  t.after(box.remove);
  const root = join(box.root, 'inside');
  const sibling = join(box.root, 'sibling');
  mkdirSync(root);
  mkdirSync(sibling);
  writeFileSync(join(sibling, 'old.json'), '{}');
  const check = path => requireSandboxPaths({ RECORD: path }, root, ['RECORD']);
  symlinkSync(sibling, join(root, 'other'), 'dir');
  symlinkSync(join(sibling, 'absent'), join(root, 'dangling'));
  symlinkSync(join(sibling, 'old.json'), join(root, 'linked.json'));
  for (const path of ['other/old.json', 'other/missing/deeper.json', 'linked.json', 'dangling']) {
    assert.throws(() => check(join(root, path)), /RECORD is not inside/, path);
  }
  const missing = join(root, 'not-created', 'absent.json');
  assert.equal(check(missing).RECORD, missing);
  assert.equal(check(root).RECORD, root);
});
