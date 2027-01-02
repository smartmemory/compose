// tree-wide: asks npm which files the compose-mcp package holds
import './helpers/git-env-scrub.js';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, statSync } from 'node:fs';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { dirname, resolve, join } from 'node:path';
import { mkdtempSync, mkdirSync, writeFileSync } from 'node:fs';
import { appendFileSync, chmodSync, cpSync, existsSync, rmSync, symlinkSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { tmpdir } from 'node:os';

const __dirname = dirname(fileURLToPath(import.meta.url));
const wrapperRoot = resolve(__dirname, '..', 'compose-mcp');
const composeRoot = resolve(__dirname, '..');

const wrapperPkg = JSON.parse(readFileSync(join(wrapperRoot, 'package.json'), 'utf8'));
const composePkg = JSON.parse(readFileSync(join(composeRoot, 'package.json'), 'utf8'));
const wrapperServer = JSON.parse(readFileSync(join(wrapperRoot, 'server.json'), 'utf8'));

test('compose-mcp package.json: identity, version, license', () => {
  assert.equal(wrapperPkg.name, '@smartmemory/compose-mcp');
  // Version RELATIONSHIPS are owned by test/version-sync.test.js. A literal here
  // just breaks on every bump — which is what it did at 0.4.0, and what the
  // '^0.1.5-beta' literal below it did silently for nine releases.
  assert.match(wrapperPkg.version, /^\d+\.\d+\.\d+/);
  assert.equal(wrapperPkg.license, 'BUSL-1.1');
  assert.equal(wrapperPkg.type, 'module');
  assert.equal(wrapperPkg.engines.node, '>=22.15.0');
  assert.equal(wrapperPkg.engines.node, composePkg.engines.node);
});

test('compose-mcp package.json: bin and dependency', () => {
  assert.equal(wrapperPkg.bin['compose-mcp'], './bin/compose-mcp.js');
  // Derived from the parent's real version, never a literal: the wrapper's whole
  // job is to resolve @smartmemory/compose/mcp, so a hardcoded range silently
  // rots every time compose is released. It sat at ^0.1.5-beta — nine minor
  // versions stale — until the 0.3.8 release caught it.
  assert.equal(
    wrapperPkg.dependencies['@smartmemory/compose'],
    `^${composePkg.version}`,
    'the wrapper must depend on the compose version it ships alongside',
  );
});

test('compose-mcp package.json: files allowlist', () => {
  assert.deepEqual(wrapperPkg.files, ['bin/**', 'README.md', 'LICENSE']);
  assert.equal(wrapperPkg.publishConfig.access, 'public');
});

test('compose-mcp server.json: registry identity and version match', () => {
  // DNS-authenticated namespace (TXT proof on smartmemory.ai), not io.github.* —
  // the org's directory presence must not depend on a GitHub identity.
  assert.equal(wrapperServer.name, 'ai.smartmemory/compose-mcp');
  assert.equal(wrapperServer.version, wrapperPkg.version);
  assert.equal(wrapperServer.packages[0].identifier, '@smartmemory/compose-mcp');
  assert.equal(wrapperServer.packages[0].registryType, 'npm');
  assert.equal(wrapperServer.packages[0].transport.type, 'stdio');
  assert.equal(wrapperServer.packages[0].version, wrapperPkg.version);
});

test('compose-mcp: the npm ownership marker matches the registry listing name', () => {
  // The MCP registry proves npm ownership by finding this exact value in the
  // PUBLISHED package.json. If it drifts from server.json's name, publishing is
  // refused — and the refusal only shows up at release time.
  assert.equal(wrapperPkg.mcpName, wrapperServer.name);
});

test('compose-mcp server.json: description fits the registry limit', () => {
  // The registry caps it at 100 chars and rejects at publish, not at validate-time
  // in the repo. Caught the hard way on the 0.4.1 release.
  assert.ok(
    wrapperServer.description.length <= 100,
    `description is ${wrapperServer.description.length} chars, registry allows 100`,
  );
});

test('compose-mcp LICENSE: present and carries the Business Source License 1.1 terms', () => {
  const license = readFileSync(join(wrapperRoot, 'LICENSE'), 'utf8');
  assert.match(license, /^Business Source License 1\.1$/m);
  // Byte-identical to root LICENSE
  const rootLicense = readFileSync(join(composeRoot, 'LICENSE'), 'utf8');
  assert.equal(license, rootLicense);
});

test('compose-mcp bin/compose-mcp.js: shebang and executable bit', () => {
  const binPath = join(wrapperRoot, 'bin', 'compose-mcp.js');
  const content = readFileSync(binPath, 'utf8');
  assert.equal(content.split('\n')[0], '#!/usr/bin/env node');
  const mode = statSync(binPath).mode;
  assert.ok(mode & 0o111, 'bin file must be executable');
});

test('compose-mcp launcher: resolution smoke (positive) — launches when parent is installed', { timeout: 75_000 }, async () => {
  // Simulate the published-install layout: a consumer dir with node_modules/@smartmemory/compose
  // symlinked to the compose repo, and the wrapper bin invoked from there.
  const tmp = mkdtempSync(join(tmpdir(), 'compose-mcp-pos-'));
  mkdirSync(join(tmp, 'node_modules', '@smartmemory'), { recursive: true });
  const { symlinkSync } = await import('node:fs');
  symlinkSync(composeRoot, join(tmp, 'node_modules', '@smartmemory', 'compose'), 'dir');

  const binPath = join(wrapperRoot, 'bin', 'compose-mcp.js');
  const tmpBin = join(tmp, 'compose-mcp.js');
  writeFileSync(tmpBin, readFileSync(binPath, 'utf8'));

  const child = spawn(process.execPath, [tmpBin], {
    stdio: ['pipe', 'pipe', 'pipe'],
    cwd: tmp,
  });
  let stderr = '';
  child.stderr.on('data', (d) => { stderr += d.toString(); });

  // Close stdin shortly to allow clean termination if SDK supports it.
  setTimeout(() => child.stdin.end(), 200);

  const result = await new Promise((res) => {
    const timer = setTimeout(() => {
      // Server still running after 2s — that's success: it didn't crash.
      child.kill('SIGTERM');
      res({ kind: 'still-running', stderr });
    }, 2000);
    child.on('exit', (code) => {
      clearTimeout(timer);
      res({ kind: 'exited', code, stderr });
    });
  });

  // The launcher should NOT print the "Could not locate" error from the compose repo.
  assert.ok(
    !result.stderr.includes('Could not locate @smartmemory/compose'),
    `launcher should resolve from compose repo; stderr=${result.stderr}`
  );
  // Exit code 127 = resolution failure; should NOT happen here.
  if (result.kind === 'exited') {
    assert.notEqual(result.code, 127, `launcher resolution failed: stderr=${result.stderr}`);
  }
});

test('compose-mcp launcher: resolution smoke (negative) — exit 127 when parent unresolvable', { timeout: 75_000 }, async () => {
  const tmp = mkdtempSync(join(tmpdir(), 'compose-mcp-neg-'));
  // Create empty node_modules to ensure require.resolve cannot find @smartmemory/compose
  mkdirSync(join(tmp, 'node_modules'));
  writeFileSync(join(tmp, 'package.json'), '{"name":"neg-test","version":"0.0.0"}');

  const binPath = join(wrapperRoot, 'bin', 'compose-mcp.js');
  // Copy the bin into the tmp dir so require.resolve walks up from there
  const tmpBin = join(tmp, 'compose-mcp.js');
  writeFileSync(tmpBin, readFileSync(binPath, 'utf8'));

  const child = spawn(process.execPath, [tmpBin], {
    stdio: ['pipe', 'pipe', 'pipe'],
    cwd: tmp,
    env: { ...process.env, NODE_PATH: '' },
  });
  let stderr = '';
  child.stderr.on('data', (d) => { stderr += d.toString(); });

  const result = await new Promise((res) => {
    const timer = setTimeout(() => {
      child.kill('SIGTERM');
      res({ code: null, stderr });
    }, 3000);
    child.on('exit', (code) => {
      clearTimeout(timer);
      res({ code, stderr });
    });
  });

  assert.equal(result.code, 127, `expected exit 127, got ${result.code}; stderr=${result.stderr}`);
  assert.match(result.stderr, /Could not locate @smartmemory\/compose/);
});

test('compose-mcp npm pack --dry-run: lists exactly 4 files', { timeout: 30000 }, async () => {
  const result = await new Promise((res) => {
    const child = spawn('npm', ['pack', '--dry-run', '--json'], { cwd: wrapperRoot });
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', (d) => { stdout += d.toString(); });
    child.stderr.on('data', (d) => { stderr += d.toString(); });
    child.on('exit', (code) => res({ code, stdout, stderr }));
  });

  assert.equal(result.code, 0, `npm pack failed: ${result.stderr}`);
  const data = JSON.parse(result.stdout);
  const fileNames = data[0].files.map((f) => f.path).sort();
  assert.deepEqual(
    fileNames,
    ['LICENSE', 'README.md', 'bin/compose-mcp.js', 'package.json'],
    `pack listed: ${fileNames.join(', ')}`
  );
});

// BUG-COMPOSE-MCP-STALE-AFTER-UPDATE-1: a server started on its own copy of Compose, which is then changed below it.
async function startOnCopy(t, { checkout = false } = {}) {
  const tmp = mkdtempSync(join(tmpdir(), 'compose-mcp-updated-'));
  const tree = join(tmp, 'compose');
  const project = join(tmp, 'project');
  // The parts of the package the server reads, with the contracts the package ships from docs/.
  const contracts = composePkg.files.filter((name) => name.startsWith('docs/'));
  for (const name of ['package.json', 'server', 'lib', 'contracts', ...contracts]) cpSync(join(composeRoot, name), join(tree, name), { recursive: true });
  symlinkSync(join(composeRoot, 'node_modules'), join(tree, 'node_modules'), 'dir');
  mkdirSync(join(project, '.compose'), { recursive: true });
  mkdirSync(join(project, 'docs', 'features'), { recursive: true });
  writeFileSync(join(project, '.compose', 'compose.json'), '{"version":2,"workspaceId":"updated-test","capabilities":{"stratum":false}}');
  // No background tidying: git would still be packing the objects while the cleanup removes them.
  const git = (...args) => execFileSync('git', ['-C', tree, '-c', 'user.name=t', '-c', 'user.email=t@example.invalid', '-c', 'maintenance.auto=false', '-c', 'gc.auto=0', ...args], { encoding: 'utf8' }).trim();
  if (checkout) {
    writeFileSync(join(tree, '.gitignore'), 'node_modules\n');
    git('init', '-q');
    git('add', '-A');
    git('commit', '-qm', 'start');
  }

  const child = spawn(process.execPath, [join(tree, 'server', 'compose-mcp.js')], {
    cwd: project, env: { ...process.env, COMPOSE_TARGET: project }, stdio: ['pipe', 'pipe', 'pipe'],
  });
  t.after(() => { child.kill(); rmSync(tmp, { recursive: true, force: true }); });
  let out = '';
  let stderr = '';
  let id = 0;
  const waiting = new Map();
  child.stderr.on('data', (d) => { stderr += d; });
  child.on('exit', (code) => { for (const done of waiting.values()) done({ isError: true, content: [{ type: 'text', text: `server exited ${code}: ${stderr}` }] }); });
  child.stdout.on('data', (d) => {
    out += d;
    for (let end = out.indexOf('\n'); end >= 0; end = out.indexOf('\n')) {
      const message = JSON.parse(out.slice(0, end));
      out = out.slice(end + 1);
      waiting.get(message.id)?.(message.result);
    }
  });
  const send = (method, params) => new Promise((done) => {
    waiting.set(++id, done);
    child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id, method, params })}\n`);
  });
  await send('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'test', version: '0' } });
  const call = (name, args = {}) => send('tools/call', { name, arguments: args });
  return { tree, project, git, call, stderr: () => stderr };
}

/** Commits the tree as it now is and gives the sentence for the move. */
function moveCheckout(tree, git) {
  const before = git('rev-parse', '--short=7', 'HEAD');
  git('commit', '-qam', 'update', '--allow-empty');
  const after = git('rev-parse', '--short=7', 'HEAD');
  const { version } = JSON.parse(readFileSync(join(tree, 'package.json'), 'utf8'));
  return { before, after, sentence: `Compose was updated from ${version} (${before}) to ${version} (${after}) while this connection was open. ` +
    'Reconnect the Compose MCP server (restart your agent session or reconnect the server) and call again.' };
}

test('compose-mcp: after the checkout moves to another commit of the same version, the tool runs and a note follows its answer', { timeout: 60_000 }, async (t) => {
  const { tree, project, git, call } = await startOnCopy(t, { checkout: true });
  assert.equal((await call('get_phase_summary')).content.length, 1, 'nothing moved, no note');
  const { before, after } = moveCheckout(tree, git);

  const answer = await call('scaffold_feature', { featureCode: 'FEAT-1' });
  assert.ok(!answer.isError);
  assert.equal(existsSync(join(project, 'docs', 'features', 'FEAT-1')), true, 'the tool ran');
  assert.equal(answer.content.length, 2);
  JSON.parse(answer.content[0].text);
  assert.equal(answer.content[1].text, `Note: the Compose code under this connection changed (commit ${before} to ${after}). ` +
    'Tools may misbehave. If they do, reconnect the Compose MCP server (restart your agent session or reconnect the server).');
});

test('compose-mcp: a moved checkout whose late import no longer fits answers the sentence, not the module error', { timeout: 60_000 }, async (t) => {
  const { tree, git, call } = await startOnCopy(t, { checkout: true });
  // The server holds compose-version.js in memory and loads roadmap-service.js only for this tool.
  appendFileSync(join(tree, 'lib', 'compose-version.js'), '\nexport const ADDED_LATER = 1;\n');
  appendFileSync(join(tree, 'lib', 'roadmap-service.js'), "\nimport { ADDED_LATER } from './compose-version.js';\n");
  const { sentence } = moveCheckout(tree, git);

  assert.deepEqual(await call('roadmap_preview'), { content: [{ type: 'text', text: sentence }], isError: true });
});

test('compose-mcp: after another version is on disk, a tool call says so and does not run', { timeout: 60_000 }, async (t) => {
  const { tree, project, call } = await startOnCopy(t);
  assert.ok(!(await call('get_phase_summary')).isError);
  const manifest = JSON.parse(readFileSync(join(tree, 'package.json'), 'utf8'));
  writeFileSync(join(tree, 'package.json'), JSON.stringify({ ...manifest, version: '999.0.0' }));

  const answer = await call('scaffold_feature', { featureCode: 'FEAT-1' });
  assert.equal(answer.isError, true);
  assert.equal(answer.content[0].text, `Compose was updated from ${manifest.version} to 999.0.0 while this connection was open. ` +
    'Reconnect the Compose MCP server (restart your agent session or reconnect the server) and call again.');
  assert.equal(existsSync(join(project, 'docs', 'features', 'FEAT-1')), false, 'the tool must not run');
});

test('compose-mcp: a version source that cannot be read is warned about and the call runs', { timeout: 60_000 }, async (t) => {
  const { tree, call, stderr } = await startOnCopy(t);
  assert.ok(!(await call('get_phase_summary')).isError);
  chmodSync(join(tree, 'package.json'), 0o000);
  t.after(() => { if (existsSync(join(tree, 'package.json'))) chmodSync(join(tree, 'package.json'), 0o644); });

  assert.ok(!(await call('get_phase_summary')).isError);
  assert.ok(!(await call('get_phase_summary')).isError);
  assert.equal(stderr().match(/WARNING: the check for an update could not read its source.*EACCES/g)?.length, 1, stderr());
});
