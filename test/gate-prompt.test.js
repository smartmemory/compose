/**
 * gate-prompt.test.js — Tests for the CLI gate prompt interface.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { PassThrough } from 'node:stream';
import { resolve, dirname } from 'node:path';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { fileURLToPath, pathToFileURL } from 'node:url';

const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const { promptGate } = await import(`${REPO_ROOT}/lib/gate-prompt.js`);

function createMockIO(inputs) {
  const input = new PassThrough();
  const output = new PassThrough();
  let delay = 10;
  for (const line of inputs) {
    setTimeout(() => input.write(line + '\n'), delay);
    delay += 10;
  }
  return { input, output };
}

const DISPATCH = {
  step_id: 'review-design',
  on_approve: 'implement',
  on_revise: 'redesign',
  on_kill: 'abort',
};

test('approve skips rationale prompt', async () => {
  const { input, output } = createMockIO(['a']);
  const result = await promptGate(DISPATCH, { input, output });
  assert.deepStrictEqual(result, { outcome: 'approve', rationale: 'approved' });
});

test('kill with rationale', async () => {
  const { input, output } = createMockIO(['k', 'wrong approach']);
  const result = await promptGate(DISPATCH, { input, output });
  assert.deepStrictEqual(result, { outcome: 'kill', rationale: 'wrong approach' });
});

test('full word works', async () => {
  const { input, output } = createMockIO(['revise', 'needs changes']);
  const result = await promptGate(DISPATCH, { input, output });
  assert.deepStrictEqual(result, { outcome: 'revise', rationale: 'needs changes' });
});

test('conversation then decision uses notes as rationale', async () => {
  // 'x' is treated as a note (conversation), then 'a' is the decision
  // Notes become the rationale; '' accepts notes as-is (no additional rationale)
  const { input, output } = createMockIO(['x', 'a', '']);
  const result = await promptGate(DISPATCH, { input, output });
  assert.deepStrictEqual(result, { outcome: 'approve', rationale: 'x' });
});

test('conversation with additional rationale', async () => {
  const { input, output } = createMockIO(['needs more tests', 'also fix linting', 'r', 'see notes']);
  const result = await promptGate(DISPATCH, { input, output });
  assert.strictEqual(result.outcome, 'revise');
  assert.ok(result.rationale.includes('needs more tests'));
  assert.ok(result.rationale.includes('also fix linting'));
  assert.ok(result.rationale.includes('see notes'));
});

test('revise with empty rationale then valid', async () => {
  const { input, output } = createMockIO(['r', '', 'actual rationale']);
  const result = await promptGate(DISPATCH, { input, output });
  assert.deepStrictEqual(result, { outcome: 'revise', rationale: 'actual rationale' });
});

test('A07-X16: the first Ctrl+C at the question ends every program of that terminal', async () => {
  // Two programs in a group of their own, as `compose start` and its server: the inner one asks, on a stand-in terminal.
  const asks = `
    import { PassThrough } from 'node:stream';
    const { promptGate } = await import(${JSON.stringify(pathToFileURL(`${REPO_ROOT}/lib/gate-prompt.js`).href)});
    const [input, output] = [new PassThrough(), new PassThrough()];
    Object.assign(output.resume(), { isTTY: true, columns: 80 });
    setTimeout(() => input.write('\\u0003'), 200);
    setInterval(() => {}, 1000);
    await promptGate(${JSON.stringify(DISPATCH)}, { input, output });`;
  const starts = `require('node:child_process').spawn(process.execPath, ['--input-type=module', '-e', ${JSON.stringify(asks)}], { stdio: 'inherit' }); setInterval(() => {}, 1000);`;
  const outer = spawn(process.execPath, ['-e', starts], { detached: true, stdio: 'ignore' });
  const late = setTimeout(() => process.kill(-outer.pid, 'SIGKILL'), 60_000);
  const [, signal] = await once(outer, 'exit');
  clearTimeout(late);
  assert.equal(signal, 'SIGINT');
});
