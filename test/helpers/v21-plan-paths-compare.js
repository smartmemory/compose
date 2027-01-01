// The plan project with the tracker and the local session reader on, a plan committed before review, and an open review finding.
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { gitSync } from './git-sandbox.js';
import { preparePlanProject } from './v21-plan-paths-project.js';

const FEATURE = 'EXPORT-STORE-1';
export const SESSION = 'plan-paths-session';

/** A made-up token for this disposable server only: its lifecycle and approval routes refuse callers without one. */
export const TOKEN = 'plan-paths-local-token';

export function prepareCompareProject(root) {
  process.env.COMPOSE_API_TOKEN = TOKEN;
  preparePlanProject(root);
  const configFile = join(root, '.compose', 'compose.json');
  const config = JSON.parse(readFileSync(configFile, 'utf8'));
  Object.assign(config.capabilities, { lifecycle: true, cc_session_watcher: true });
  config.roadmap = { narrative: true };
  writeFileSync(configFile, JSON.stringify(config, null, 2) + '\n');
  const feature = join(root, 'docs', 'features', FEATURE);
  // The marker that ties the session record to this feature.
  mkdirSync(join(feature, 'sessions'), { recursive: true });
  writeFileSync(join(feature, 'sessions', SESSION + '.txt'), 'session of this feature\n');
  writeFileSync(join(feature, 'review.json'), JSON.stringify({ findings: [
    { id: 'R1', status: 'open' }, { id: 'R2', status: 'open' }, { id: 'R3', status: 'resolved' }] }, null, 2) + '\n');
  const git = (...args) => gitSync(root, ['-c', 'user.name=t', '-c', 'user.email=t@example.invalid', ...args]);
  git('add', '-A');
  git('commit', '-qm', 'tracker and session reader on, review findings');
}

/** A coding agent's session record in the disposable HOME: one request, then two different tries from the same point. */
export function writeForkedSession(root) {
  const plan = join(root, 'docs', 'features', FEATURE, 'plan.md');
  const records = [];
  let clock = Date.now() - 3_600_000;
  const add = (uuid, parentUuid, type, message, more = {}) =>
    records.push({ uuid, parentUuid, type, timestamp: new Date(clock += 60_000).toISOString(), message, ...more });
  const said = (text, usage) => ({ role: 'assistant', stop_reason: 'end_turn', content: [{ type: 'text', text }], usage });
  add('ask', null, 'user', { role: 'user', content: 'Read the plan.' });
  add('read', 'ask', 'assistant', said('Read.', { input_tokens: 100, output_tokens: 20 }));
  for (const [key, text, tests] of [['a', 'Store by account region.', '3 passed'], ['b', 'Store by request region.', '2 passed, 1 failed']]) {
    add(key + '-ask', 'read', 'user', { role: 'user', content: text });
    add(key + '-do', key + '-ask', 'assistant', { role: 'assistant', stop_reason: 'tool_use', usage: { input_tokens: 400, output_tokens: 90 },
      content: [{ type: 'tool_use', id: key + '-w', name: 'Write', input: { file_path: plan, content: '# plan\n' + text + '\n' } },
        { type: 'tool_use', id: key + '-t', name: 'Bash', input: { command: 'npm test' } }] }, { requestId: 'req-' + key });
    add(key + '-got', key + '-do', 'user', { role: 'user', content: [{ type: 'tool_result', tool_use_id: key + '-t', content: tests }] });
    add(key + '-end', key + '-got', 'assistant', said('Done.', { input_tokens: 200, output_tokens: 40 }));
  }
  const folder = join(dirname(root), 'home', '.claude', 'projects', 'sample');
  mkdirSync(folder, { recursive: true });
  writeFileSync(join(folder, SESSION + '.jsonl'), records.map((record) => JSON.stringify(record)).join('\n') + '\n');
}
