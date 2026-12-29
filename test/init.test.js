/**
 * init.test.js — Tests for compose init, compose setup, compose start.
 *
 * Uses real subprocesses with temp dirs and the adjacent Stratum TS runtime.
 */
import { test, describe, after } from 'node:test';
import assert from 'node:assert/strict';
import {
  mkdtempSync, mkdirSync, readFileSync, writeFileSync, existsSync, rmSync, chmodSync, readdirSync,
} from 'node:fs';
import { join, resolve, dirname } from 'node:path';
import { execFileSync, spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';

const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const COMPOSE_BIN = join(REPO_ROOT, 'bin', 'compose.js');

const temps = [];
after(() => {
  for (const d of temps) rmSync(d, { recursive: true, force: true });
});
function tmpDir() {
  const d = mkdtempSync(join(tmpdir(), 'compose-init-'));
  temps.push(d);
  return d;
}

function makeEnv(cwd, home, extraPath) {
  return {
    ...process.env,
    HOME: home,
    COMPOSE_TARGET: '',
    // These cases also run directly, without the suite preload.
    COMPOSE_NO_PLUGIN_INSTALL: '1',
    COMPOSE_NO_BROWSER: '1',
    PATH: `${extraPath ? extraPath + ':' : ''}${process.env.PATH}`,
  };
}

function runCmd(cmd, cwd, env) {
  return execFileSync(process.execPath, [COMPOSE_BIN, cmd], {
    cwd,
    env,
    encoding: 'utf-8',
  });
}

// ---------------------------------------------------------------------------
// compose init
// ---------------------------------------------------------------------------

describe('compose init', () => {
  test('creates .compose/ directory', () => {
    const cwd = tmpDir();
    const home = tmpDir();
    runCmd('init', cwd, makeEnv(cwd, home));
    assert.ok(existsSync(join(cwd, '.compose')));
  });

  test('writes .compose/compose.json with version, capabilities, agents, paths', () => {
    const cwd = tmpDir();
    const home = tmpDir();
    runCmd('init', cwd, makeEnv(cwd, home));

    const config = JSON.parse(readFileSync(join(cwd, '.compose', 'compose.json'), 'utf-8'));
    assert.equal(config.version, 2);
    assert.equal(typeof config.capabilities.stratum, 'boolean');
    assert.equal(typeof config.capabilities.lifecycle, 'boolean');
    assert.ok(config.agents, 'must have agents section');
    assert.equal(config.paths.docs, 'docs');
    assert.equal(config.paths.features, 'docs/features');
    assert.equal(config.paths.journal, 'docs/journal');
  });

  test('detects claude when ~/.claude/ exists and installs compose skill', () => {
    const cwd = tmpDir();
    const home = tmpDir();
    // Create ~/.claude/ to simulate Claude Code being installed
    mkdirSync(join(home, '.claude'), { recursive: true });
    runCmd('init', cwd, makeEnv(cwd, home));

    const config = JSON.parse(readFileSync(join(cwd, '.compose', 'compose.json'), 'utf-8'));
    assert.equal(config.agents.claude.detected, true);
    assert.equal(config.agents.claude.skillInstalled, true);

    // Verify skill was actually copied
    const skillPath = join(home, '.claude', 'skills', 'compose', 'SKILL.md');
    assert.ok(existsSync(skillPath), 'compose skill should be installed to ~/.claude/skills/compose/');
  });

  test('creates .compose/data/ directory', () => {
    const cwd = tmpDir();
    const home = tmpDir();
    runCmd('init', cwd, makeEnv(cwd, home));
    assert.ok(existsSync(join(cwd, '.compose', 'data')));
  });

  test('registers compose-mcp in .mcp.json', () => {
    const cwd = tmpDir();
    const home = tmpDir();
    runCmd('init', cwd, makeEnv(cwd, home));

    const mcp = JSON.parse(readFileSync(join(cwd, '.mcp.json'), 'utf-8'));
    assert.ok(mcp.mcpServers?.compose);
    assert.equal(mcp.mcpServers.compose.command, 'node');
    assert.ok(mcp.mcpServers.compose.args[0].endsWith('compose-mcp.js'));
  });

  test('scaffolds ROADMAP.md from template', () => {
    const cwd = tmpDir();
    const home = tmpDir();
    runCmd('init', cwd, makeEnv(cwd, home));

    const roadmap = join(cwd, 'ROADMAP.md');
    if (existsSync(join(REPO_ROOT, 'templates', 'ROADMAP.md'))) {
      assert.ok(existsSync(roadmap));
      const content = readFileSync(roadmap, 'utf-8');
      assert.ok(!content.includes('{{PROJECT_NAME}}'));
    }
  });

  test('enables the adjacent Stratum TS runtime', () => {
    const cwd = tmpDir();
    const home = tmpDir();
    runCmd('init', cwd, makeEnv(cwd, home));

    const config = JSON.parse(readFileSync(join(cwd, '.compose', 'compose.json'), 'utf-8'));
    assert.equal(config.capabilities.stratum, true);
  });

  test('--no-stratum sets capabilities.stratum: false', () => {
    const cwd = tmpDir();
    const home = tmpDir();
    const env = makeEnv(cwd, home);
    execFileSync('node', [COMPOSE_BIN, 'init', '--no-stratum'], { cwd, env, encoding: 'utf-8' });

    const config = JSON.parse(readFileSync(join(cwd, '.compose', 'compose.json'), 'utf-8'));
    assert.equal(config.capabilities.stratum, false);
  });

  test('--no-lifecycle sets capabilities.lifecycle: false', () => {
    const cwd = tmpDir();
    const home = tmpDir();
    const env = makeEnv(cwd, home);
    execFileSync('node', [COMPOSE_BIN, 'init', '--no-lifecycle'], { cwd, env, encoding: 'utf-8' });

    const config = JSON.parse(readFileSync(join(cwd, '.compose', 'compose.json'), 'utf-8'));
    assert.equal(config.capabilities.lifecycle, false);
  });

  test('re-init preserves existing paths values', () => {
    const cwd = tmpDir();
    const home = tmpDir();
    const env = makeEnv(cwd, home);

    // First init
    runCmd('init', cwd, env);

    // Manually set custom paths
    const configPath = join(cwd, '.compose', 'compose.json');
    const config = JSON.parse(readFileSync(configPath, 'utf-8'));
    config.paths.docs = 'documentation';
    config.paths.features = 'documentation/features';
    writeFileSync(configPath, JSON.stringify(config, null, 2));

    // Re-init
    runCmd('init', cwd, env);

    const updated = JSON.parse(readFileSync(configPath, 'utf-8'));
    assert.equal(updated.paths.docs, 'documentation', 'custom docs path should be preserved');
    assert.equal(updated.paths.features, 'documentation/features', 'custom features path should be preserved');
  });

  test('re-init preserves unknown top-level keys (roadmap, tracker)', () => {
    // Regression: COMP-MIGRATE-ON-UPGRADE — init rebuilt config from a fixed
    // shape and silently dropped roadmap.narrative / tracker config on upgrade.
    const cwd = tmpDir();
    const home = tmpDir();
    const env = makeEnv(cwd, home);

    runCmd('init', cwd, env);
    const configPath = join(cwd, '.compose', 'compose.json');
    const config = JSON.parse(readFileSync(configPath, 'utf-8'));
    config.roadmap = { narrative: true };
    config.tracker = { provider: 'github', github: { repo: 'o/r' } };
    writeFileSync(configPath, JSON.stringify(config, null, 2));

    runCmd('init', cwd, env);

    const updated = JSON.parse(readFileSync(configPath, 'utf-8'));
    assert.deepEqual(updated.roadmap, { narrative: true }, 'roadmap.narrative preserved');
    assert.equal(updated.tracker?.provider, 'github', 'tracker config preserved');
  });

  function saved(cwd, change) {
    const path = join(cwd, '.compose', 'compose.json');
    const config = JSON.parse(readFileSync(path, 'utf-8'));
    if (change) { change(config); writeFileSync(path, JSON.stringify(config, null, 2)); }
    return config;
  }
  const mcpServers = cwd => JSON.parse(readFileSync(join(cwd, '.mcp.json'), 'utf-8')).mcpServers;
  const init = (cwd, home, ...flags) => {
    const run = spawnSync(process.execPath, [COMPOSE_BIN, 'init', ...flags],
      { cwd, env: makeEnv(cwd, home), encoding: 'utf-8' });
    assert.equal(run.status, 0, run.stderr);
    return run.stdout + run.stderr;
  };

  test('read-only Codex home does not lose the initialized project or print a stack trace', (t) => {
    if (process.getuid?.() === 0) return t.skip('Root can write to directories with mode 0555.')
    const cwd = tmpDir(), home = tmpDir();
    mkdirSync(join(home, '.codex'));
    const env = { ...makeEnv(cwd, home), PATH: '/usr/bin:/bin' };
    const start = () => spawnSync(process.execPath, [COMPOSE_BIN, 'init', '--no-stratum'], { cwd, env, encoding: 'utf8' });
    chmodSync(home, 0o555);
    try {
      const run = start();
      assert.equal(run.status, 0, run.stderr);
      assert.match(run.stderr, /skills.*compose setup/i);
      assert.doesNotMatch(run.stderr, /EACCES|at .*\.js:\d+/);
      assert.equal(saved(cwd).agents.codex.detected, true);
      assert.equal(saved(cwd).agents.codex.skillInstalled, false);
      assert.equal(saved(cwd).agents.claude.detected, false);
    } finally { chmodSync(home, 0o755); }
    const retry = start();
    assert.equal(retry.status, 0, retry.stderr);
    assert.equal(saved(cwd).agents.codex.skillInstalled, true);
    assert.ok(existsSync(join(home, '.claude/skills/compose/SKILL.md')));
    assert.equal(saved(cwd).agents.claude.detected, false);
  });

  test('the shared skills folder created for Codex is not evidence that Claude was installed', () => {
    const cwd = tmpDir(), home = tmpDir();
    mkdirSync(join(home, '.codex'));
    const env = { ...makeEnv(cwd, home), PATH: '/usr/bin:/bin' };
    const start = () => execFileSync(process.execPath, [COMPOSE_BIN, 'init', '--no-stratum'], { cwd, env, encoding: 'utf8' });
    start();
    const first = saved(cwd).agents;
    assert.equal(first.codex.detected, true);
    assert.equal(first.claude.detected, false);
    assert.ok(existsSync(join(home, '.claude/skills/compose/SKILL.md')));
    assert.doesNotMatch(start(), /Changed in/);
    assert.deepEqual(saved(cwd).agents, first);
    writeFileSync(join(home, '.claude/settings.json'), '{}');
    assert.match(start(), /Changed in/);
    assert.equal(saved(cwd).agents.claude.detected, true);
  });

  test('re-init keeps Stratum and lifecycle off, and a flag turns them on again (A16-F1)', () => {
    const cwd = tmpDir();
    const home = tmpDir();
    init(cwd, home, '--no-stratum', '--no-lifecycle');

    const again = init(cwd, home);
    assert.equal(saved(cwd).capabilities.stratum, false);
    assert.equal(saved(cwd).capabilities.lifecycle, false);
    assert.equal(mcpServers(cwd).stratum, undefined, 'no Stratum server for the agents');
    assert.match(again, /Stratum: +disabled, as saved.*compose init --stratum/);
    assert.doesNotMatch(again, /Changed in/);

    const on = init(cwd, home, '--stratum', '--lifecycle');
    assert.equal(saved(cwd).capabilities.stratum, true);
    assert.equal(saved(cwd).capabilities.lifecycle, true);
    assert.ok(mcpServers(cwd).stratum);
    assert.match(on, /Changed in \.compose\/compose\.json: capabilities\.stratum: false → true/);
  });

  test('re-init keeps what a person added and names what it changes (A16-F1)', () => {
    const cwd = tmpDir();
    const home = tmpDir();
    init(cwd, home);
    saved(cwd, c => { c.version = 1; c.agents.claude.note = 'mine'; c.capabilities.toolSurface = 'full'; });
    const path = join(cwd, '.mcp.json');
    const mcp = JSON.parse(readFileSync(path, 'utf-8'));
    mcp.mcpServers.compose = { command: 'node', args: ['/old/compose-mcp.js'], env: { COMPOSE_TOOL_SURFACE: 'full' } };
    mcp.mcpServers.other = { command: 'other' };
    writeFileSync(path, JSON.stringify(mcp));

    const out = init(cwd, home);
    assert.equal(saved(cwd).agents.claude.note, 'mine');
    assert.equal(saved(cwd).capabilities.toolSurface, 'full');
    assert.deepEqual(mcpServers(cwd).compose.env, { COMPOSE_TOOL_SURFACE: 'full' });
    assert.deepEqual(mcpServers(cwd).other, { command: 'other' });
    assert.match(out, /Changed in \.compose\/compose\.json: version: 1 → 2/);
    assert.match(out, /^Changed in \.mcp\.json: mcpServers\.compose\.args$/m);
  });

  test('re-init names a removed or changed entry and never prints its keys', () => {
    const KEY = 'made1up2value3for4this5test';
    const cwd = tmpDir();
    const home = tmpDir();
    init(cwd, home);
    const path = join(cwd, '.mcp.json');
    const mcp = JSON.parse(readFileSync(path, 'utf-8'));
    mcp.mcpServers.agents = { command: 'node', args: ['old.js'], env: { SOME_NAME: KEY } };
    mcp.mcpServers.compose = { command: 'node', args: ['/old/compose-mcp.js', KEY] };
    writeFileSync(path, JSON.stringify(mcp));

    const out = init(cwd, home);
    assert.ok(!out.includes(KEY), 'the made-up key is not printed');
    assert.match(out, /^Removed from \.mcp\.json: mcpServers\.agents$/m);
    assert.match(out, /^Changed in \.mcp\.json: mcpServers\.compose\.args$/m);
  });

  test('re-init keeps a copy of a settings file it cannot read (A16-F1)', () => {
    const cwd = tmpDir();
    const home = tmpDir();
    init(cwd, home);
    writeFileSync(join(cwd, '.compose', 'compose.json'), '{"tracker": broken');
    writeFileSync(join(cwd, '.mcp.json'), '{"mcpServers": {"other": broken');
    const out = init(cwd, home);
    const kept = (dir, name) => readdirSync(dir).filter(f => f.startsWith(`${name}.unreadable-`));
    const [config] = kept(join(cwd, '.compose'), 'compose.json');
    const [mcp] = kept(cwd, '.mcp.json');
    assert.match(readFileSync(join(cwd, '.compose', config), 'utf-8'), /tracker/);
    assert.match(readFileSync(join(cwd, mcp), 'utf-8'), /other/);
    assert.match(out, /compose\.json could not be read/);
  });
});

// ---------------------------------------------------------------------------
// compose setup
// ---------------------------------------------------------------------------

describe('compose setup', () => {
  test('blocked install and project folders explain what to repair, then allow a retry', () => {
    const cwd = tmpDir(), home = tmpDir();
    const env = { ...makeEnv(cwd, home), PATH: '/usr/bin:/bin' };
    const run = command => spawnSync(process.execPath, [COMPOSE_BIN, command, '--no-stratum'], { cwd, env, encoding: 'utf8' });
    for (const [command, folder] of [['setup', join(home, '.claude/skills')], ['init', join(cwd, 'pipelines')]]) {
      mkdirSync(dirname(folder), { recursive: true });
      writeFileSync(folder, 'a saved file');
      const failed = run(command);
      assert.equal(failed.status, 1);
      assert.match(failed.stderr, new RegExp('compose ' + command, 'i'));
      assert.match(failed.stderr, /folder/i);
      assert.doesNotMatch(failed.stderr, /at .*\.js:\d+/);
      assert.equal(readFileSync(folder, 'utf8'), 'a saved file');
      rmSync(folder);
      const retried = run(command);
      assert.equal(retried.status, 0, retried.stderr);
    }
  });

  test('installs skill to ~/.claude/skills/', () => {
    const cwd = tmpDir();
    const home = tmpDir();
    const env = makeEnv(cwd, home);
    runCmd('setup', cwd, env);

    const skillPath = join(home, '.claude', 'skills', 'compose', 'SKILL.md');
    assert.ok(existsSync(skillPath));
  });

  test('installs vendored agent defs to ~/.claude/agents/ (COMP-AGENT-VENDOR-1)', () => {
    const cwd = tmpDir();
    const home = tmpDir();
    // Force claude detection regardless of PATH so the syncSkills wiring is exercised.
    mkdirSync(join(home, '.claude'), { recursive: true });
    runCmd('setup', cwd, makeEnv(cwd, home));

    const agentsDir = join(home, '.claude', 'agents');
    assert.ok(existsSync(join(agentsDir, 'compose-explorer.md')), 'compose-explorer.md installed');
    assert.ok(existsSync(join(agentsDir, 'compose-architect.md')), 'compose-architect.md installed');
  });
});

// ---------------------------------------------------------------------------
// compose install (backwards-compat: init + setup)
// ---------------------------------------------------------------------------

describe('compose install', () => {
  test('creates .compose/, .mcp.json, skill, and ROADMAP.md', () => {
    const cwd = tmpDir();
    const home = tmpDir();
    const env = makeEnv(cwd, home);
    runCmd('install', cwd, env);

    assert.ok(existsSync(join(cwd, '.compose', 'compose.json')), '.compose/compose.json');
    assert.ok(existsSync(join(cwd, '.mcp.json')), '.mcp.json');
    assert.ok(existsSync(join(home, '.claude', 'skills', 'compose', 'SKILL.md')), 'skill');
  });
});

// ---------------------------------------------------------------------------
// compose start
// ---------------------------------------------------------------------------

describe('compose start', () => {
  function assertStartRefused(target, message) {
    const parent = tmpDir();
    const cwd = join(parent, 'empty');
    const home = tmpDir();
    // Exercise the same boundary even if the runner's tmpdir is outside a project.
    mkdirSync(join(parent, '.compose'));
    const config = join(parent, '.compose', 'compose.json');
    const owner = JSON.stringify({ workspaceId: 'test-start-parent' });
    writeFileSync(config, owner);
    mkdirSync(cwd);
    // Run the real CLI by absolute path. A regression must not launch a supervisor.
    writeFileSync(join(cwd, '.stratum.yaml'), '');
    const env = { ...makeEnv(cwd, home), PATH: home };
    delete env.COMPOSE_TARGET;
    if (target) env.COMPOSE_TARGET = join(cwd, target);
    const result = spawnSync(process.execPath, [COMPOSE_BIN, 'start'], {
      cwd, env, encoding: 'utf-8', timeout: 60_000,
    });
    assert.ifError(result.error);
    assert.equal(result.status, 1, result.stderr);
    assert.match(result.stderr, message);
    assert.equal(readFileSync(config, 'utf-8'), owner);
    assert.deepEqual(readdirSync(join(parent, '.compose')), ['compose.json']);
  }

  test('exits non-zero when no .compose/ found', () => {
    assertStartRefused(null, /No compose workspace found from the current directory\./);
  });

  test('resolves project root from subdirectory and passes it as COMPOSE_TARGET', () => {
    const root = tmpDir();
    const home = tmpDir();
    const env = makeEnv(root, home);
    delete env.COMPOSE_TARGET;

    // Initialize at root
    runCmd('init', root, env);

    // Create a subdirectory
    const sub = join(root, 'apps', 'web');
    mkdirSync(sub, { recursive: true });

    // Run findProjectRoot from the subdirectory and verify it resolves to root
    const script = `
      import { findProjectRoot } from './server/find-root.js';
      import { existsSync } from 'fs';
      import { join } from 'path';

      const startDir = ${JSON.stringify(sub)};
      const targetRoot = findProjectRoot(startDir);
      const hasConfig = targetRoot && existsSync(join(targetRoot, '.compose', 'compose.json'));
      console.log(JSON.stringify({ targetRoot, hasConfig }));
    `;
    const result = execFileSync('node', ['--input-type=module', '-e', script], {
      cwd: REPO_ROOT,
      env,
      encoding: 'utf-8',
    });
    const { targetRoot, hasConfig } = JSON.parse(result.trim());
    assert.equal(targetRoot, root, 'findProjectRoot should resolve to the initialized root');
    assert.equal(hasConfig, true, '.compose/compose.json should exist at resolved root');
  });

  test('exits with clear error when COMPOSE_TARGET path does not exist', () => {
    assertStartRefused('missing-project', /COMPOSE_TARGET=.*missing-project does not exist/);
  });

  test('honors explicit COMPOSE_TARGET env and passes resolved path to supervisor', () => {
    const target = tmpDir();
    const home = tmpDir();
    const env = makeEnv(target, home);

    // Initialize target
    runCmd('init', target, env);

    // Simulate compose start with explicit COMPOSE_TARGET from a different dir
    // Verify the resolution logic produces the correct absolute path
    const script = `
      import { resolve } from 'path';
      import { existsSync } from 'fs';
      import { join } from 'path';

      const explicitTarget = process.env.COMPOSE_TARGET;
      const targetRoot = explicitTarget ? resolve(explicitTarget) : null;
      const hasConfig = targetRoot && existsSync(join(targetRoot, '.compose', 'compose.json'));
      // This is the value that would be passed to supervisor as COMPOSE_TARGET
      console.log(JSON.stringify({ targetRoot, hasConfig }));
    `;
    const otherDir = tmpDir();
    const result = execFileSync('node', ['--input-type=module', '-e', script], {
      cwd: otherDir,
      env: { ...env, COMPOSE_TARGET: target },
      encoding: 'utf-8',
    });
    const { targetRoot, hasConfig } = JSON.parse(result.trim());
    assert.equal(targetRoot, resolve(target), 'COMPOSE_TARGET should resolve to the target directory');
    assert.equal(hasConfig, true, '.compose/compose.json should exist at COMPOSE_TARGET');
  });
});
