// COMP-ROOM-REVIEW B-RV: a throwaway project with its own Git, a remote whose main it lands on, and packages made by npm itself.
import { execFileSync } from 'node:child_process';
import { copyFileSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { recordEvidence } from '../../lib/evidence.js';
import { packageFileIdentity } from '../../lib/release-identity.js';
import { isolatedGitEnv, TEST_IDENTITY } from './git-sandbox.js';

const HERE = new URL('../..', import.meta.url).pathname;

export function releaseProject(t) {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'compose-release-'))), root = join(dir, 'app'), remote = join(dir, 'remote.git');
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const env = { ...isolatedGitEnv(), npm_config_cache: join(dir, 'cache'), npm_config_update_notifier: 'false' };
  const run = (cmd, args, cwd = root) => execFileSync(cmd, args, { cwd, env, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
  mkdirSync(join(root, '.compose', 'data'), { recursive: true });
  mkdirSync(join(root, 'scripts')); mkdirSync(join(root, 'lib'));
  copyFileSync(join(HERE, 'scripts/stamp-release.mjs'), join(root, 'scripts/stamp-release.mjs'));
  copyFileSync(join(HERE, 'lib/release-identity.js'), join(root, 'lib/release-identity.js'));
  writeFileSync(join(root, '.compose/compose.json'), '{"workspaceId":"release-test"}');
  writeFileSync(join(root, '.gitignore'), '.compose/\n.compose-release.json\n*.tgz\n');
  const p = { dir, root, env, run, store: join(dir, 'evidence.jsonl') };
  p.commit = (text, version = '1.0.0') => {
    writeFileSync(join(root, 'package.json'), JSON.stringify({ name: '@example/app', version, type: 'module', files: ['index.js', 'lib/', '.compose-release.json'],
      scripts: { prepack: 'node scripts/stamp-release.mjs', postpack: 'node scripts/stamp-release.mjs --remove' } }));
    writeFileSync(join(root, 'index.js'), text);
    run('git', ['add', '-A']); run('git', ['commit', '-q', '-m', text]);
    return run('git', ['rev-parse', 'HEAD']);
  };
  p.pack = (name = 'one') => {
    const to = join(dir, name); mkdirSync(to, { recursive: true });
    const [{ filename }] = JSON.parse(run('npm', ['pack', '--json', '--pack-destination', to]));
    return join(to, filename.replace('@', '').replace('/', '-'));
  };
  p.version = (text, number, name = text) => { const commit = p.commit(text, number), file = p.pack(name); return { commit, file, ...packageFileIdentity(file) }; };
  p.land = (sha) => run('git', ['push', '-q', 'origin', `${sha}:refs/heads/main`]);
  p.receipt = (sha, change = {}) => recordEvidence({ kind: 'command', command: 'curl https://app.example.test/version', output_line: `commit ${sha}`, log: join(dir, 'log'),
    at: '2026-12-24T10:00:00.000Z', by: 'deployer', sha, repo: root, ...change }, { store: p.store }).id;
  run('git', ['init', '-q', '-b', 'main']); run('git', ['init', '-q', '--bare', '-b', 'main', remote], dir);
  run('git', ['remote', 'add', 'origin', remote]);
  run('git', ['config', 'user.name', TEST_IDENTITY.name]); run('git', ['config', 'user.email', TEST_IDENTITY.email]);
  return p;
}

/** A Compose that answers /api/health with `answer()`. */
export async function answering(t, answer) {
  const server = createServer((_req, res) => { res.setHeader('content-type', 'application/json'); res.end(JSON.stringify(answer())); });
  server.listen(0, '127.0.0.1'); await once(server, 'listening');
  t.after(() => { server.closeAllConnections(); server.close(); });
  return `http://127.0.0.1:${server.address().port}`;
}
