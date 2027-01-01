#!/usr/bin/env node
/**
 * compose CLI
 *
 * compose init     — initialize Compose in the current project (project-local)
 * compose setup    — install global Compose skills
 * compose install  — run init + setup (backwards-compat alias)
 * compose start    — start the compose app (supervisor.js)
 * compose build    — headless feature lifecycle runner
 * compose fix      — headless bug-fix lifecycle runner (pipelines/bug-fix.stratum.yaml)
 * compose plan     — product-planning lifecycle runner (pipelines/plan.stratum.yaml)
 */
import { readFileSync, writeFileSync, existsSync, mkdirSync, copyFileSync, rmSync, readdirSync, statSync } from 'fs'
import { resolve, join, basename, dirname, sep } from 'path'
import { homedir } from 'os'
import { spawn, spawnSync } from 'child_process'
import { fileURLToPath } from 'url'
import { gitSync, gitText } from '../lib/git-process.js'
import { maskSecrets } from '../lib/mask-secrets.js'
import { findProjectRoot } from '../server/find-root.js'
import { resolveWorkspace, getWorkspaceFlag } from '../lib/resolve-workspace.js'
import { deriveId } from '../lib/discover-workspaces.js'
import { resolvePort } from '../lib/resolve-port.js'
import { ownHeaders, ownKeyHeaders, signInRefusal } from '../lib/own-server.js'
import { resolveRoadmapPath, resolveFeaturesPath, resolveContextPathFromConfig, resolveFeaturesPathFromConfig, resolveRoadmapPathFromConfig } from '../lib/project-paths.js'
import { realTarget, replaceFile, replaceRoadmap } from '../lib/replace-file.js'
import { installAgentDefs } from '../lib/install-agent-defs.js'
import { installSkills, setupProblem } from '../lib/setup-guidance.js'
import { validateAgentString } from '../lib/agent-string.js'
import {
  checkStratumWiring,
  healStratumWiring,
  resolveStratumMcpConnection,
} from '../lib/stratum-engine.js'

const __dirname = dirname(fileURLToPath(import.meta.url))
const PACKAGE_ROOT = resolve(__dirname, '..')
const LEFT_OUT = '(left out: it leads to a file that may hold keys)'

// A document that leads to a key file ends a command with the sentence. Every other error is printed as before.
process.on('uncaughtExceptionMonitor', (err) => {
  if (err?.code !== KEYS_CODE) return
  console.error(err.message)
  process.exit(1)
})

/** Write a roadmap whole or not at all. On failure say what stands, and stop. */
function saveRoadmap(path, text, made = 'Nothing else was changed.') {
  const stands = existsSync(path) ? 'Its old text stands.' : 'There is no roadmap yet.'
  try {
    replaceRoadmap(path, text)
  } catch (err) {
    console.error(`${err.message}. ${stands} ${made}`)
    process.exit(1)
  }
}

function dieOnWorkspaceError(err) {
  switch (err.code) {
    case 'WorkspaceAmbiguous':
      console.error('Multiple workspaces match cwd. Add --workspace=<id> or set COMPOSE_TARGET:')
      for (const c of err.candidates) console.error(`  --workspace=${c.id}    (${c.root})`)
      process.exit(1)
    case 'WorkspaceIdCollision':
      console.error(`workspaceId "${err.id}" is used by multiple roots:`)
      for (const r of err.roots) console.error(`  ${r}`)
      console.error('Set an explicit workspaceId in each .compose/compose.json.')
      process.exit(1)
    case 'WorkspaceUnknown':
      // err.message may be the path-doesn't-exist form; prefer it when richer.
      console.error(err.message.includes('does not exist') ? err.message : `Unknown workspace: ${err.id}. Run \`compose doctor\` to list candidates.`)
      process.exit(1)
    case 'WorkspaceUnset':
      console.error('No compose workspace found from the current directory.')
      console.error('Run `compose init` to scaffold one, or cd into a project that has a .compose/ directory.')
      process.exit(1)
    case 'WorkspaceDiscoveryTooBroad':
      console.error('Workspace discovery exceeded its bound from anchor.')
      console.error('Set COMPOSE_TARGET=/absolute/path/to/workspace to bypass discovery.')
      process.exit(1)
    default:
      throw err
  }
}

// Cache the resolved cwd for the lifetime of this CLI process. resolveCwdWithWorkspace
// strips --workspace from args on first call (via getWorkspaceFlag splice), so a second
// call would re-resolve without the hint. Cache prevents this; ensures auto-init paths
// (runInit re-entry from build/fix/import/new) see the same workspace.
//
// COMP-WORKSPACE-HTTP T7: shape changed from bare string root → { root, id }.
// Consumers read `.root` for path; HTTP callers read `.id` to inject
// `X-Compose-Workspace-Id` header. id may be null/undefined when a workspace
// resolved without an id (legacy projects).
let _resolvedCwdCache = null

function resolveCwdWithWorkspace(args) {
  if (_resolvedCwdCache !== null) return _resolvedCwdCache
  let wsId = getWorkspaceFlag(args)
  // Legacy hooks may pass the unsubstituted token literally — treat as absent.
  if (wsId === '__COMPOSE_WORKSPACE_ID__') {
    console.warn('[compose] hook predates workspace-aware install — re-run `compose hooks install`')
    wsId = null
  }
  try {
    const ws = resolveWorkspace({ workspaceId: wsId })
    _resolvedCwdCache = { root: ws.root, id: ws.id }
    return _resolvedCwdCache
  } catch (err) {
    dieOnWorkspaceError(err)
  }
}

// ---------------------------------------------------------------------------
// --team flag (COMP-TEAMS)
// ---------------------------------------------------------------------------
import { parseTeamFlag } from '../lib/team-flag.js';
import { loadDeps, checkExternalSkills, printDepReport, buildDepReport, checkExternalBinaries, printBinaryReport, buildBinaryReport, installMissingPlugins, printInstallReport } from '../lib/deps.js';
import {
  checkLatestVersion,
  checkPackageVersion,
  resolveStratumVersion,
  formatDriftNudge,
} from '../lib/version-check.js';
import { computeHooksStatus, formatHookStatusLines, HOOK_MARKERS } from '../lib/hooks-status.js';
// COMP-BUILD-CANCEL S06-3: the CLI must not exit out from under a live teardown (C46).
import { pendingTeardown } from '../lib/build-cancel.js';
import { trackedSignInWarning } from '../lib/tracked-sign-in.js'
import { secureExistingState } from '../server/auth-store.js'
import { KEYS_CODE, readDocument, readDocumentOr } from '../lib/key-files.js'
import { localDay } from '../lib/local-day.js'

let [,, cmd, ...args] = process.argv

// COMPOSE-UX-SIMPLIFY-2: fewer runner doors, same runners.
//  - `compose build --preset fix|plan ...` runs the fix/plan runner (both already
//    delegate to runBuild with their template). `compose fix` / `compose plan`
//    stay as aliases with identical output.
//  - `compose pipeline gsd|experiment|triage ...` runs that runner. The bare
//    `compose gsd|experiment|triage` names stay as aliases.
// Only the dispatch is rerouted; no runner body changed.
const BUILD_PRESETS = ['fix', 'plan']
const PIPELINE_RUNNERS = ['gsd', 'experiment', 'triage']
if (cmd === 'pipeline' && PIPELINE_RUNNERS.includes(args[0])) {
  cmd = args[0]
  args = args.slice(1)
} else if (cmd === 'build') {
  const presetIdx = args.findIndex(a => a === '--preset' || a.startsWith('--preset='))
  if (presetIdx !== -1) {
    const inline = args[presetIdx].includes('=')
    const preset = inline ? args[presetIdx].split('=')[1] : args[presetIdx + 1]
    if (!BUILD_PRESETS.includes(preset)) {
      console.error(`Error: --preset must be one of ${BUILD_PRESETS.join(', ')} (got ${preset ?? 'nothing'})`)
      process.exit(1)
    }
    cmd = preset
    args = args.filter((_, i) => i !== presetIdx && (inline || i !== presetIdx + 1))
  }
}

if ((cmd === 'fix' || cmd === 'plan') && args.includes('--dry-run')) {
  console.error('Error: --dry-run is available only for batch builds (--all, multiple codes, or a prefix match)')
  process.exit(1)
}

// ---------------------------------------------------------------------------
// Help
// ---------------------------------------------------------------------------

if (cmd === '--version' || cmd === '-V' || cmd === 'version') {
  const pkgPath = join(PACKAGE_ROOT, 'package.json')
  let version = 'unknown'
  try { version = JSON.parse(readFileSync(pkgPath, 'utf-8')).version } catch {}
  console.log(`compose ${version}`)
  const gitDir = join(PACKAGE_ROOT, '.git')
  if (existsSync(gitDir)) {
    const sha = gitSync(['-C', PACKAGE_ROOT, 'rev-parse', '--short', 'HEAD'], { encoding: 'utf-8' })
    if (sha.status === 0) console.log(`  git: ${sha.stdout.trim()}`)
  }
  console.log(`  root: ${PACKAGE_ROOT}`)
  process.exit(0)
}

if (!cmd || cmd === '--help' || cmd === '-h') {
  // Rendered from the single command table (lib/cli-commands.js) so --help can
  // never silently omit a shipped command (COMP-AUDIT-13).
  const { renderHelp } = await import('../lib/cli-commands.js')
  console.log(renderHelp())
  process.exit(0)
}

if (args.includes('--help') || args.includes('-h')) {
  const { commandHelp } = await import('../lib/cli-commands.js')
  const help = commandHelp(cmd, args)
  if (help) {
    console.log(help)
    process.exit(0)
  }
}

// ---------------------------------------------------------------------------
// compose init — project-local setup
// ---------------------------------------------------------------------------

// ---------------------------------------------------------------------------
// Agent detection + skill installation
// ---------------------------------------------------------------------------

// Codex and Claude use the same skills folder. If Compose created it for
// Codex, the next init must not infer that Claude just appeared too.
const SHARED_ROOT = '.compose-created-for-codex'

function hasClaudeHome(home) {
  const dir = join(home, '.claude')
  if (!existsSync(dir)) return false
  if (!existsSync(join(dir, 'skills', SHARED_ROOT))) return true
  return readdirSync(dir).some(name => !['skills', 'agents', '.DS_Store'].includes(name))
}

function detectAgents() {
  const agents = []
  const home = homedir()

  // Claude Code
  const hasClaude = spawnSync('which', ['claude'], { encoding: 'utf-8' }).status === 0
    || hasClaudeHome(home)
  if (hasClaude) {
    agents.push({ name: 'claude', skillDir: join(home, '.claude', 'skills', 'stratum') })
  }

  // Native Codex or the existing opencode integration.
  const hasCodex = spawnSync('which', ['codex'], { encoding: 'utf-8' }).status === 0
    || spawnSync('which', ['opencode'], { encoding: 'utf-8' }).status === 0
    || existsSync(join(home, '.codex'))
  if (hasCodex) {
    agents.push({ name: 'codex', skillDir: join(home, '.claude', 'skills', 'stratum'), sharedWith: 'claude' })
  }

  // Gemini CLI
  const hasGemini = spawnSync('which', ['gemini-cli'], { encoding: 'utf-8' }).status === 0
    || existsSync(join(home, '.gemini'))
  if (hasGemini) {
    agents.push({ name: 'gemini', skillDir: join(home, '.gemini', 'skills', 'stratum') })
  }

  return agents
}

/**
 * Sync compose-owned skills to ~/.claude/skills/ (and other agent skill dirs).
 * Copies all skills from source dirs, removes previously-installed skills that
 * no longer exist in source. Tracks installed set via a manifest file.
 *
 * Source dirs:
 *   - PACKAGE_ROOT/.claude/skills/*   (compose skill)
 *   - PACKAGE_ROOT/skills/*           (stratum base skill)
 */
function syncSkills(agents, setupFlags = []) {
  // Collect source skills: { name -> sourcePath }
  const sourceSkills = new Map()
  const skillSourceDirs = [
    join(PACKAGE_ROOT, '.claude', 'skills'),
    join(PACKAGE_ROOT, 'skills'),
  ]
  for (const dir of skillSourceDirs) {
    if (!existsSync(dir)) continue
    for (const entry of readdirSync(dir)) {
      const skillFile = join(dir, entry, 'SKILL.md')
      if (existsSync(skillFile)) {
        sourceSkills.set(entry, skillFile)
      }
    }
  }

  if (sourceSkills.size === 0) {
    console.log('Warning: no skills found to install')
    return false
  }

  console.log('\nSyncing skills...')
  const syncedRoots = new Set()
  for (const agent of agents) {
    if (agent.name === 'gemini') {
      console.log(`  - ${agent.name} — detected but skill sync skipped (unverified path)`)
      continue
    }
    // Skip if this agent shares a skill dir already synced (e.g. codex → ~/.claude/skills/)
    const agentRoot = dirname(agent.skillDir)
    if (syncedRoots.has(agentRoot)) {
      console.log(`  ~ ${agent.name} — shares skill dir with ${agent.sharedWith ?? 'another agent'}, skipped`)
      continue
    }
    syncedRoots.add(agentRoot)

    const agentSkillsRoot = agentRoot
    const manifestPath = join(agentSkillsRoot, '.compose-skills.json')
    if (agent.name === 'codex' && !existsSync(dirname(agentRoot))) {
      mkdirSync(agentRoot, { recursive: true })
      writeFileSync(join(agentRoot, SHARED_ROOT), '', { flag: 'wx' })
    }

    // Load previous manifest
    let previousSkills = []
    if (existsSync(manifestPath)) {
      try { previousSkills = JSON.parse(readFileSync(manifestPath, 'utf-8')) } catch {}
    }

    // Install current skills
    for (const [name, srcPath] of sourceSkills) {
      const destDir = join(agentSkillsRoot, name)
      mkdirSync(destDir, { recursive: true })
      copyFileSync(srcPath, join(destDir, 'SKILL.md'))
      console.log(`  + ${agent.name}/${name}`)
    }

    // Copy .compose-deps.json next to the compose SKILL.md so the lifecycle
    // can read it as a fallback when `compose doctor` is unreachable.
    const depsSrc = join(PACKAGE_ROOT, '.compose-deps.json')
    const composeSkillDir = join(agentSkillsRoot, 'compose')
    if (existsSync(depsSrc) && existsSync(composeSkillDir)) {
      copyFileSync(depsSrc, join(composeSkillDir, '.compose-deps.json'))
    }

    // COMP-AGENT-VENDOR-1: install the vendored Claude subagents the compose
    // SKILL.md depends on (compose-explorer/compose-architect) into the Claude
    // agents dir — sibling of the skills root. Claude tree only (basename check):
    // gemini is skipped above and codex shares the claude root.
    if (basename(dirname(agentSkillsRoot)) === '.claude') {
      const agentDefsDest = join(dirname(agentSkillsRoot), 'agents')
      for (const d of installAgentDefs(join(PACKAGE_ROOT, '.claude', 'agents'), agentDefsDest)) {
        console.log(`  + ${agent.name}/agents/${d}`)
      }
    }

    // Remove skills we previously installed that no longer exist in source
    const removed = previousSkills.filter(name => !sourceSkills.has(name))
    for (const name of removed) {
      const destDir = join(agentSkillsRoot, name)
      if (existsSync(destDir)) {
        rmSync(destDir, { recursive: true })
        console.log(`  - ${agent.name}/${name} (removed)`)
      }
    }

    // Write updated manifest
    writeFileSync(manifestPath, JSON.stringify([...sourceSkills.keys()], null, 2))
  }

  // Report undetected agents
  const detected = new Set(agents.map(a => a.name))
  for (const name of ['claude', 'codex', 'gemini']) {
    if (!detected.has(name)) {
      console.log(`  - ${name} — not found`)
    }
  }

  // External skill dep check — surface missing plugins / user skills with
  // actionable install hints. Soft check: warnings only, exit code unaffected.
  const deps = loadDeps(PACKAGE_ROOT)
  if (deps) {
    let result = checkExternalSkills(deps)
    // COMP-DEPS-AUTOINSTALL: close the loop rather than printing a hint and
    // running degraded. Only required deps with a `plugin` spec are installed.
    // The report printed below is the POST-install scan, so what the user reads
    // is the state they actually end up in, never the state we started from.
    const installReport = installMissingPlugins(result, { enabled: pluginInstallEnabled(setupFlags) })
    printInstallReport(installReport)
    if (installReport.installed.length > 0) result = checkExternalSkills(deps)
    printDepReport(result)
    printBinaryReport(checkExternalBinaries(deps))
  }
}

/**
 * COMP-DEPS-AUTOINSTALL opt-out. Off for `--no-install-deps` and for
 * COMPOSE_NO_PLUGIN_INSTALL=1 (CI, sandboxes, anyone who manages plugins by hand).
 */
function pluginInstallEnabled(flags = []) {
  if (process.env.COMPOSE_NO_PLUGIN_INSTALL === '1') return false
  return !flags.includes('--no-install-deps')
}

// ---------------------------------------------------------------------------
// compose doctor — re-run the external dep check
// ---------------------------------------------------------------------------

async function runDoctor(flags = []) {
  const json = flags.includes('--json')
  const strict = flags.includes('--strict')
  const verbose = flags.includes('--verbose') || flags.includes('-v')
  const refresh = flags.includes('--refresh-versions')

  const wsId = getWorkspaceFlag(flags)
  let cwd
  try {
    cwd = resolveWorkspace({ workspaceId: wsId }).root
  } catch (err) {
    if (err.code !== 'WorkspaceUnset') dieOnWorkspaceError(err)
    cwd = process.cwd()
  }
  // Read-only: `compose doctor` reports stale wiring but never repairs it.
  const stratumWiring = isStratumCapabilityEnabled(cwd)
    ? checkStratumWiring(cwd)
    : { ok: true, skipped: 'Stratum is off in this project' }

  const deps = loadDeps(PACKAGE_ROOT)
  if (!deps) {
    console.error('Error: .compose-deps.json missing or invalid at package root')
    process.exit(1)
  }
  const result = checkExternalSkills(deps)

  // Version drift check — never fails the doctor run.
  const currentVersion = (() => {
    try { return JSON.parse(readFileSync(join(PACKAGE_ROOT, 'package.json'), 'utf-8')).version }
    catch { return null }
  })()
  const versionInfo = await checkLatestVersion(currentVersion, { force: refresh })

  if (json) {
    // Single top-level JSON document — the deps report and the version block share one root
    // so consumers like `JSON.parse(stdout)` work. (Previously two concatenated objects.)
    const report = buildDepReport(result)
    const binaries = buildBinaryReport(checkExternalBinaries(deps))
    console.log(JSON.stringify({ ...report, binaries, version: versionInfo, stratumWiring }, null, 2))
    const allRequiredPresent = result.missing.every(d => d.optional)
    if (strict && !allRequiredPresent) process.exit(1)
    return
  }

  // Version section — printed first so it's visible above long dep lists.
  console.log('Version:')
  console.log(`  installed: ${currentVersion ?? 'unknown'}`)
  if (versionInfo) {
    console.log(`  latest:    ${versionInfo.latest} (${versionInfo.source})`)
    if (versionInfo.behind) {
      console.log(`  ⚠ behind — run: compose update`)
    } else {
      console.log(`  ✓ up to date`)
    }
  } else {
    console.log(`  latest:    unavailable (registry unreachable or cache missing)`)
  }

  const allRequiredPresent = printDepReport(result, { json: false, verbose })
  printBinaryReport(checkExternalBinaries(deps))
  console.log('Stratum wiring:')
  if (stratumWiring.skipped) {
    console.log(`  - skipped — ${stratumWiring.skipped}`)
  } else if (stratumWiring.stale) {
    console.log('  ⚠ stale — run `compose update` to repair it')
  } else {
    console.log('  ✓ ok')
  }
  if (strict && !allRequiredPresent) process.exit(1)
}

// ---------------------------------------------------------------------------
// compose init — project-local setup
// ---------------------------------------------------------------------------

function isPlainObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

/** Read a settings file init is about to write. Unreadable content is copied to
 * a file beside it, and named, before anything replaces it. */
function readJsonOrSetAside(path) {
  if (!existsSync(path)) return { value: null, corrupt: false }
  try {
    const value = JSON.parse(readFileSync(path, 'utf-8'))
    if (isPlainObject(value)) return { value, corrupt: false }
  } catch { /* set aside below */ }
  const stamp = new Date().toISOString().replace(/[:.]/g, '-')
  const aside = `${path}.unreadable-${stamp}`
  replaceFile(aside, readFileSync(path), { flush: true, mode: statSync(path).mode & 0o777 })
  console.warn(`Warning: ${basename(path)} could not be read, so new settings are written. `
    + `The old file is kept as ${aside}`)
  return { value: null, corrupt: true }
}

/** Name every saved setting that init changed. Only a number or a yes or no is printed: any other value may hold a key. */
function reportSettingChanges(file, before, after) {
  const plain = (value) => value === undefined || typeof value === 'number' || typeof value === 'boolean'
  const show = (value) => value === undefined ? 'not set' : JSON.stringify(value)
  const walk = (left, right, path) => {
    if (isPlainObject(right) && (isPlainObject(left) || left === undefined)) {
      for (const key of new Set([...Object.keys(left ?? {}), ...Object.keys(right)])) {
        walk(left?.[key], right[key], [...path, key])
      }
      return
    }
    if (show(left) === show(right)) return
    const name = path.join('.')
    if (plain(left) && plain(right)) console.log(`Changed in ${file}: ${name}: ${show(left)} → ${show(right)}`)
    else if (right === undefined) console.log(`Removed from ${file}: ${name}`)
    else console.log(`${left === undefined ? 'Added to' : 'Changed in'} ${file}: ${name}`)
  }
  walk(before, after, [])
}

async function runInit(flags, cwdOverride) {
  try { await initializeProject(flags, cwdOverride) }
  catch (error) { console.error(setupProblem(error, 'init')); process.exit(1) }
}

async function initializeProject(flags, cwdOverride) {
  const noStratum = flags.includes('--no-stratum')
  const noLifecycle = flags.includes('--no-lifecycle')
  const yesStratum = flags.includes('--stratum') && !noStratum
  const yesLifecycle = flags.includes('--lifecycle') && !noLifecycle
  // init creates the workspace — never go through resolveCwdWithWorkspace (which
  // requires one to exist). Strip --workspace if present to avoid leaving it in
  // the shared args array for downstream subcommands.
  getWorkspaceFlag(args)
  // cwdOverride lets callers (e.g. runUpdate) target the resolved workspace root
  // instead of process.cwd(), which differs when run from a subdirectory.
  const cwd = cwdOverride || process.cwd()

  // 1. Create .compose/ directory
  const composeDir = join(cwd, '.compose')
  mkdirSync(composeDir, { recursive: true })

  // 2. Read the saved settings. A file that is no settings object is put aside,
  // never written over: it may hold settings that exist nowhere else.
  const configPath = join(composeDir, 'compose.json')
  const configExisted = existsSync(configPath)
  const { value: savedConfig, corrupt: existingConfigCorrupt } = readJsonOrSetAside(configPath)
  const existing = savedConfig ?? {}
  const savedCapabilities = isPlainObject(existing.capabilities) ? existing.capabilities : {}
  const savedAgents = isPlainObject(existing.agents) ? existing.agents : {}

  // 3. A saved on or off is the person's choice: only a flag changes it, what is
  // installed only fills in a choice nobody made yet.
  // The TS runtime comes from the same installed-package -> sibling chain used
  // by the runtime client.
  const stratumWanted = !noStratum && (yesStratum || savedCapabilities.stratum !== false)
  let stratumConnection
  if (stratumWanted) {
    try {
      stratumConnection = resolveStratumMcpConnection(cwd)
    } catch (error) {
      console.warn(`Warning: ${error.message}`)
    }
  }
  const hasStratum = stratumWanted && (Boolean(stratumConnection) || savedCapabilities.stratum === true)
  const hasLifecycle = !noLifecycle && (yesLifecycle || savedCapabilities.lifecycle !== false)

  // 4. Record the actual install result, even when only the project is writable.
  const agents = detectAgents()
  const installed = installSkills(() => syncSkills(agents, flags), true)
  const agentsConfig = {}
  for (const name of new Set([...agents.map(agent => agent.name), 'claude', 'codex', 'gemini'])) {
    const { detected: _detected, skillInstalled: _skillInstalled, ...kept } =
      isPlainObject(savedAgents[name]) ? savedAgents[name] : {}
    agentsConfig[name] = agents.some(agent => agent.name === name)
      ? { ...kept, detected: true, skillInstalled: installed && name !== 'gemini' }
      : { ...kept, detected: false }
  }

  const config = {
    // Preserve unknown top-level keys (tracker, roadmap, stateVersion, …) — the
    // explicit keys below override the merged sub-objects. Without this spread,
    // init/upgrade silently drops e.g. `roadmap.narrative` and `tracker` config.
    ...existing,
    version: 2,
    capabilities: {
      ...savedCapabilities,
      stratum: hasStratum,
      lifecycle: hasLifecycle,
    },
    agents: {
      ...savedAgents,
      ...agentsConfig,
    },
    paths: {
      docs: 'docs',
      roadmap: 'ROADMAP.md',
      features: 'docs/features',
      journal: 'docs/journal',
      context: 'docs/context',
      ideabox: 'docs/product/ideabox.md',
      ...(existing.paths || {}),
    },
  }

  replaceFile(configPath, JSON.stringify(config, null, 2), { flush: true })
  console.log(`Wrote ${configPath}`)
  if (configExisted && !existingConfigCorrupt) reportSettingChanges('.compose/compose.json', existing, config)

  // 5. Create .compose/data/
  mkdirSync(join(composeDir, 'data'), { recursive: true })

  // 5a. Run pending feature.json state migrations (COMP-MIGRATE-ON-UPGRADE).
  // Uses init's own resolved cwd; never aborts init on a migration fault. Skip
  // when the prior compose.json was corrupt — init just normalized it to a
  // default, so its tracker/paths can't be trusted to scope the migration.
  if (existingConfigCorrupt) {
    console.warn('state migration skipped: prior compose.json was unreadable (normalized to default; re-run `compose migrate-state` after verifying config)')
  } else {
    try {
      const { runStateMigrations, summarizeMigrationReport } = await import('../lib/state-migrations.js')
      const rep = runStateMigrations(cwd, {})
      const line = summarizeMigrationReport(rep)
      if (line && !rep.noop) console.log(line)
    } catch (err) {
      console.warn(`state migration skipped: ${err.message}`)
    }
  }

  // 5b. Scaffold docs/context/ with ambient context templates.
  // COMP-PATHS-EXTERNAL: resolve from the in-memory config (may be relocated).
  const contextDir = resolveContextPathFromConfig(cwd, config)
  mkdirSync(contextDir, { recursive: true })
  const contextTemplates = {
    'tech-stack.md': '# Tech Stack\n\nDescribe your technology stack here.\n',
    'conventions.md': '# Conventions\n\nDescribe coding conventions here.\n',
    'decisions.md': '# Decision Log\n\nDecisions accumulate here during builds.\n',
  }
  for (const [filename, content] of Object.entries(contextTemplates)) {
    const dest = join(contextDir, filename)
    if (!existsSync(dest)) {
      replaceFile(dest, content, { flush: true })
      console.log(`Created ${dest}`)
    }
  }

  // 5c. Scaffold docs/product/ideabox.md if absent
  const { resolveIdeaboxPath: _resolveIdeaboxPathInit } = await import('../lib/project-paths.js')
  const ideaboxDest = _resolveIdeaboxPathInit(cwd)
  if (!existsSync(ideaboxDest)) {
    mkdirSync(dirname(ideaboxDest), { recursive: true })
    const { IDEABOX_TEMPLATE } = await import('../lib/ideabox.js')
    replaceFile(ideaboxDest, IDEABOX_TEMPLATE, { flush: true })
    console.log(`Created ${ideaboxDest}`)
  }

  // 5d. STRAT-VOCAB-3: scaffold contracts/vocabulary.yaml (starter is comments-only,
  // so vocabulary enforcement stays inert until the user fills it in).
  const { VOCABULARY_FILE, VOCABULARY_TEMPLATE } = await import('../lib/vocabulary-inject.js')
  const vocabDest = join(cwd, VOCABULARY_FILE)
  if (!existsSync(vocabDest)) {
    mkdirSync(dirname(vocabDest), { recursive: true })
    replaceFile(vocabDest, VOCABULARY_TEMPLATE, { flush: true })
    console.log(`Created ${vocabDest}`)
  }

  // 6. Register compose-mcp in .mcp.json
  const mcpPath = join(cwd, '.mcp.json')
  const mcpExisted = existsSync(mcpPath)
  const { value: savedMcp, corrupt: mcpCorrupt } = readJsonOrSetAside(mcpPath)
  const mcpConfig = structuredClone(savedMcp ?? {})
  if (!isPlainObject(mcpConfig.mcpServers)) mcpConfig.mcpServers = {}
  // Only the address of our own servers is refreshed. What a person added to an
  // entry, for example `env`, stays.
  mcpConfig.mcpServers.compose = {
    ...mcpConfig.mcpServers.compose,
    command: 'node',
    args: [join(PACKAGE_ROOT, 'server', 'compose-mcp.js')],
  }
  // T2-F5 retirement: remove legacy 'agents' entry. The file it points to is
  // now a retirement shim that exits non-zero with a migration message;
  // removing the entry prevents Claude Code from spawning the shim on session start.
  // The agent_run capability lives on the Stratum TS MCP server.
  if (mcpConfig.mcpServers.agents) {
    delete mcpConfig.mcpServers.agents
    console.log('Removed retired agents MCP server from .mcp.json (T2-F5). '
      + 'Use stratum_agent_run on the stratum MCP server instead.')
  }
  if (stratumConnection) {
    mcpConfig.mcpServers.stratum = {
      ...mcpConfig.mcpServers.stratum,
      command: stratumConnection.command,
      args: stratumConnection.args,
    }
    console.log('Registered the Stratum TS MCP server in .mcp.json')
  }
  replaceFile(mcpPath, JSON.stringify(mcpConfig, null, 2), { flush: true })
  console.log(`Registered compose-mcp in ${mcpPath}`)
  if (mcpExisted && !mcpCorrupt) reportSettingChanges('.mcp.json', savedMcp, mcpConfig)

  // 7. Scaffold ROADMAP.md from template if absent. COMP-PATHS-EXTERNAL:
  // honor a configured (possibly relocated) paths.roadmap instead of always
  // seeding <cwd>/ROADMAP.md. Byte-identical for the default.
  const roadmapDest = resolveRoadmapPathFromConfig(cwd, config)
  if (!existsSync(roadmapDest)) {
    const roadmapSrc = join(PACKAGE_ROOT, 'templates', 'ROADMAP.md')
    if (existsSync(roadmapSrc)) {
      const projectName = basename(cwd)
      const today = localDay()
      let template = readFileSync(roadmapSrc, 'utf-8')
      template = template
        .replace(/\{\{PROJECT_NAME\}\}/g, projectName)
        .replace(/\{\{PROJECT_DESCRIPTION\}\}/g, 'describe your project here')
        .replace(/\{\{DATE\}\}/g, today)
      saveRoadmap(roadmapDest, template, 'The files named above were made. Run `compose init` again.')
      console.log('Created ROADMAP.md from template')
    }
  }

  // 8. Copy default pipeline specs if absent.
  // COMP-PIPELINE-QUARANTINE follow-up: `bug-fix` belongs in this set. `compose
  // fix` checks for pipelines/bug-fix.stratum.yaml, runs init when it is absent,
  // and then fails with "Lifecycle spec not found" because init never copied it —
  // so the command was unavailable in every fresh workspace independently of the
  // spec's dialect. Each spec's `<name>.profiles.json` sidecar travels WITH it:
  // loadPipelineProfiles treats a missing string-only sidecar as bare defaults (the
  // tool restrictions it declares silently vanish), and runBuild REFUSES a local copy
  // of a preset whose sidecar configures execution (team-fable-astra) without it.
  const pipelinesDir = join(cwd, 'pipelines')
  mkdirSync(pipelinesDir, { recursive: true })
  const DEFAULT_PIPELINES = [
    'build.stratum.yaml',
    'build-quick.stratum.yaml',
    'bug-fix.stratum.yaml',
    'new.stratum.yaml',
    'plan.stratum.yaml',
  ]
  for (const specName of DEFAULT_PIPELINES) {
    const dest = join(pipelinesDir, specName)
    if (!existsSync(dest)) {
      const src = join(PACKAGE_ROOT, 'pipelines', specName)
      if (existsSync(src)) {
        replaceFile(dest, readFileSync(src), { flush: true })
        console.log(`Copied default pipeline to ${dest}`)
      }
    }
    const sidecarName = specName.replace(/\.stratum\.ya?ml$/, '.profiles.json')
    const sidecarDest = join(pipelinesDir, sidecarName)
    if (!existsSync(sidecarDest)) {
      const sidecarSrc = join(PACKAGE_ROOT, 'pipelines', sidecarName)
      if (existsSync(sidecarSrc)) replaceFile(sidecarDest, readFileSync(sidecarSrc), { flush: true })
    }
  }

  // 9. Summary
  console.log('')
  console.log('Compose initialized:')
  const summaryLine = (on, flagOff, flagOn) => on ? 'enabled'
    : flagOff ? 'disabled' : `disabled, as saved. To turn it on: compose init ${flagOn}`
  console.log(`  Stratum:   ${summaryLine(hasStratum, noStratum || stratumWanted, '--stratum')}`)
  console.log(`  Lifecycle: ${summaryLine(hasLifecycle, noLifecycle, '--lifecycle')}`)
  console.log(`  Agents:    ${agents.map(a => a.name).join(', ') || 'none detected'}`)
  try {
    secureExistingState(join(composeDir, 'data'))
  } catch (error) {
    console.warn(`Warning: the sign-in file could not be made private: ${error.message}`)
  }
  const trackedSignIn = trackedSignInWarning(cwd, join(composeDir, 'data'))
  if (trackedSignIn) console.warn(`\n${trackedSignIn}`)
}

// ---------------------------------------------------------------------------
// compose setup — user-global skill setup
// ---------------------------------------------------------------------------

function runSetup(setupFlags = []) {
  // 1. Sync all compose-owned skills to detected agents.
  //    If none detected, fall back to Claude — setup is unconditional
  //    "install global skill" per its help text.
  let agents = detectAgents()
  if (agents.length === 0) {
    agents = [{ name: 'claude', skillDir: join(homedir(), '.claude', 'skills', 'stratum') }]
  }
  if (!installSkills(() => syncSkills(agents, setupFlags))) process.exit(1)
}

// ---------------------------------------------------------------------------
// compose update — pull latest, reinstall deps, refresh global skill
// ---------------------------------------------------------------------------

function detectInstallStyle() {
  // npm install resolves bin to either:
  //   - global: /<prefix>/lib/node_modules/@smartmemory/compose/bin/compose.js
  //   - local:  <project>/node_modules/@smartmemory/compose/bin/compose.js
  //   - npx cache: ~/.npm/_npx/<hash>/node_modules/@smartmemory/compose/bin/compose.js
  // git clone places it under any path WITHOUT a node_modules ancestor that
  // contains the package itself, but WITH a .git directory at PACKAGE_ROOT.
  if (PACKAGE_ROOT.includes(`${sep}node_modules${sep}`)) {
    return { style: 'npm', root: PACKAGE_ROOT }
  }
  if (existsSync(join(PACKAGE_ROOT, '.git'))) {
    return { style: 'git', root: PACKAGE_ROOT }
  }
  return { style: 'unknown', root: PACKAGE_ROOT }
}

function getPkgVersion() {
  try {
    return JSON.parse(readFileSync(join(PACKAGE_ROOT, 'package.json'), 'utf-8')).version
  } catch { return 'unknown' }
}

function getGitSha(repoPath) {
  const r = gitSync(['-C', repoPath, 'rev-parse', '--short', 'HEAD'], { encoding: 'utf-8' })
  return r.status === 0 ? r.stdout.trim() : null
}

async function runUpdate(flags) {
  const force = flags.includes('--force')
  // update is user-global — workspace is optional. Try to resolve; if no
  // workspace exists, just use process.cwd() (we may still operate on
  // user-global state below).
  const wsId = getWorkspaceFlag(args)
  let cwd
  try {
    const ws = resolveWorkspace({ workspaceId: wsId })
    cwd = ws.root
    _resolvedCwdCache = { root: ws.root, id: ws.id }
  } catch (err) {
    // Only WorkspaceUnset is benign for `update` (user-global). Any explicit
    // mistake (bad --workspace, collision, ambiguity, too-broad) should still die.
    if (err.code !== 'WorkspaceUnset') dieOnWorkspaceError(err)
    cwd = process.cwd()
  }
  const { style, root } = detectInstallStyle()

  console.log(`compose update — install style: ${style}`)
  console.log(`  root: ${root}`)
  console.log(`  current: v${getPkgVersion()}${style === 'git' ? ` @ ${getGitSha(root) || '?'}` : ''}`)
  console.log('')

  if (style === 'unknown') {
    console.error('Cannot determine install style. Expected either:')
    console.error(`  - npm install: PACKAGE_ROOT inside node_modules`)
    console.error(`  - git clone:   .git directory at ${root}`)
    console.error('Reinstall with: npm install -g @smartmemory/compose')
    process.exit(1)
  }

  if (style === 'npm') {
    // Decide global vs local: global if root is under a global prefix.
    const npmPrefix = spawnSync('npm', ['prefix', '-g'], { encoding: 'utf-8' }).stdout.trim()
    const isGlobal = npmPrefix && root.startsWith(npmPrefix)
    const installCmd = isGlobal
      ? ['install', '-g', '@smartmemory/compose@latest']
      : ['install', '@smartmemory/compose@latest']
    console.log(`Running: npm ${installCmd.join(' ')}`)
    const r = spawnSync('npm', installCmd, { stdio: 'inherit' })
    if (r.status !== 0) {
      console.error('npm install failed')
      process.exit(r.status || 1)
    }
  } else {
    // git clone — check clean, fast-forward pull, npm install
    const status = gitSync(['-C', root, 'status', '--porcelain'], { encoding: 'utf-8' })
    if (status.stdout.trim() && !force) {
      console.error(`Working tree at ${root} has uncommitted changes.`)
      console.error('Commit/stash them, or re-run with --force to skip the check.')
      process.exit(1)
    }
    const beforeSha = getGitSha(root)
    console.log(`Running: git fetch && git pull --ff-only`)
    const fetch = gitSync(['-C', root, 'fetch'], { stdio: 'inherit' })
    if (fetch.status !== 0) { process.exit(fetch.status || 1) }
    const pull = gitSync(['-C', root, 'pull', '--ff-only'], { stdio: 'inherit' })
    if (pull.status !== 0) {
      console.error('git pull --ff-only failed (likely diverged from remote).')
      console.error(`Reconcile manually in ${root}, then re-run compose update.`)
      process.exit(pull.status || 1)
    }
    const afterSha = getGitSha(root)
    if (beforeSha === afterSha) {
      console.log(`Already up to date at ${afterSha}.`)
    } else {
      console.log(`Updated ${beforeSha} → ${afterSha}`)
    }

    console.log('Running: npm install')
    const ni = spawnSync('npm', ['install'], { cwd: root, stdio: 'inherit' })
    if (ni.status !== 0) { process.exit(ni.status || 1) }
  }

  // Refresh global skills.
  console.log('')
  console.log('Refreshing global skill installation...')
  runSetup(args)

  // If invoked from inside a Compose project, refresh project artifacts too
  if (existsSync(join(cwd, '.compose', 'compose.json'))) {
    console.log('')
    console.log(`Refreshing project at ${cwd}...`)
    // Thread the RESOLVED workspace root into runInit (it otherwise uses
    // process.cwd(), which differs when upgrading from a subdirectory). This
    // makes all of init's refresh — including its state-migration step — target
    // the right workspace (COMP-MIGRATE-ON-UPGRADE finding 6).
    await runInit([], cwd)

    // State migrations have completed; now best-effort repair stale Stratum MCP
    // wiring without making an otherwise successful update fail.
    // A project with Stratum off gets no Stratum server from an update.
    const wiring = isStratumCapabilityEnabled(cwd)
      ? healStratumWiring(cwd)
      : { healed: false, skipped: 'Stratum is off in this project' }
    if (wiring.skipped) {
      console.log(`Stratum wiring repair skipped: ${wiring.skipped}`)
    } else if (wiring.healed) {
      console.log('Healed Stratum MCP wiring in .mcp.json')
    } else {
      console.log('Stratum MCP wiring already current')
    }

    // Healing .mcp.json only fixes what the NEXT client launch reads. An MCP
    // server the agent already spawned keeps serving the old Stratum build for
    // the rest of the session, so an update can look applied while every
    // stratum_* tool still runs pre-update code. Say so explicitly — this has
    // bitten us before (stale tool contracts surviving a "successful" upgrade).
    if (!wiring.skipped) {
      console.log('')
      console.log('⚠ Restart your MCP client (e.g. /mcp reconnect, or restart Claude Code)')
      console.log('  to pick up the new Stratum server — a running one keeps serving the old build.')
    }
  }

  console.log('')
  console.log(`compose updated to v${getPkgVersion()}${style === 'git' ? ` @ ${getGitSha(root) || '?'}` : ''}`)
  console.log('Agent sessions already connected to Compose must reconnect its MCP server (or be restarted).')
  return cwd
}

/** Notes in the project's release record which package is installed now. A failure is said and never fails the command. */
async function noteInstalled(cwd, by) {
  if (!existsSync(join(cwd, '.compose', 'compose.json'))) return
  try {
    const { folderIdentity } = await import('../lib/release-identity.js')
    const { recordHere } = await import('../lib/release-record.js')
    recordHere(cwd, 'installed', folderIdentity(PACKAGE_ROOT), { by })
  } catch (err) {
    console.warn(`Warning: this installation is missing in the release record: ${err.message}`)
  }
}

/** Hard ceiling on how long the update nudge may delay a command. */
const NUDGE_BUDGET_MS = 4000

/** Stratum is enabled unless this cwd's workspace manifest explicitly opts out.
 * This deliberately does not use resolveWorkspace(): the nudge runs before
 * argument parsing, and workspace resolution may print errors and exit. */
function isStratumCapabilityEnabled(cwd = process.cwd()) {
  try {
    const manifest = join(cwd, '.compose', 'compose.json')
    const config = JSON.parse(readFileSync(manifest, 'utf-8'))
    return config?.capabilities?.stratum !== false
  } catch {
    // Absent, unreadable, or malformed means "enabled" for compatibility.
    return true
  }
}

/** Print a one-line update nudge at session entry points. NOTIFY ONLY —
 * this must never mutate an installation. Compose has ~109 lazy `await import()`
 * sites, so replacing files under a running process would have it load new
 * modules into an old module graph; safe self-update needs a versioned install
 * (COMP-UPDATE-VERSIONED-INSTALL), not a check here.
 *
 * Swallows everything: a courtesy line may never fail the command it precedes. */
async function emitDriftNudge() {
  try {
    // Only an interactive terminal pays for a registry lookup. Everything else
    // — a spawned CLI, CI, a script — reads cache and stays silent on a miss.
    //
    // This is not an optimization, it is a correctness fix. The nudge sits on
    // the startup path of init/build/plan, and the test suite alone spawns
    // `compose init` dozens of times in parallel with a cold HOME. Every one of
    // those fired a live fetch, and under that concurrency one failed to settle:
    // node reported "Detected unsettled top-level await" at this call and exited
    // non-zero, breaking `compose init` itself. A courtesy line must never be
    // able to do that, and non-interactive callers were never its audience.
    const cacheOnly = !process.stdout.isTTY
    const stratumCurrent = isStratumCapabilityEnabled()
      ? resolveStratumVersion(process.env.COMPOSE_STRATUM_LOOKUP_ROOT || PACKAGE_ROOT)
      : null
    const work = Promise.all([
      checkPackageVersion('@smartmemory/compose', getPkgVersion(), { cacheOnly }),
      stratumCurrent
        ? checkPackageVersion('@smartmemory/stratum', stratumCurrent, { cacheOnly })
        : Promise.resolve(null),
    ])
    // Belt and braces: whatever happens below, this await settles. The timer is
    // ref'd deliberately — an unref'd one would let the loop drain and reproduce
    // the very unsettled-await exit this guards against.
    const [composeInfo, stratumInfo] = await Promise.race([
      work,
      new Promise((resolve) => setTimeout(() => resolve([null, null]), NUDGE_BUDGET_MS)),
    ])
    for (const line of formatDriftNudge({ compose: composeInfo, stratum: stratumInfo })) {
      console.log(line)
    }
  } catch {
    // never break the command this is attached to
  }
}

// ---------------------------------------------------------------------------
// Command dispatch
// ---------------------------------------------------------------------------

if (cmd === 'init') {
  await emitDriftNudge()
  await runInit(args)
  await noteInstalled(process.cwd(), 'compose init')
  process.exit(0)
}

if (cmd === 'setup' || cmd === 'sync') {
  // `sync` is an alias for `setup` — both mirror compose-owned skills into the
  // agent skill dirs. The name `sync` better signals
  // the idempotent "reconcile local skills with this install" job (run it after
  // editing skills locally, when there's no new version to `update` to).
  runSetup(args)
  process.exit(0)
}

if (cmd === 'doctor') {
  await runDoctor(args)
  process.exit(0)
}

// ---------------------------------------------------------------------------
// compose preflight — COMP-SETUP-PREFLIGHT-1
//   compose preflight [--json]                    run the setup checks, one line each
//   compose preflight --gate [--log <file>] -- <cmd...>
//                                                 checks, run lock (opt-in), run <cmd>,
//                                                 then the end-of-run engine re-check
// Exit: 0 ok, 78 SETUP-FAIL, 75 SETUP-BUSY, 79 SETUP-INVALID, else <cmd>'s own code.
// ---------------------------------------------------------------------------
if (cmd === 'preflight') {
  const { runPreflight, formatPreflight, runGate, SETUP_EXIT } = await import('../lib/preflight.js')
  const dd = args.indexOf('--')
  const own = dd === -1 ? args : args.slice(0, dd)
  const runArgv = dd === -1 ? [] : args.slice(dd + 1)
  const logIdx = own.indexOf('--log')
  const logPath = logIdx !== -1 ? own[logIdx + 1] : null
  if (own.includes('--gate')) {
    if (runArgv.length === 0) {
      console.error('compose preflight --gate needs a command after `--` (e.g. -- npm test)')
      process.exit(2)
    }
    process.exit(await runGate({ cwd: process.cwd(), argv: runArgv, logPath }))
  }
  const pre = runPreflight({ cwd: process.cwd(), mode: 'cli' })
  if (own.includes('--json')) {
    console.log(JSON.stringify({ ok: pre.ok, skipped: pre.skipped, warning: pre.warning ?? null,
      results: pre.results.map(({ fingerprint, ...r }) => r) }, null, 2))
  } else {
    for (const line of formatPreflight(pre)) (pre.ok ? console.log : console.error)(line)
  }
  process.exit(pre.ok ? 0 : SETUP_EXIT.FAIL)
}

if (cmd === 'update' || cmd === 'upgrade') {
  await noteInstalled(await runUpdate(args), 'compose update')
  process.exit(0)
}

if (cmd === 'release') {
  // COMP-ROOM-REVIEW, B-RV: records what happened to one exact version. Publishes, deploys and rolls back nothing.
  const { runRelease, RELEASE_USAGE } = await import('../lib/release-cli.js')
  if (!args.length || args.includes('--help') || args.includes('-h')) { console.log(RELEASE_USAGE); process.exit(args.length ? 0 : 2) }
  const { root } = resolveCwdWithWorkspace(args)
  process.exit(await runRelease(root, args))
}

if (cmd === 'migrate-state') {
  // COMP-MIGRATE-ON-UPGRADE — run pending feature.json state migrations explicitly.
  // Distinct from `compose roadmap migrate` (ROADMAP→feature.json backfill).
  const { root: cwd } = resolveCwdWithWorkspace(args)
  const dryRun = args.includes('--dry-run')
  const { runStateMigrations, summarizeMigrationReport } = await import('../lib/state-migrations.js')
  const rep = runStateMigrations(cwd, { dryRun })
  if (rep.skipped) {
    console.log(`migrate-state: skipped (${rep.skipped})`)
    process.exit(0)
  }
  console.log(summarizeMigrationReport(rep))
  for (const m of rep.perMigration) {
    if (m.touched.length) console.log(`  [${m.id}] v${m.version}: ${m.touched.join(', ')}`)
  }
  for (const e of rep.parseErrors) console.error(`  unparseable: ${e.path} — ${e.message}`)
  process.exit(0)
}

if (cmd === 'migrate-anon') {
  // COMP-MCP-MIGRATION-2-1-1-1 — interactively promote historical anonymous
  // ROADMAP rows to typed features. The non-TTY guard lives here (where
  // process.stdin does): piped stdin / --non-interactive / --dry-run → list-only,
  // never hang waiting for a prompt.
  const { root: cwd } = resolveCwdWithWorkspace(args)
  const nonInteractive = args.includes('--non-interactive') || args.includes('--dry-run') || !process.stdin.isTTY
  const dryRun = args.includes('--dry-run')
  const { runMigrateAnon } = await import('../lib/migrate-anon.js')
  try {
    const result = await runMigrateAnon(cwd, { nonInteractive, dryRun })
    if (!dryRun && nonInteractive && result.listed > 0 && result.promoted.length === 0) {
      console.error(
        `migrate-anon incomplete: ${result.listed} anonymous row(s) found, zero promoted because ` +
        'non-interactive mode cannot assign feature codes. Run interactively in a TTY, or use ' +
        '--dry-run for a successful listing-only check.'
      )
      process.exit(1)
    }
  } catch (err) {
    console.error(`\nError: ${err.message}`)
    process.exit(1)
  }
  process.exit(0)
}

if (cmd === 'install') {
  // Backwards-compat: run both init + setup
  await runInit(args)
  runSetup(args)
  await noteInstalled(process.cwd(), 'compose install')
  process.exit(0)
}

if (cmd === 'import') {
  const { root: cwd } = resolveCwdWithWorkspace(args)

  // Auto-init if needed
  if (!existsSync(join(cwd, '.compose', 'compose.json'))) {
    console.log('No .compose/ found — running init first...\n')
    await runInit(args.filter(a => a.startsWith('--')))
    console.log('')
  }

  const { runImport } = await import('../lib/import.js')
  try {
    await runImport({ cwd })
  } catch (err) {
    console.error(`\nError: ${err.message}`)
    process.exit(1)
  }
  process.exit(0)
}

if (cmd === 'new') {
  const autoMode = args.includes('--auto')
  const askMode = args.includes('--ask')
  const fromIdeaIdx = args.indexOf('--from-idea')
  const fromIdeaId = fromIdeaIdx !== -1 ? args[fromIdeaIdx + 1] : null
  const intent = args.filter((a, i) => !a.startsWith('-') && (fromIdeaIdx === -1 || i !== fromIdeaIdx + 1)).join(' ')

  if (!intent) {
    console.error('Usage: compose new "description of the product" [--auto] [--ask]')
    console.error('')
    console.error('Run from inside your project directory.')
    console.error('')
    console.error('Options:')
    console.error('  --auto    Skip questionnaire entirely')
    console.error('  --ask     Re-run questionnaire (uses previous answers as defaults)')
    console.error('')
    console.error('Examples:')
    console.error('  cd myapp && compose new "Structured log analyzer CLI for JSON-lines files"')
    console.error('  compose new "REST API for managing team todo lists" --auto')
    process.exit(1)
  }

  const { root: cwd } = resolveCwdWithWorkspace(args)
  const name = basename(cwd)

  // --from-idea <ID>: pre-populate intent from a promoted ideabox entry (Item 184)
  let fromIdeaIntent = ''
  if (fromIdeaId) {
    try {
      const { readIdeabox: _ribNew } = await import('../lib/ideabox.js')
      const ibCfgNew = (() => { try { return JSON.parse(readFileSync(join(cwd, '.compose', 'compose.json'), 'utf-8')) } catch { return {} } })()
      const ibRelNew = ibCfgNew?.paths?.ideabox || 'docs/product/ideabox.md'
      const ibDataNew = _ribNew(cwd, ibRelNew)
      const foundIdea = [...ibDataNew.ideas, ...ibDataNew.killed].find(
        i => i.id.toUpperCase() === fromIdeaId.toUpperCase()
      )
      if (foundIdea) {
        const parts = [`Feature idea: ${foundIdea.title}`]
        if (foundIdea.description) parts.push(`Description: ${foundIdea.description}`)
        if (foundIdea.cluster) parts.push(`Cluster: ${foundIdea.cluster}`)
        fromIdeaIntent = parts.join('\n')
        console.log(`Pre-populating intent from ${foundIdea.id}: ${foundIdea.title}`)
      } else {
        console.warn(`--from-idea: idea not found: ${fromIdeaId}`)
      }
    } catch (err) {
      // An unreadable ideabox is not a missing idea, and it must not be
      // downgraded into a warning that the build then walks straight past.
      // `--from-idea` is an explicit request for THAT idea's content; building
      // the feature without it produces a plausible-looking design derived from
      // nothing the user asked for, while the ideas sit unread on disk
      // (COMP-IDEABOX-MIGRATE-DIALECT FU-2).
      if (err?.code === 'IDEABOX_UNREADABLE') {
        console.error(`--from-idea: ${err.message}`)
        process.exit(1)
      }
      console.warn(`--from-idea: could not load idea: ${err.message}`)
    }
  }

  // Read any existing context to enrich intent
  let existingContext = ''

  // Project analysis from compose import (richest source)
  const analysisPath = join(cwd, 'docs', 'discovery', 'project-analysis.md')
  if (existsSync(analysisPath)) {
    existingContext += `\n\n--- project-analysis.md (from compose import) ---\n${readDocumentOr(analysisPath, LEFT_OUT)}`
  }

  // Key project files
  for (const contextFile of ['README.md', 'package.json', 'pyproject.toml', 'Cargo.toml']) {
    const p = join(cwd, contextFile)
    if (existsSync(p)) {
      existingContext += `\n\n--- ${contextFile} ---\n${readDocumentOr(p, LEFT_OUT)}`
    }
  }

  const { prepareKickoff } = await import('../lib/new-setup.js')
  const prepare = () => prepareKickoff({
    cwd, name, intent, fromIdeaIntent, fromIdeaId, existingContext, autoMode, askMode,
    initialize: () => runInit(args.filter(a => a.startsWith('--')), cwd),
  })
  const { runNew } = await import('../lib/new.js')
  try {
    await runNew(intent, { cwd, projectName: name, prepare })
  } catch (err) {
    console.error(`\nError: ${err.message}`)
    process.exit(1)
  }
  process.exit(0)
}

if (cmd === 'feature') {
  try {
    await fileFeature()
  } catch (error) {
    const { recordWriteWords } = await import('../lib/feature-fault-words.js')
    console.error(recordWriteWords(error) ?? maskSecrets(error.message))
    process.exit(1)
  }
}

async function fileFeature() {
  const featureCode = args.find(a => !a.startsWith('-'))
  const description = args.filter(a => !a.startsWith('-')).slice(1).join(' ')

  if (!featureCode) {
    console.error('Usage: compose feature <CODE> "description of the feature"')
    console.error('')
    console.error('Examples:')
    console.error('  compose feature LOG-1 "CLI tool for parsing JSON-lines log files"')
    console.error('  compose feature AUTH-2 "Add OAuth2 login flow with PKCE"')
    process.exit(1)
  }

  if (!description) {
    console.error(`Usage: compose feature ${featureCode} "description of the feature"`)
    process.exit(1)
  }
  const { validateCode } = await import('../lib/feature-code.js')
  validateCode(featureCode)

  const { root: cwd } = resolveCwdWithWorkspace(args)
  const configPath = join(cwd, '.compose', 'compose.json')
  if (!existsSync(configPath)) {
    console.error("No .compose/compose.json found. Run 'compose init' first.")
    process.exit(1)
  }

  // One writer from the initial existence checks through the last roadmap save.
  const { holdStatusLockUntilExit } = await import('../lib/status-lock.js')
  holdStatusLockUntilExit(cwd)
  const { assertLegacyWriter } = await import('../lib/roadmap-reader/legacy-access.js')
  assertLegacyWriter(cwd, featureCode)
  // COMP-PATHS-EXTERNAL: absolute features dir (may be relocated outside cwd).
  // Never join(cwd, …) below — that would re-root an absolute/../-escaping override.
  const featuresDir = resolveFeaturesPath(cwd)

  // 1. Create feature folder + seed design doc
  const featureDir = join(featuresDir, featureCode)
  const designPath = join(featureDir, 'design.md')

  if (existsSync(designPath)) {
    console.error(`Feature ${featureCode} already exists at ${featureDir}/`)
    process.exit(1)
  }
  const { readFeature, unreadableRecord, writeFeature } = await import('../lib/feature-json.js')
  const unreadable = unreadableRecord(cwd, featureCode, featuresDir)
  if (unreadable) {
    console.error(`Nothing was created: ${unreadable}. Repair the file, or put back an earlier version of it. It was left as it is.`)
    process.exit(1)
  }

  const roadmapPath = resolveRoadmapPath(cwd)
  if (existsSync(roadmapPath)) {
    if (statSync(roadmapPath).isDirectory()) throw new Error(`${basename(roadmapPath)} is a folder. Set the roadmap path to a file before filing a feature.`)
    readDocument(roadmapPath)
  }

  // ── COMP-UX-3a: Infer project defaults ────────────────────────────────────
  // Detect language from lock files / manifests
  let detectedLang = null
  if (existsSync(join(cwd, 'package.json'))) detectedLang = 'node'
  else if (existsSync(join(cwd, 'pyproject.toml')) || existsSync(join(cwd, 'setup.py'))) detectedLang = 'python'
  else if (existsSync(join(cwd, 'Cargo.toml'))) detectedLang = 'rust'
  else if (existsSync(join(cwd, 'go.mod'))) detectedLang = 'go'

  // Detect test framework
  let detectedTestFramework = null
  if (detectedLang === 'node') {
    if (existsSync(join(cwd, 'jest.config.js')) || existsSync(join(cwd, 'jest.config.ts')) || existsSync(join(cwd, 'jest.config.mjs'))) detectedTestFramework = 'jest'
    else if (existsSync(join(cwd, 'vitest.config.js')) || existsSync(join(cwd, 'vitest.config.ts')) || existsSync(join(cwd, 'vitest.config.mjs'))) detectedTestFramework = 'vitest'
    else {
      // Check package.json devDependencies
      try {
        const pkg = JSON.parse(readFileSync(join(cwd, 'package.json'), 'utf-8'))
        const deps = { ...(pkg.dependencies ?? {}), ...(pkg.devDependencies ?? {}) }
        if (deps.jest) detectedTestFramework = 'jest'
        else if (deps.vitest) detectedTestFramework = 'vitest'
        else if (deps.mocha) detectedTestFramework = 'mocha'
      } catch { /* ignore */ }
    }
  } else if (detectedLang === 'python') {
    if (existsSync(join(cwd, 'pytest.ini')) || existsSync(join(cwd, 'conftest.py'))) detectedTestFramework = 'pytest'
  }

  // Count existing features for complexity estimate
  const existingFeatureCount = (() => {
    try {
      const fdir = featuresDir
      if (!existsSync(fdir)) return 0
      return readdirSync(fdir, { withFileTypes: true })
        .filter(e => e.isDirectory() && existsSync(join(fdir, e.name, 'feature.json')))
        .length
    } catch { return 0 }
  })()

  // Infer smart defaults for feature.json profile
  const isSmallProject = existingFeatureCount < 3
  const existing = readFeature(cwd, featureCode, featuresDir)
  const profile = existing?.profile ?? {
    needs_prd: !isSmallProject,
    needs_architecture: existingFeatureCount >= 3,
    needs_verification: true,
    needs_report: !isSmallProject,
    ...(detectedLang ? { language: detectedLang } : {}),
    ...(detectedTestFramework ? { test_framework: detectedTestFramework } : {}),
  }

  if (detectedLang) console.log(`Detected language: ${detectedLang}${detectedTestFramework ? ` (${detectedTestFramework})` : ''}`)
  if (existingFeatureCount > 0) console.log(`Existing features: ${existingFeatureCount} — profile: ${JSON.stringify({ needs_prd: profile.needs_prd, needs_architecture: profile.needs_architecture })}`)
  // ── end COMP-UX-3a ─────────────────────────────────────────────────────────

  // Write feature.json (source of truth)
  const today = localDay()
  const feature = { status: 'PLANNED', created: today, ...existing, code: featureCode, description, profile }
  writeFeature(cwd, feature, featuresDir)
  console.log(`Created ${join(featureDir, 'feature.json')}`)

  const designContent = `# ${featureCode}: ${description}

**Status:** ${feature.status}
**Created:** ${today}

---

## Intent

${description}

---

## Notes

_This is a seed design doc created by \`compose feature\`. The \`compose build\` pipeline will expand it into a full design, blueprint, and implementation plan._
`

  replaceFile(designPath, designContent, { flush: true, create: true })
  console.log(`Created ${designPath}`)

  // 2. Add entry to ROADMAP.md
  if (existsSync(roadmapPath)) {
    let roadmap = readDocument(roadmapPath)

    // The row is written in the shape of the table it lands in (a 3-column
    // `# | Item | Status` table gains a Feature column first), so `compose roadmap`
    // can parse what `compose feature` wrote (COMP-NEWUSER-README-1).
    const { appendFeatureRow } = await import('../lib/roadmap-append.js')
    const { parseRoadmap } = await import('../lib/roadmap-parser.js')
    if (!parseRoadmap(roadmap).some(row => row.code === featureCode)) {
      const appended = appendFeatureRow(roadmap, featureCode, description, feature.status)
      saveRoadmap(roadmapPath, appended.text, `The record and design.md of ${featureCode} were made. Its row is missing.`)
      console.log(`Added ${featureCode} to ROADMAP.md (item #${appended.itemNumber})`)
    }
  }

  // 3. Update project description in ROADMAP if still placeholder
  if (existsSync(roadmapPath)) {
    let roadmap = readDocument(roadmapPath)
    const placeholder = /^(\*\*Project:\*\* .*)describe your project here(?=\r?$)/m
    if (placeholder.test(roadmap)) {
      // Use the first feature description as a hint
      roadmap = roadmap.replace(placeholder, (_all, lead) => lead + description)
      saveRoadmap(roadmapPath, roadmap, `${featureCode} was added. Only the project description is still the placeholder.`)
    }
  }

  console.log('')
  console.log(`Feature ${featureCode} ready. Next:`)
  console.log(`  compose build ${featureCode}`)
  process.exit(0)
}

if (cmd === 'guard' && ['descriptors', 'sign', 'enrol'].includes(args[0])) {
  // New signing verbs stay above the canon-guard dispatcher below. They resolve
  // the target workspace; canon-guard intentionally continues to dogfood this
  // package root for its own hook state.
  const sub = args[0]
  const { root: cwd } = resolveCwdWithWorkspace(args)
  const { runGuardDescriptors, runGuardSign, runGuardEnrol } = await import('../lib/guard-cli.js')
  const principalAt = args.indexOf('--principal')
  const principal = principalAt === -1 ? undefined : (args[principalAt + 1] ?? '')
  const result = sub === 'descriptors' ? await runGuardDescriptors(cwd)
    : sub === 'sign' ? await runGuardSign(cwd)
      : await runGuardEnrol(principal === undefined ? {} : { principal }, { emit: (line) => console.log(line) })
  for (const line of result.lines) console.log(line)
  process.exit(result.status === 'refused' ? 1 : 0)
}

// COMP-INITIATIVE-PATHS: the same loader, calculation and contract as GET /api/initiative-paths. Reads only.
if (cmd === 'initiative-paths') {
  const { root } = resolveCwdWithWorkspace(args)
  const unknown = args.filter((a) => a !== '--json')
  if (unknown.length || !args.includes('--json')) {
    console.error('Usage: compose initiative-paths --json')
    process.exit(2)
  }
  const { effortsPaths } = await import('../server/efforts-routes.js')
  const { loadInitiativePaths } = await import('../lib/initiative-paths.js')
  const reading = await loadInitiativePaths({ paths: effortsPaths(process.env, root), log: (line) => console.error(line) })
  await new Promise((done) => process.stdout.write(JSON.stringify(reading, null, 2) + '\n', done))
  process.exit(['ready', 'empty'].includes(reading.state) ? 0 : 1)
}

if (cmd === 'roadmap') {
  const subcmd = args[0]

  if (subcmd === 'preview' || subcmd === 'apply') {
    try {
      if (args.length !== 1 || process.stdin.isTTY) throw Error('Pipe one roadmap command as JSON on stdin')
      const { roadmapService } = await import('../lib/roadmap-service.js')
      const command = JSON.parse(readFileSync(0, 'utf8'))
      const result = roadmapService(process.cwd(), subcmd, command)
      await new Promise(done => process.stdout.write(JSON.stringify(result) + '\n', done))
    } catch (error) {
      console.error('Roadmap ' + subcmd + ' failed: ' + error.message)
      process.exitCode = 1
    }
    process.exit(process.exitCode ?? 0)
  }

  if (subcmd === 'durability') {
    const { durability } = await import('../lib/roadmap-durability.js')
    try {
      if (args.length > 3) throw Error('Usage: compose roadmap durability [status|recover|export|backup <dir>|restore <dir>]')
      console.log(JSON.stringify(durability(process.cwd(), args[1], args[2]), null, 2))
    } catch (error) {
      console.error('Roadmap durability: ' + error.message)
      if (error.detail) console.error('Git said: ' + error.detail)
      process.exitCode = 1
    }
    process.exit(process.exitCode ?? 0)
  }

  // compose roadmap generate — regenerate ROADMAP.md from feature.json files,
  // converging to a fixed point before finishing.
  if (subcmd === 'generate' || subcmd === 'gen') {
    const { checkRoundtrip } = await import('../lib/roadmap-roundtrip.js')
    const { assertRecordsReadable, generateRoadmapFromBase } = await import('../lib/roadmap-gen.js')
    const { listFeatures } = await import('../lib/feature-json.js')
    const { loadExternalPrefixes, resolveRoadmapPath, loadFeaturesDir } = await import('../lib/project-paths.js')
    const { isNarrativeOwned } = await import('../lib/roadmap-config.js')
    const { readPreservedSections } = await import('../lib/roadmap-preservers.js')
    const { lostLines, protectResidue, RoadmapProseLossError } = await import('../lib/roadmap-residue.js')
    const { root: cwd } = resolveCwdWithWorkspace(args)
    // Narrative-owned workspaces (#39): ROADMAP.md is hand-authored, not a render
    // of feature.json — never regenerate or overwrite it.
    if (isNarrativeOwned(cwd)) {
      console.log('narrative-owned workspace (roadmap.narrative=true) — ROADMAP.md is hand-authored; generate skipped.')
      process.exit(0)
    }
    const { preserveRoadmap } = await import('../lib/roadmap-reader/legacy-access.js')
    if (preserveRoadmap(cwd)) {
      console.log('Preserving combined or enrolled roadmap. Read current records in Compose.')
      process.exit(0)
    }
    // No status may change between reading the records and writing the roadmap. The command ends with process.exit().
    const { holdStatusLockUntilExit } = await import('../lib/status-lock.js')
    const path = resolveRoadmapPath(cwd)
    try {
      // Taking a lock must not create a missing destination behind a link.
      if (!existsSync(dirname(realTarget(path)))) {
        console.error('The roadmap folder is missing. Check the configured path or link and try again.')
        process.exit(1)
      }
      holdStatusLockUntilExit(cwd)
    } catch (err) {
      console.error(`Could not lock the roadmap and its records (${err.code ?? 'write failed'}). Check that their folders are writable and try again.`)
      process.exit(1)
    }
    const base = existsSync(path) ? readDocument(path) : ''
    const acceptLoss = args.includes('--accept-loss')
    const protect = args.includes('--protect')
    const externalPrefixes = loadExternalPrefixes(cwd)
    const now = localDay()

    // Guard 1 (COMP-CONFLICT-MERGE): structural preserved-section marker defects
    // silently drop the content they were meant to protect — an unbalanced open
    // (typo'd close) or a duplicate id (Map collision). Fail loud, write nothing.
    try {
      readPreservedSections(base, { strict: true })
    } catch (err) {
      if (err?.code === 'ROADMAP_UNBALANCED_MARKER') {
        console.error(`Refusing to write ${path}: unbalanced preserved-section marker(s):`)
        for (const m of err.markers) console.error(`  line ${m.lineNo}: open "${m.id}" has no matching close`)
        console.error(err.remediation)
        process.exit(1)
      }
      if (err?.code === 'ROADMAP_DUPLICATE_MARKER') {
        console.error(`Refusing to write ${path}: duplicate preserved-section id(s):`)
        for (const m of err.markers) console.error(`  line ${m.lineNo}: id "${m.id}" is used more than once`)
        console.error(err.remediation)
        process.exit(1)
      }
      throw err
    }

    // Honor a configured non-default features directory (paths.features), else a
    // project using one regenerates from the wrong/empty feature set.
    const featuresDir = loadFeaturesDir(cwd)
    const features = listFeatures(cwd, featuresDir)
    try { assertRecordsReadable(cwd) } catch (err) {
      if (err.code !== 'ROADMAP_RECORD_UNREADABLE') throw err
      console.error(`Refusing to write ${path}: ${err.message}`)
      process.exit(1)
    }

    // Emit the phase-override drift warning + roadmap_drift audit event, which the
    // old writeRoadmap-first path produced and the pure roundtrip path suppresses.
    generateRoadmapFromBase(base, features, { cwd, featuresDir, now })

    // Guard 2: compute the FINAL canonical bytes (fixed point over all passes)
    // BEFORE writing, then diff the base against exactly what will be written.
    // The duplicate-heading loss only surfaces on a later pass, so checking the
    // first candidate would pass cleanly and then write the lossy result.
    const renderOptions = { now, externalPrefixes, featuresDir, repairStatusNotes: true }
    const rt = checkRoundtrip(base, features, renderOptions)
    let finalText = rt.canonical
    let residue = lostLines(base, finalText, features)

    if (residue.length > 0 && protect) {
      const protectedBase = protectResidue(base, residue)
      const rt2 = checkRoundtrip(protectedBase, features, renderOptions)
      const stillLost = lostLines(protectedBase, rt2.canonical, features)
      if (stillLost.length === 0) {
        saveRoadmap(path, rt2.canonical)
        console.log(`Generated ${path} — wrapped ${residue.length} line(s) in preserved-section markers`)
        process.exit(0)
      }
      // --protect could not fully account for the loss; fall through to the error
      // with the residual set so the operator sees what remains.
      finalText = rt2.canonical
      residue = stillLost
    }

    if (residue.length > 0 && !acceptLoss) {
      const err = new RoadmapProseLossError(residue)
      console.error(`Refusing to write ${path}: ${err.message}:`)
      for (const r of err.lines) {
        console.error(`  line ${r.lineNo} (under "${r.nearestHeading ?? '(preamble)'}"): ${r.text}`)
      }
      console.error('')
      console.error(err.remediation)
      process.exit(1)
    }

    if (residue.length > 0 && acceptLoss) {
      console.log(`--accept-loss: dropping ${residue.length} hand-authored line(s):`)
      for (const r of residue) console.log(`  line ${r.lineNo}: ${r.text}`)
    }

    saveRoadmap(path, finalText)
    if (!rt.fixedPoint) console.log(`Generated ${path} (canonicalized over ${rt.passes} passes)`)
    else console.log(`Generated ${path} from feature.json files`)
    process.exit(0)
  }

  // compose roadmap add <CODE> — write a (build-ready) feature via the canonical
  // typed writer (lib/feature-writer.js addRoadmapEntry). This is the CLI mirror of
  // the add_roadmap_entry MCP tool, so an agent of ANY runtime (claude, codex, ...)
  // can emit a build-ready feature.json without the compose MCP. The plan
  // lifecycle's spec step uses it to write build-ready features (COMP-ROADMAP-PLAN).
  if (subcmd === 'add') {
    const { addRoadmapEntry } = await import('../lib/feature-writer.js')
    const { root: cwd } = resolveCwdWithWorkspace(args)
    const VALUE_FLAGS = ['--description', '--phase', '--status', '--complexity', '--profile', '--triage-timestamp', '--planned-by', '--impact', '--cwd', '--workspace', '--team']
    // flagVal returns the value only when it exists and is not itself another flag,
    // so `--description --phase X` does not silently capture "--phase" as the value.
    const flagVal = (name) => {
      const i = args.indexOf(name)
      if (i === -1) return undefined
      const v = args[i + 1]
      return (v === undefined || v.startsWith('-')) ? undefined : v
    }
    // The positional <CODE> is the first non-flag token that is NOT a value-taking
    // flag's argument (so `--planned-by PLAN-X REAL-1` resolves the code to REAL-1).
    const valueFlagSet = new Set(VALUE_FLAGS)
    const valueIdx = new Set()
    for (let i = 1; i < args.length; i++) { if (valueFlagSet.has(args[i])) valueIdx.add(i + 1) }
    let code
    for (let i = 1; i < args.length; i++) {
      if (!args[i].startsWith('-') && !valueIdx.has(i)) { code = args[i]; break }
    }
    const description = flagVal('--description')
    const phase = flagVal('--phase')
    if (!code || !description || !phase) {
      console.error('Usage: compose roadmap add <CODE> --description "..." --phase "..." \\')
      console.error('         [--status PLANNED] [--complexity S|M|L|XL] [--profile <JSON>] \\')
      console.error('         [--triage-timestamp <ISO>] [--planned-by <CODE>] [--impact low|medium|high]')
      console.error('')
      console.error('Writes feature.json via the canonical writer and regenerates ROADMAP.md.')
      process.exit(1)
    }
    const entry = { code, description, phase, status: flagVal('--status') ?? 'PLANNED' }
    const complexity = flagVal('--complexity'); if (complexity) entry.complexity = complexity
    const plannedBy = flagVal('--planned-by'); if (plannedBy) entry.plannedBy = plannedBy
    // --planned-by present but valueless must NOT silently fall through to the
    // non-handshake path (it would write a non-build-ready feature).
    if (args.includes('--planned-by') && !plannedBy) {
      console.error('--planned-by requires a value (the originating plan session code)')
      process.exit(1)
    }
    const impact = flagVal('--impact'); if (impact) entry.impact = impact
    const profileRaw = flagVal('--profile')
    if (profileRaw) {
      let parsed
      try { parsed = JSON.parse(profileRaw) }
      catch (e) { console.error(`--profile must be valid JSON: ${e.message}`); process.exit(1) }
      // A build-ready triage profile must carry the four needs_* booleans build uses
      // to gate skippable phases — otherwise build skips fresh triage on a cache with
      // no gating fields (COMP-ROADMAP-PLAN; profile contract in lib/triage.js).
      const NEEDS = ['needs_prd', 'needs_architecture', 'needs_verification', 'needs_report']
      const missing = NEEDS.filter((k) => typeof parsed?.[k] !== 'boolean')
      if (missing.length) {
        console.error(`--profile must include boolean fields: ${missing.join(', ')} (build triage gating)`)
        process.exit(1)
      }
      entry.profile = parsed
    }
    // A plan handshake (--planned-by) must be FULLY build-ready or build won't consume
    // it as one: profile + complexity + PLANNED status + an existing design.md (build
    // ratifies it). Enforce the whole contract here (build reuses cached triage only
    // when feature.profile exists and the cache is fresh — lib/build.js, lib/triage.js).
    let designMtime = 0
    if (plannedBy) {
      if (!entry.profile) {
        console.error('--planned-by requires --profile (a build-ready plan handshake must carry the triage profile)')
        process.exit(1)
      }
      if (!entry.complexity) {
        console.error('--planned-by requires --complexity (S|M|L|XL) for a build-ready handshake')
        process.exit(1)
      }
      if (entry.status !== 'PLANNED') {
        console.error(`--planned-by must be PLANNED (got ${entry.status}) — a plan handshake produces a build-ready PLANNED feature`)
        process.exit(1)
      }
      const { resolveFeaturesPath } = await import('../lib/project-paths.js')
      // alias the fs import — statSync is re-bound later in this roadmap block
      const { statSync: statFile } = await import('fs')
      const designPath = join(resolveFeaturesPath(cwd), code, 'design.md')
      if (!existsSync(designPath)) {
        console.error(`--planned-by: ${code}/design.md not found (${designPath}). Write the plan-approved design.md BEFORE creating the feature — build ratifies it.`)
        process.exit(1)
      }
      designMtime = statFile(designPath).mtime.getTime()
    }
    // triageTimestamp: explicit (validated, and for a handshake not older than design.md
    // or build re-triages), else default to now for a plan handshake.
    const ts = flagVal('--triage-timestamp')
    if (ts) {
      const tsMs = new Date(ts).getTime()
      if (Number.isNaN(tsMs)) {
        console.error(`--triage-timestamp must be a valid ISO 8601 date (got "${ts}")`)
        process.exit(1)
      }
      if (plannedBy && tsMs < designMtime) {
        console.error('--triage-timestamp is older than design.md — build would re-triage. Omit it to stamp now, or pass a time at/after the design write.')
        process.exit(1)
      }
      entry.triageTimestamp = ts
    } else if (plannedBy) {
      // Stamp now, but never older than design.md (guards a future-dated design.md /
      // clock skew, which would otherwise read as stale and force a re-triage).
      entry.triageTimestamp = new Date(Math.max(Date.now(), designMtime)).toISOString()
    }
    try {
      const r = await addRoadmapEntry(cwd, entry)
      console.log(`Wrote ${r.code} (${entry.status}) and regenerated ROADMAP.md`)
    } catch (e) {
      console.error(`roadmap add failed: ${e.message}`)
      process.exit(1)
    }
    process.exit(0)
  }

  // SM-ROADMAP-RECORDS-1: narrative (section-style) roadmap reader, records writer and converter.
  //   compose roadmap read [--json <out>] [--plan] [--limit n]          read-only counts with method, step-2 orphan plan
  //   compose roadmap file <CODE> --title "..." [--status S] [--priority P] [--severity S] [--target T] [--kind K]
  //       [--lane L] [--depends A,B] [--blocks C] [--body-file f] [--came-from U] [--source "..."] [--phase "<## heading>"] [--dry-run]
  //       --phase: an existing phase heading; without it the entry goes under "Unsorted / filed", created once
  //   compose roadmap rephase --from "<phase>" [--to "<phase>"] [--start <CODE>] [--write]
  //       repair entries recorded under the wrong phase: one heading added, phase set in their feature.json; dry run unless --write
  //   compose roadmap set-status <CODE> <STATUS> [--note "..."] [--dry-run]   exit 2 on drift (nothing written)
  //       ordinary projects (ROADMAP.md generated from the records): the same change through lib/feature-writer.js, no --dry-run
  //       COMPLETE needs `compose record-completion`, except in a narrative (hand-written) roadmap, where set-status takes it
  //   compose roadmap complete <CODE> --commit <repository>=<sha> [--commit ...] --owner-said "<quote>" [--by <who>] [--dry-run] [--no-fetch]
  //       enrolled workspaces: historical completion on landed commits, approval and repositories from the host binding
  //   compose roadmap drift                                              every feature.json against its section
  //   compose roadmap mirror-backfill                                    queue every feature record not yet mirrored to SmartMemory (no network, idempotent)
  //   compose roadmap narrative-convert [--write] [--out <dir>] [--codes A,B] [--limit N] [--status-source narrative|record] [--leftovers <out.json>] [--roadmap-rel docs/ROADMAP.md] [--fill-descriptions [--samples N] [--list-left]]
  //       --fill-descriptions: set description from the title (else the first prose sentence) on records whose description is empty or the bare code; never another field
  //       additive records for open entries (feature.json, notes.md for a new folder); ROADMAP.md is only read
  // Paths: --roadmap <ROADMAP.md> and --features <dir> override the workspace's paths.roadmap / paths.features. set-status takes both or neither.
  if (['read', 'file', 'rephase', 'set-status', 'complete', 'drift', 'narrative-convert', 'mirror-backfill'].includes(subcmd)) {
    const val = (f) => { const i = args.indexOf(f); return i >= 0 && args[i + 1] !== undefined ? args[i + 1] : null }
    if (subcmd === 'set-status') {
      const { pathOptionFault } = await import('../lib/roadmap-status-cli.js')
      const fault = pathOptionFault(args)
      if (fault) { console.error(`compose roadmap set-status: ${fault}. Nothing was changed`); process.exit(1) }
    }
    const { resolveRoadmapPath, loadFeaturesDir } = await import('../lib/project-paths.js')
    const { featuresBase } = await import('../lib/feature-json.js')
    const { isNarrativeOwned } = await import('../lib/roadmap-config.js')
    const { resolve: presolve, relative: prel, dirname: pdir } = await import('node:path')
    const explicit = val('--roadmap')
    let cwd
    if (subcmd === 'mirror-backfill' && !explicit) {
      // COMP-ROADMAP-SM-MIRROR-FU-1: no flags and an ambiguous workspace prints the flags to pass, never a bare error.
      try { cwd = resolveCwdWithWorkspace(args).root } catch { cwd = null }
      if (!cwd) { console.error('compose roadmap mirror-backfill: cannot resolve the workspace here. Pass: compose roadmap mirror-backfill --roadmap <path/to/ROADMAP.md> --features <path/to/features> (or --workspace <id>)'); process.exit(1) }
    } else {
      cwd = explicit && val('--features') ? process.cwd() : resolveCwdWithWorkspace(args).root
    }
    const roadmapPath = presolve(explicit ?? resolveRoadmapPath(cwd))
    const featuresDir = presolve(val('--features') ?? featuresBase(cwd, loadFeaturesDir(cwd)))
    if (subcmd === 'complete') {
      const { enrolledComplete } = await import('../lib/roadmap-enrolled-cli.js')
      try {
        const result = enrolledComplete(args, roadmapPath, featuresDir)
        await new Promise(done => process.stdout.write(JSON.stringify(result, null, 2) + '\n', done))
        process.exit(0)
      } catch (error) {
        console.error('Roadmap complete failed: ' + error.message)
        process.exit(1)
      }
    }
    if (subcmd === 'file' || subcmd === 'set-status') {
      const { enrolledCommand } = await import('../lib/roadmap-enrolled-cli.js')
      let result
      try { result = enrolledCommand(args, roadmapPath, featuresDir) } catch (error) {
        console.error('Roadmap ' + subcmd + ' failed: ' + error.message)
        process.exit(1)
      }
      if (result) {
        await new Promise(done => process.stdout.write(JSON.stringify(result, null, 2) + '\n', done))
        process.exit(0)
      }
    }
    if (!existsSync(roadmapPath)) { console.error(`No roadmap at ${roadmapPath}`); process.exit(1) }
    const lead = args[1] && !args[1].startsWith('--') ? args[1] : null
    if (subcmd === 'read') {
      const { readNarrativeRoadmap, orphanPlan, readSummaryLines } = await import('../lib/roadmap-narrative-read.js')
      const read = readNarrativeRoadmap(readDocument(roadmapPath))
      const plan = orphanPlan(read, featuresDir)
      for (const l of readSummaryLines(read, plan)) console.log(l)
      if (args.includes('--plan')) {
        const n = Number(val('--limit') ?? 25)
        console.log(`step-2 dry run (open orphans, largest first, top ${n} of ${plan.orphans.length}):`)
        for (const o of plan.orphans.slice(0, n)) console.log(`  ${o.code}  ${o.status}  ${o.size} B  ${o.form} ROADMAP.md:${o.line}`)
      }
      if (val('--json')) writeFileSync(val('--json'), JSON.stringify({ source: roadmapPath, ...read, plan }, null, 1) + '\n')
      const empty = read.counts.sections + read.counts.listEntries === 0 && read.counts.bytes > 0
      if (empty) console.error('roadmap read: 0 entries in a non-empty roadmap')
      process.exit(empty ? 1 : 0)
    }
    if (subcmd === 'narrative-convert') {
      const { convertNarrative, convertSummaryLines } = await import('../lib/roadmap-narrative-convert.js')
      const { statusSource: wsStatusSource } = await import('../lib/roadmap-config.js')
      let docsSha = 'unknown'
      try { docsSha = gitText(['-C', pdir(roadmapPath), 'rev-parse', 'HEAD'], { encoding: 'utf8' }).trim() } catch { /* unknown, warned by the converter */ }
      const res = convertNarrative({ roadmapPath, featuresDir, roadmapRel: val('--roadmap-rel') ?? (prel(pdir(pdir(featuresDir)), roadmapPath) || 'ROADMAP.md'), write: args.includes('--write'),
        statusSource: val('--status-source') ?? wsStatusSource(cwd), docsSha, outDir: val('--out') ? presolve(val('--out')) : undefined,
        codes: val('--codes') ? val('--codes').split(',').map((s) => s.trim()).filter(Boolean) : undefined, limit: val('--limit') ? Number(val('--limit')) : undefined,
        fillDescriptions: args.includes('--fill-descriptions') })
      for (const l of convertSummaryLines(res)) console.log(l)
      if (args.includes('--fill-descriptions') && val('--samples')) for (const f of res.filled.slice(0, Number(val('--samples')))) console.log(`  fill ${f.code}: ${JSON.stringify(f.to)}`)
      if (args.includes('--fill-descriptions') && args.includes('--list-left')) for (const f of res.fillLeft) console.log(`  left ${f.code}: ${f.why}`)
      const out = val('--leftovers')
      if (out) { writeFileSync(out, JSON.stringify({ source: roadmapPath, method: res.method, leftovers: res.leftovers }, null, 1) + '\n'); console.log(`leftovers: ${out}`) }
      process.exit(0)
    }
    if (subcmd === 'mirror-backfill') {
      // COMP-ROADMAP-SM-MIRROR-1: queue only; the API server's drainer sends (it alone holds the key).
      const { backfillFeatures } = await import('../lib/records-sm-mirror.js')
      const { mirrorRootForRoadmap } = await import('../lib/records-sm-mirror.js')
      const mroot = mirrorRootForRoadmap(roadmapPath)
      const b = mroot ? backfillFeatures(mroot, featuresDir) : { enabled: false, queued: 0, already_sent: 0, already_queued: 0, records: 0 }
      console.log(b.enabled
        ? `mirror backfill (features): ${b.queued} queued, ${b.already_queued} already queued, ${b.already_sent} already sent (${b.records} feature records)`
        : `mirror off: nothing queued (${b.records} feature records)`)
      process.exit(0)
    }
    // With both paths given, the project that generates this roadmap (if any) decides how it is written, not the caller.
    let generatedRoot = null
    if (explicit && ['file', 'rephase', 'set-status'].includes(subcmd)) {
      const { generatedRootFor } = await import('../lib/roadmap-generated-entry.js')
      try { generatedRoot = generatedRootFor(roadmapPath, featuresDir) } catch (error) {
        console.error(`compose roadmap ${subcmd}: ${error.message}`)
        process.exit(1)
      }
    }
    const ordinaryRoot = explicit ? generatedRoot : (isNarrativeOwned(cwd) ? null : cwd)
    if (subcmd === 'set-status' && ordinaryRoot) {
      const { setOrdinaryStatus } = await import('../lib/roadmap-status-cli.js')
      process.exit(await setOrdinaryStatus(ordinaryRoot, args.slice(1)))
    }
    if (ordinaryRoot && (subcmd === 'rephase' || (subcmd === 'file' && !explicit))) {
      console.error(`compose roadmap ${subcmd}: this workspace's roadmap is not narrative-owned; use \`compose roadmap add\``)
      process.exit(1)
    }
    const { fileNarrativeEntry, setNarrativeStatus, narrativeDrift, NarrativeWriteRefused } = await import('../lib/roadmap-narrative-write.js')
    try {
      for (const f of ['--phase', '--from', '--to', '--start']) {
        if (args.includes(f) && (!val(f)?.trim() || val(f).startsWith('--'))) { console.error(`compose roadmap ${subcmd}: ${f} needs a value`); process.exit(1) }
      }
      if (subcmd === 'rephase') {
        const { rephaseEntries } = await import('../lib/roadmap-rephase.js')
        const write = args.includes('--write') && !args.includes('--dry-run')
        const r = rephaseEntries({ roadmapPath, featuresDir, from: val('--from'), to: val('--to') ?? undefined, start: val('--start') ?? undefined,
          write, mirrorRoot: write ? (await import('../lib/records-sm-mirror.js')).mirrorRootForRoadmap(roadmapPath) : null })
        console.log(`${r.wrote ? 'rephased' : 'would rephase'} ${r.changed.length} of ${r.total} feature.json files; ROADMAP.md: ${r.headingChanged ? `one heading at line ${r.line}` : 'no change'}; ids and statuses unchanged`)
        for (const l of r.left) console.log(`  left ${l.code}: ${l.why}`)
      } else if (subcmd === 'file') {
        if (!lead) { console.error('usage: compose roadmap file <CODE> --title "..." [--status S] [--priority P] ...'); process.exit(1) }
        const list = (f) => (val(f) ? val(f).split(',').map((s) => s.trim()).filter(Boolean) : [])
        const mirrorRoot = args.includes('--dry-run') ? null : (await import('../lib/records-sm-mirror.js')).mirrorRootForRoadmap(roadmapPath)
        // A generated roadmap is rendered from every record, so it waits for a status change that is under way.
        if (generatedRoot && !args.includes('--dry-run')) (await import('../lib/status-lock.js')).holdStatusLockUntilExit(generatedRoot)
        const r = fileNarrativeEntry({ roadmapPath, featuresDir, code: lead, title: val('--title') ?? '', status: val('--status') ?? 'PLANNED',
          priority: val('--priority') ?? '', severity: val('--severity') ?? '', target: val('--target') ?? '', kind: val('--kind') ?? '',
          lane: val('--lane') ?? '', dependsOn: list('--depends'), blocks: list('--blocks'),
          body: val('--body-file') ? readFileSync(val('--body-file'), 'utf-8') : '', cameFrom: val('--came-from') ?? '', source: val('--source') ?? '', phase: val('--phase') ?? '',
          dryRun: args.includes('--dry-run'), mirrorRoot })
        console.log(`${r.dryRun ? 'would file' : 'filed'} ${r.code}: ${r.featureJson} and ROADMAP.md:${r.line} under "${r.phase}" (${r.generated ? 'with its row, ROADMAP.md rendered from the records' : `+${r.addedBytes} bytes, nothing else changed`})`)
        if (r.dryRun) process.stdout.write(r.section)
      } else if (subcmd === 'set-status') {
        const to = args[2] && !args[2].startsWith('--') ? args[2] : null
        if (!lead || !to) { console.error((await import('../lib/roadmap-status-cli.js')).USAGE); process.exit(1) }
        const r = setNarrativeStatus({ roadmapPath, featuresDir, code: lead, status: to, note: val('--note') ?? '', dryRun: args.includes('--dry-run'), mirrorRoot: args.includes('--dry-run') ? null : (await import('../lib/records-sm-mirror.js')).mirrorRootForRoadmap(roadmapPath) })
        console.log(`${r.dryRun ? 'would set' : 'set'} ${r.code} ${r.from} -> ${r.to}: feature.json and ROADMAP.md:${r.line}`)
      } else {
        const d = narrativeDrift({ roadmapPath, featuresDir })
        for (const x of d.drift) console.log(`DRIFT ${x.code} ${x.kind}${x.line ? ` ROADMAP.md:${x.line}` : ''} roadmap=${x.roadmap ?? '-'} record=${x.record}${x.managed ? ' (filed by tool)' : ''}`)
        console.log(`drift: ${d.drift.length} of ${d.checked} feature.json files (method: each feature.json status against the first section of its code, else its list entry)`)
        process.exit(d.drift.length ? 2 : 0)
      }
    } catch (err) {
      if (err instanceof NarrativeWriteRefused || err.refused || err.code === 'ROADMAP_RECORD_UNREADABLE') { console.error(`refused (${err.code}): ${err.message}`); process.exit(err.code === 'drift' ? 2 : 1) }
      throw err
    }
    process.exit(0)
  }

  // compose roadmap convert --dry-run --out <file> — parse a section-style
  // ROADMAP.md into records + a plain report. Changes no roadmap/feature file.
  if (subcmd === 'convert') {
    if (!args.includes('--dry-run')) {
      console.error('compose roadmap convert: only --dry-run is supported (no roadmap file is changed)')
      process.exit(1)
    }
    const oi = args.indexOf('--out')
    const out = oi >= 0 ? args[oi + 1] : null
    if (!out) {
      console.error('usage: compose roadmap convert --dry-run --out <file.json> [--roadmap <ROADMAP.md>]')
      process.exit(1)
    }
    const ri = args.indexOf('--roadmap')
    const { convertDryRun } = await import('../lib/roadmap-convert.js')
    const { resolveRoadmapPath } = await import('../lib/project-paths.js')
    const { root: cwd } = resolveCwdWithWorkspace(args)
    const rp = ri >= 0 ? args[ri + 1] : resolveRoadmapPath(cwd)
    const { json, report } = convertDryRun(rp)
    const reportPath = out.replace(/\.json$/, '') + '.report.md'
    writeFileSync(out, JSON.stringify(json, null, 2) + '\n')
    writeFileSync(reportPath, report)
    console.log(`parsed=${json.parsed} rejected=${json.rejected}\njson: ${out}\nreport: ${reportPath}`)
    process.exit(0)
  }

  // compose roadmap archive [--roadmap p] [--archive-dir d] [--date YYYY-MM-DD] [--dry-run]
  // Moves COMPLETE/SUPERSEDED/KILLED entries to docs/archive and regenerates the records file.
  if (subcmd === 'archive') {
    const val = (f) => { const i = args.indexOf(f); return i >= 0 ? args[i + 1] : null }
    const { runArchive } = await import('../lib/roadmap-archive.js')
    const { resolveRoadmapPath } = await import('../lib/project-paths.js')
    const { dirname, join: pjoin } = await import('node:path')
    const rp = val('--roadmap') ?? resolveRoadmapPath(resolveCwdWithWorkspace(args).root)
    const dir = val('--archive-dir') ?? pjoin(dirname(rp), 'archive')
    const date = val('--date') ?? localDay()
    const res = runArchive({ roadmapPath: rp, archiveDir: dir, date, dryRun: args.includes('--dry-run'), from: val('--from') ?? 'archive pass' })
    const s = res.summary
    console.log(`moved=${s.moved} by status: ${Object.entries(s.movedByStatus).map(([k, v]) => `${k} ${v}`).join(', ') || 'none'}`)
    console.log(`pointer stubs removed=${s.stubsRemoved}; stayed (closed, open child)=${s.kept.length}`)
    if (s.closedTableRows) console.log(`Closed table rows left in place: ${s.closedTableRows}. This command archives entries under their own headings only.`)
    for (const row of s.held) console.log('  stays: ' + row.code + ' line ' + row.line + '. ' + row.reason)
    for (const k of s.kept) console.log(`  stays: ${k.code} ${k.status} line ${k.line} children: ${k.children.join(', ')}`)
    console.log(`roadmap lines before=${s.linesBefore} after=${s.linesAfter}`)
    if (!res.written) { console.log(res.rec ? `nothing to move; records regenerated: records=${res.rec.records} rejects=${res.rec.rejects} pointers=${res.rec.pointers}` : 'dry run, nothing written'); process.exit(0) }
    console.log(`archive: ${s.file}`)
    console.log(`records: ${res.rec.path} records=${res.rec.records} rejects=${res.rec.rejects} pointers=${res.rec.pointers}`)
    console.log(`rejects by reason: ${JSON.stringify(res.rec.byReason)}`)
    console.log(`no-loss: ${res.proof.line}`)
    process.exit(res.proof.ok ? 0 : 1)
  }

  // compose roadmap archive-check [--roadmap p] [--archive-dir d] [--baseline file] [--write-baseline file]
  // Refuses: heading with a status line but no id, id heading with no status line, unknown status,
  // an id duplicated inside the roadmap or across roadmap + archive. Exit 1 on any finding not in the baseline.
  if (subcmd === 'archive-check') {
    const val = (f) => { const i = args.indexOf(f); return i >= 0 ? args[i + 1] : null }
    const { checkRoadmap } = await import('../lib/roadmap-archive.js')
    const { resolveRoadmapPath } = await import('../lib/project-paths.js')
    const { dirname, join: pjoin } = await import('node:path')
    const rp = val('--roadmap') ?? resolveRoadmapPath(resolveCwdWithWorkspace(args).root)
    const dir = val('--archive-dir') ?? pjoin(dirname(rp), 'archive')
    const findings = checkRoadmap({ roadmapPath: rp, archiveDir: dir })
    const key = (f) => `${f.reason}|${f.heading}`
    if (val('--write-baseline')) { writeFileSync(val('--write-baseline'), JSON.stringify(findings.map(key).sort(), null, 1) + '\n'); console.log(`baseline written: ${findings.length} findings`) ; process.exit(0) }
    const base = new Set(val('--baseline') ? JSON.parse(readFileSync(val('--baseline'), 'utf-8')) : [])
    const fresh = findings.filter((f) => !base.has(key(f)))
    for (const f of fresh) console.log(`${f.file}:${f.line}: ${f.reason}: ${f.heading}`)
    console.log(`archive-check: ${findings.length} findings, ${findings.length - fresh.length} in baseline, ${fresh.length} refused`)
    process.exit(fresh.length ? 1 : 0)
  }

  // compose roadmap map [--records f] [--block id | --feature id] [--flag name] [--limit n] [--json]
  // COMP-ROADMAP-MAP-READ-1: read the roadmap records as a map. No args: the block-level print.
  // --block: one block and its features; --feature: one feature and its tasks (same node shape). Read-only.
  if (subcmd === 'map') {
    const val = (f) => { const i = args.indexOf(f); return i >= 0 ? args[i + 1] : null }
    const { readToolMap } = await import('../server/roadmap-map-tools.js')
    const records = val('--records')
    if (args.includes('--records') && !records) throw Error('Missing --records file')
    const root = records ? process.cwd() : resolveCwdWithWorkspace(args).root
    const block = val('--block'), feature = val('--feature'), flag = val('--flag')
    const limit = val('--limit') != null ? Number(val('--limit')) : undefined
    for (const name of ['--revision','--offset','--limit','--block','--feature','--flag']) {
      if (args.includes(name) && (!val(name) || val(name).startsWith('--'))) throw Error('Missing value for ' + name)
    }
    const offset = Number(val('--offset') ?? 0)
    const revision = val('--revision') ?? undefined
    const { print, ...result } = readToolMap(root, { records, block, feature, flag, limit, offset, revision })
    if (!block && !feature && !flag && !offset && limit == null && !args.includes('--json')) process.stdout.write(print)
    else console.log(JSON.stringify(result, null, 1))
    process.exit(0)
  }

  // compose roadmap migrate — extract ROADMAP.md entries into feature.json files
  if (subcmd === 'migrate') {
    const { migrateRoadmap } = await import('../lib/migrate-roadmap.js')
    const { loadExternalPrefixes } = await import('../lib/project-paths.js')
    const { root: cwd } = resolveCwdWithWorkspace(args)
    const dryRun = args.includes('--dry-run')
    const overwrite = args.includes('--overwrite')
    const externalPrefixes = loadExternalPrefixes(cwd)
    let result
    try {
      result = migrateRoadmap(cwd, { dryRun, overwrite, externalPrefixes })
    } catch (err) {
      if (err?.code === 'ROADMAP_NO_FEATURES') { console.error(err.message); process.exit(1) }
      throw err
    }
    if (!dryRun) {
      console.log(`Created: ${result.created.length} feature.json files`)
      if (result.created.length > 0) console.log(`  ${result.created.join(', ')}`)
      console.log(`Updated: ${result.updated.length}`)
      if (result.updated.length > 0) console.log(`  ${result.updated.join(', ')}`)
      console.log(`Skipped: ${result.skipped.length} (already exist, use --overwrite to replace)`)
      if (result.skipped.length > 0) console.log(`  ${result.skipped.join(', ')}`)
      const ext = result.skippedExternal ?? []
      console.log(`Skipped (external, cross-project refs): ${ext.length}`)
      if (ext.length > 0) console.log(`  ${ext.join(', ')}`)
    }
    if (result.unreadable.length > 0) {
      console.error(`Left as they are, because they cannot be read: ${result.unreadable.length}`)
      for (const fault of result.unreadable) console.error(`  ${fault}`)
    }
    process.exit(0)
  }

  // compose roadmap check — verify feature.json ↔ ROADMAP.md consistency
  if (subcmd === 'check') {
    const { listRoadmapFeatures } = await import('../lib/feature-json.js')
    const { checkRoundtrip, describeLossyDiff } = await import('../lib/roadmap-roundtrip.js')
    const { loadExternalPrefixes } = await import('../lib/project-paths.js')
    const { root: cwd } = resolveCwdWithWorkspace(args)
    const roadmapPath = resolveRoadmapPath(cwd)
    if (!existsSync(roadmapPath)) {
      console.error('No ROADMAP.md found. Run: compose roadmap generate')
      process.exit(1)
    }
    // Narrative-owned workspaces (#39): ROADMAP.md is hand-authored, not a render
    // of feature.json — the roundtrip would always report false drift. The file
    // must still EXIST (checked above); we only skip the drift comparison.
    const { isNarrativeOwned } = await import('../lib/roadmap-config.js')
    const { staleRoadmapRows, STALE_ROWS_REPAIR } = await import('../lib/roadmap-stale.js')
    const stale = staleRoadmapRows(cwd)
    const writtenIssues = new Set(stale.filter(issue => ['conflict', 'written'].includes(issue.reason)))
    for (const issue of writtenIssues) {
      if (issue.reason === 'conflict') console.log(`${issue.code}: copies in ROADMAP.md disagree (${issue.statuses.join(', ')}). Check the entries and the record before editing.`)
      else console.log(`${issue.code}: the written entry says ${issue.row}, its record says ${issue.record}. Check the entry and the record.`)
    }
    if (isNarrativeOwned(cwd)) {
      if (writtenIssues.size) process.exit(1)
      console.log('narrative-owned workspace (roadmap.narrative=true) — ROADMAP.md is hand-authored; roundtrip check skipped.')
      process.exit(0)
    }
    const externalPrefixes = loadExternalPrefixes(cwd)
    const rt = checkRoundtrip(readDocument(roadmapPath), listRoadmapFeatures(cwd, resolveFeaturesPath(cwd)), { now: '0000-00-00', externalPrefixes })
    // The roundtrip judges the text the next write would make. The rows as they stand in the file are judged here.
    for (const issue of stale) {
      if (writtenIssues.has(issue)) continue
      const { code, row, record, reason, count, expected } = issue
      if (reason === 'missing') console.log(`${code}: missing from ROADMAP.md (${count} of ${expected} rows).`)
      else if (reason === 'duplicate') console.log(`${code}: appears more than once in ROADMAP.md (${count} rows, expected ${expected}).`)
      else if (reason === 'items') console.log(`${code}: the sub-item statuses differ from the record.`)
      else if (reason === 'heading') console.log(`${code}: the heading says ${row}, its record says ${record}. Edit the heading or update the record.`)
      else if (reason === 'invalid') console.log(`${code}: ${row} is not a status. Its record says ${record}.`)
      else console.log(`${code}: ROADMAP.md says ${row}, its record says ${record}`)
    }
    if (stale.some(issue => issue.reason && issue.reason !== 'heading' && !writtenIssues.has(issue))) {
      console.log('Review the affected rows. To rebuild from the records, preserve any hand edits first and run `compose roadmap generate`.')
    }
    if (stale.some(issue => !issue.reason)) {
      console.log(`\nIf the record is right, run \`${STALE_ROWS_REPAIR}\`. It changes only these status words in ROADMAP.md.`)
      console.log('If ROADMAP.md is right, set the status of the item in Compose.')
    }
    if (rt.fixedPoint && rt.lossless) {
      if (stale.length) process.exit(1)
      console.log('feature.json and ROADMAP.md are in sync (fixed point, lossless).')
      process.exit(0)
    }
    if (!rt.fixedPoint) {
      const d = rt.diffs.find(x => x.kind === 'FIXED_POINT_DIVERGENCE')
      console.log(`NOT A FIXED POINT: ${d?.detail ?? 'ROADMAP.md changes on regen'}`)
    }
    for (const d of rt.diffs.filter(x => x.kind.startsWith('LOSSLESS_'))) {
      console.log(describeLossyDiff(d))
    }
    console.log('\nRun `compose roadmap generate` to regenerate ROADMAP.md from feature.json.')
    process.exit(1)
  }

  // compose roadmap promote-issue — retry-safe Forgejo acceptance, dry-run by default.
  if (subcmd === 'promote-issue') {
    const { promoteIssue } = await import('../lib/xref-promote.js')
    const { root: cwd } = resolveCwdWithWorkspace(args)
    const value = (flag) => {
      const index = args.indexOf(flag)
      return index >= 0 && args[index + 1] && !args[index + 1].startsWith('--') ? args[index + 1] : undefined
    }
    try {
      const issue = value('--issue')
      const res = await promoteIssue(cwd, {
        provider: value('--provider'), repo: value('--repo'),
        issue: /^\d+$/.test(issue ?? '') ? Number(issue) : NaN,
        code: value('--code'), phase: value('--phase'), apply: args.includes('--apply'),
      })
      console.log(JSON.stringify(res, null, 2))
      if (!res.apply) console.log('Dry-run — pass --apply to write these changes.')
      process.exit(res.ok ? 0 : 1)
    } catch (e) {
      if (e.promotion) console.log(JSON.stringify(e.promotion, null, 2))
      console.error(`roadmap promote-issue failed: ${e.message}`)
      process.exit(1)
    }
  }

  // compose roadmap xref-sync — pull-reconcile feature.json external links'
  // expect= to live target state (COMP-ROADMAP-XREF-SYNC v1). Never writes external.
  if (subcmd === 'xref-sync') {
    const { syncExternalRefs } = await import('../lib/xref-sync.js')
    const { root: cwd } = resolveCwdWithWorkspace(args)
    const dryRun = args.includes('--dry-run')
    const res = await syncExternalRefs(cwd, { dryRun })
    const verb = dryRun ? 'would update' : 'updated'
    if (res.synced.length === 0) {
      console.log(`No external-link drift to reconcile (${res.scanned} resolvable link(s) checked, ${res.unchanged} already in sync).`)
    } else {
      console.log(`${dryRun ? 'Would reconcile' : 'Reconciled'} ${res.synced.length} external link(s):`)
      for (const s of res.synced) console.log(`  ${s.code}  ${s.provider} ${s.target}: expect ${s.from} → ${s.to} (${verb})`)
    }
    if (res.skipped.length > 0) {
      console.log(`\nSkipped ${res.skipped.length} unresolved link(s):`)
      for (const s of res.skipped) console.log(`  ${s.code}  ${s.provider} ${s.target}: ${s.reason}`)
    }
    process.exit(0)
  }

  // compose roadmap xref-push — write GitHub trackers to match feature.json
  // expect= declared intent (COMP-ROADMAP-XREF-PUSH v1). Dry-run by default,
  // per-ref push:true opt-in, --apply to mutate. Degrade-skip, never guesses.
  if (subcmd === 'xref-push') {
    const { pushExternalRefs } = await import('../lib/xref-push.js')
    const { root: cwd } = resolveCwdWithWorkspace(args)
    const apply = args.includes('--apply')
    const res = await pushExternalRefs(cwd, { apply })
    const verb = apply ? 'wrote' : 'would write'
    const failed = res.pushed.filter(s => s.errors?.length > 0).length
    if (res.pushed.length === 0) {
      console.log(`No external trackers to push (${res.scanned} push-opted link(s) checked, ${res.unchanged} already in sync).`)
    } else {
      console.log(`${apply ? (failed ? 'Attempted to push' : 'Pushed') : 'Would push'} ${res.pushed.length} external target(s):`)
      for (const s of res.pushed) console.log(`  ${s.code}  ${s.provider} ${s.target}: ${s.summary} (${s.errors?.length ? 'write errors' : verb})`)
    }
    if (res.skipped.length > 0) {
      console.log(`\nSkipped ${res.skipped.length} link(s):`)
      for (const s of res.skipped) console.log(`  ${s.code}  ${s.provider} ${s.target}: ${s.reason}`)
    }
    if (!apply && res.pushed.length > 0) {
      console.log(`\nDry-run — pass --apply to write these changes.`)
    }
    process.exit(failed ? 1 : 0)
  }

  // compose roadmap graph — generate a self-contained dependency-graph HTML
  // from the canonical vision projection (COMP-ROADMAP-GRAPH-2: the vision
  // model is the single source, deterministically seeded from feature.json +
  // deps.yaml; renders through the one shared renderer).
  if (subcmd === 'graph') {
    const { generateRoadmapGraph, checkRoadmapGraph } = await import('../server/roadmap-graph-vision.js')
    let cwd
    const projIdx = args.indexOf('--project')
    if (projIdx !== -1 && args[projIdx + 1]) {
      cwd = resolve(args[projIdx + 1])
    } else {
      cwd = resolveCwdWithWorkspace(args).root
    }
    let out
    const outIdx = args.indexOf('--out')
    if (outIdx !== -1 && args[outIdx + 1]) out = args[outIdx + 1]
    const checkMode = args.includes('--check')
    try {
      if (checkMode) {
        const r = checkRoadmapGraph(cwd, { out })
        for (const w of r.warnings) console.warn(`  warning: ${w}`)
        if (r.matches) {
          console.log(`roadmap-graph up to date (${r.nodeCount} nodes, ${r.edgeCount} edges): ${r.path}`)
          process.exit(0)
        }
        console.error(r.diffSummary)
        process.exit(1)
      }
      const r = generateRoadmapGraph(cwd, { out })
      for (const w of r.warnings) console.warn(`  warning: ${w}`)
      console.log(`Generated ${r.path} — ${r.nodeCount} nodes, ${r.edgeCount} edges` +
        (r.droppedCount ? ` (${r.droppedCount} completed/superseded/killed dropped)` : ''))
      process.exit(0)
    } catch (err) {
      if (err && err.code === 'DANGLING_EDGE') {
        console.error(err.message)
        console.error('\nFix the deps.yaml edge(s) above, or complete/register the missing feature(s).')
        process.exit(1)
      }
      throw err
    }
  }

  // Default: compose roadmap (show status)
  const { planBuildAll } = await import('../lib/build-all-plan.js')
  const { readdirSync, statSync } = await import('fs')

  const SYM = { COMPLETE: '\x1b[32m✓\x1b[0m', PLANNED: '\x1b[90m○\x1b[0m', IN_PROGRESS: '\x1b[33m◐\x1b[0m', PARTIAL: '\x1b[33m◐\x1b[0m', SUPERSEDED: '\x1b[90m✗\x1b[0m', PARKED: '\x1b[90m⏸\x1b[0m' }
  let failed = false

  // A failed source belongs to one project. Keep the other projects visible.
  function showRoadmap(roadmapPath, root) {
    let text, plan
    try {
      text = readDocument(roadmapPath)
      plan = planBuildAll({ cwd: root, roadmapPath })
    } catch {
      failed = true
      console.error(`roadmap: could not read ${basename(root)}. Check ${roadmapPath} and the project's roadmap settings.`)
      return
    }
    const titleMatch = text.match(/^#\s+(.+?)(?:\s+Roadmap)?\s*$/m)
    const label = titleMatch ? titleMatch[1].trim() : basename(root)
    const { entries: allEntries, order, held } = plan
    const named = allEntries.filter(e => !e.code.startsWith('_anon_'))
    if (!named.length) {
      failed = true
      console.error(
        `roadmap: nothing rendered for ${roadmapPath}: no named feature rows were parsed; ` +
        'check that the feature-code column header uses "Feature" or "ID".'
      )
      return
    }
    printRoadmap(label, named)
    printEligible(order, held)
  }

  // Render groups in source order. A numeric block id still needs a readable label.
  function printRoadmap(label, named) {
    // Group by phase
    const phases = new Map()
    for (const entry of named) {
      const phase = /^\d+$/.test(entry.phaseId) ? 'Phase ' + entry.phaseId : entry.phaseId || '(ungrouped)'
      if (!phases.has(phase)) phases.set(phase, [])
      phases.get(phase).push(entry)
    }

    // Counts
    const counts = {}
    for (const e of named) counts[e.status] = (counts[e.status] ?? 0) + 1
    const total = named.length

    console.log(`\n\x1b[1m${label}\x1b[0m  (${total} features)\n`)

    for (const [phase, entries] of phases) {
      const complete = entries.filter(e => e.status === 'COMPLETE').length
      const phaseColor = complete === entries.length ? '\x1b[32m' : entries.some(e => e.status === 'IN_PROGRESS' || e.status === 'PARTIAL') ? '\x1b[33m' : '\x1b[0m'
      const shortPhase = phase.includes(' > ') ? phase.split(' > ').pop() : phase
      console.log(`${phaseColor}${shortPhase}\x1b[0m  (${complete}/${entries.length})`)
      for (const e of entries) {
        const sym = SYM[e.status] ?? '?'
        const desc = e.description.length > 70 ? e.description.slice(0, 67) + '...' : e.description
        console.log(`  ${sym} ${e.code.padEnd(16)} ${desc}`)
      }
      console.log('')
    }

    // Summary bar
    const bar = []
    if (counts.COMPLETE > 0) bar.push(`\x1b[32m${counts.COMPLETE} complete\x1b[0m`)
    if ((counts.IN_PROGRESS ?? 0) + (counts.PARTIAL ?? 0) > 0) bar.push(`\x1b[33m${(counts.IN_PROGRESS ?? 0) + (counts.PARTIAL ?? 0)} in progress\x1b[0m`)
    if (counts.PLANNED > 0) bar.push(`\x1b[90m${counts.PLANNED} planned\x1b[0m`)
    if (counts.SUPERSEDED > 0) bar.push(`\x1b[90m${counts.SUPERSEDED} superseded\x1b[0m`)
    if (counts.PARKED > 0) bar.push(`\x1b[90m${counts.PARKED} parked\x1b[0m`)
    console.log(bar.join('  '))

  }

  // Preview the same eligible work as Build all, without starting a build.
  function printEligible(order, held) {
    if (order.length) {
      console.log('\n\x1b[1mNext up:\x1b[0m')
      for (const { code, title } of order.slice(0, 5)) {
        const short = title.length > 60 ? title.slice(0, 57) + '...' : title
        console.log(`  compose build ${code}${short ? `  — ${short}` : ''}`)
      }
      if (order.length > 5) console.log(`  ... and ${order.length - 5} more`)
    }
    if (held.size) {
      console.log('\nHeld back:')
      for (const [code, { why }] of held) console.log(`  ${code}: ${why}`)
    }
  }

  const { root: cwd } = resolveCwdWithWorkspace(args)
  const roadmapPath = resolveRoadmapPath(cwd)
  let found = existsSync(roadmapPath)
  if (found) showRoadmap(roadmapPath, cwd)
  for (const entry of readdirSync(cwd)) {
    if (entry.startsWith('.')) continue
    const root = join(cwd, entry)
    const path = join(root, 'ROADMAP.md')
    if (!existsSync(path)) continue
    try {
      if (!statSync(root).isDirectory()) continue
    } catch {
      failed = true
      console.error(`roadmap: could not read ${entry}. Check the project folder.`)
      continue
    }
    found = true
    showRoadmap(path, root)
  }
  if (!found) console.error('No ROADMAP.md found in the current directory or any subdirectory.')
  if (!found || failed) process.exit(1)
  console.log('')
  process.exit(0)
}

if (cmd === 'record-completion') {
  // compose record-completion <feature_code> --commit-sha=<full-40-hex> [options]
  //
  // Flags:
  //   --commit-sha=<sha>          required; full 40-char hex SHA (Decision 9)
  //   --tests-pass=<bool>         REQUIRED (true|false) — no default (COMP-COMPLETION-GATE)
  //   --notes=<string>            optional
  //   --files-changed-from-stdin  read newline-separated paths from stdin
  //   --no-status                 set_status: false (don't flip status to COMPLETE)
  //   --force                     force-replace an existing same-(code,sha) record
  //   --idempotency-key=<key>     caller-supplied idempotency key
  //
  // Positional: <feature_code> is the first non-flag argument.

  // Tiny flag parser: handles --key=value, --key value, --no-key
  function parseFlags(rawArgs) {
    const flags = {}
    const positionals = []
    let i = 0
    while (i < rawArgs.length) {
      const a = rawArgs[i]
      if (a.startsWith('--')) {
        const stripped = a.slice(2)
        if (stripped.startsWith('no-')) {
          flags[stripped.slice(3)] = false
          i++
        } else if (stripped.includes('=')) {
          const eq = stripped.indexOf('=')
          flags[stripped.slice(0, eq)] = stripped.slice(eq + 1)
          i++
        } else if (i + 1 < rawArgs.length && !rawArgs[i + 1].startsWith('--')) {
          flags[stripped] = rawArgs[i + 1]
          i += 2
        } else {
          flags[stripped] = true
          i++
        }
      } else {
        positionals.push(a)
        i++
      }
    }
    return { flags, positionals }
  }

  if (args[0] === '--help' || args[0] === '-h') {
    console.log('Usage: compose record-completion <feature_code> --commit-sha=<full-40-hex> [options]')
    console.log('')
    console.log('Options:')
    console.log('  --commit-sha=<sha>          Full 40-char hex SHA (required)')
    console.log('  --tests-pass=<bool>         Whether tests passed — REQUIRED, no default')
    console.log('                              (configure guard.testCommand to attest by running instead)')
    console.log('  --notes=<string>            Optional provenance notes')
    console.log('  --files-changed-from-stdin  Read newline-separated repo-relative paths from stdin')
    console.log('  --no-status                 Do not flip feature status to COMPLETE')
    console.log('  --force                     Replace existing record with same (feature_code, commit_sha)')
    console.log('  --idempotency-key=<key>     Caller-supplied idempotency key')
    process.exit(0)
  }

  const { flags, positionals } = parseFlags(args)
  const featureCode = positionals[0]
  if (!featureCode) {
    console.error('Error: feature_code is required as the first positional argument')
    console.error('Usage: compose record-completion <feature_code> --commit-sha=<sha>')
    process.exit(1)
  }

  const commitSha = flags['commit-sha']
  if (!commitSha) {
    console.error('Error: --commit-sha is required (full 40-char hex SHA)')
    process.exit(1)
  }

  // Parse tests-pass. COMP-COMPLETION-GATE (BREAKING): there is NO default.
  // This used to default to `true`, which meant every completion recorded from
  // the CLI attested a test run the operator may never have made — the record
  // said "tests passed" on the strength of nothing. An attestation nobody made
  // is worse than an absent one, so the flag is now required unless a
  // `guard.testCommand` is configured to attest by running.
  let testsPass
  if (flags['tests-pass'] !== undefined) {
    const tp = flags['tests-pass']
    if (tp === 'false' || tp === false) testsPass = false
    else if (tp === 'true' || tp === true) testsPass = true
    else {
      console.error(`Error: --tests-pass must be true or false, got "${tp}"`)
      process.exit(1)
    }
  }

  // Read files_changed from stdin if flag set
  let filesChanged = []
  if (flags['files-changed-from-stdin'] === true) {
    const { createReadStream } = await import('fs')
    const { createInterface } = await import('readline')
    const rl = createInterface({ input: process.stdin, crlfDelay: Infinity })
    for await (const line of rl) {
      const trimmed = line.trim()
      if (trimmed) filesChanged.push(trimmed)
    }
  }

  const completionArgs = {
    feature_code: featureCode,
    commit_sha: commitSha,
    tests_pass: testsPass,
    files_changed: filesChanged,
  }
  if (flags['notes']) completionArgs.notes = flags['notes']
  if (flags['status'] === false) completionArgs.set_status = false  // --no-status
  if (flags['force'] === true) completionArgs.force = true
  if (flags['idempotency-key']) completionArgs.idempotency_key = flags['idempotency-key']

  const { root: cwd } = resolveCwdWithWorkspace(args)
  const { recordCompletion } = await import('../lib/completion-writer.js')
  try {
    let result
    if (completionArgs.set_status === false) {
      // --no-status records evidence without completing, so it does not drive
      // the guard. tests_pass still has no default; the writer requires a boolean.
      if (testsPass === undefined) {
        console.error(
          'Error: --tests-pass is required (true|false). It no longer defaults to true — ' +
          'a completion record must not attest a test run that was never made.'
        )
        process.exit(1)
      }
      result = await recordCompletion(cwd, completionArgs)
    } else {
      const { completionGate } = await import('../lib/completion-gate.js')
      const gated = await completionGate({
        featureCode:    featureCode,
        commitSha:      commitSha,
        testsPass:      testsPass,
        filesChanged:   filesChanged,
        notes:          flags['notes'] || undefined,
        force:          flags['force'] === true || undefined,
        idempotencyKey: flags['idempotency-key'] || undefined,
        workspaceRoot:  cwd,
        // COMP-VERIFY-FLOW-1: declared user flows report on stderr (stdout stays the JSON result).
        verifyLog:      (line) => console.error(line),
      })
      if (!gated.ok) {
        console.error(`Refused at ${gated.refusedAt}:\n  - ${gated.reasons.join('\n  - ')}`)
        if (gated.refusedAt === 'evidence' && testsPass === undefined) {
          console.error(
            '\nHint: --tests-pass no longer defaults to true. Pass --tests-pass true|false, ' +
            'or configure guard.testCommand in .compose/compose.json so the test run itself attests.'
          )
        }
        process.exit(1)
      }
      result = gated.result
      if (gated.partial) {
        console.warn(
          `Completed, but a projection failed — ` +
          gated.failures.map(f => `${f.step}: ${f.message} (recover: ${f.recover})`).join('; ')
        )
      }
    }
    console.log(JSON.stringify({
      completion_id:  result.completion_id,
      idempotent:     result.idempotent,
      status_changed: result.status_changed,
    }, null, 2))
    process.exit(0)
  } catch (err) {
    let msg = err && err.code ? `[${err.code}]: ${err.message}` : err.message
    if (err && err.cause && typeof err.cause.message === 'string') {
      msg += err.cause.code
        ? `\n  Caused by [${err.cause.code}]: ${err.cause.message}`
        : `\n  Caused by: ${err.cause.message}`
    }
    console.error(msg)
    process.exit(1)
  }
}

if (cmd === 'hooks') {
  // compose hooks {install,uninstall,status}
  const sub = args[0]

  // Tiny flag parser reused here
  function parseHookFlags(rawArgs) {
    const flags = {}
    let i = 0
    while (i < rawArgs.length) {
      const a = rawArgs[i]
      if (a.startsWith('--')) {
        const stripped = a.slice(2)
        if (stripped.includes('=')) {
          const eq = stripped.indexOf('=')
          flags[stripped.slice(0, eq)] = stripped.slice(eq + 1)
          i++
        } else {
          flags[stripped] = true
          i++
        }
      }
      i = i < rawArgs.length && !rawArgs[i].startsWith('--') ? i + 1 : i
    }
    return flags
  }

  // Fix: simpler flag parsing
  const hookFlags = {}
  for (let i = 1; i < args.length; i++) {
    const a = args[i]
    if (a === '--force') hookFlags.force = true
    else if (a.startsWith('--')) {
      const stripped = a.slice(2)
      if (stripped.includes('=')) {
        const eq = stripped.indexOf('=')
        hookFlags[stripped.slice(0, eq)] = stripped.slice(eq + 1)
      } else {
        hookFlags[stripped] = true
      }
    }
  }

  const { readFileSync: rfSync, existsSync: exSync, chmodSync } = await import('fs')
  const { join: pjoin, resolve: presolve } = await import('path')
  const { fileURLToPath: futp } = await import('url')

  const { root: projectRoot } = resolveCwdWithWorkspace(args)
  const gitDir = pjoin(projectRoot, '.git')
  if (!exSync(gitDir)) {
    console.error('Error: not a git repository (no .git directory found)')
    process.exit(1)
  }

  const hooksDir = pjoin(gitDir, 'hooks')
  const { mkdirSync: mSync, rmSync: rmDest, statSync } = await import('fs')
  mSync(hooksDir, { recursive: true })

  // Resolve absolute paths for substitution
  const composeBin = presolve(presolve(futp(import.meta.url), '..'), 'compose.js')
  const composeNode = process.execPath

  // Hook-type table. Each entry knows its template, marker, and destination.
  const HOOK_TYPES = {
    'post-commit': {
      template: pjoin(presolve(futp(import.meta.url), '..'), 'git-hooks', 'post-commit.template'),
      marker:   HOOK_MARKERS['post-commit'],
      dest:     pjoin(hooksDir, 'post-commit'),
    },
    'pre-push': {
      template: pjoin(presolve(futp(import.meta.url), '..'), 'git-hooks', 'pre-push.template'),
      marker:   HOOK_MARKERS['pre-push'],
      dest:     pjoin(hooksDir, 'pre-push'),
    },
  }

  // Determine which hook types this invocation operates on.
  // Flags: --pre-push, --post-commit, or none (default = post-commit, back-compat).
  const selectedTypes = []
  if (hookFlags['pre-push']) selectedTypes.push('pre-push')
  if (hookFlags['post-commit']) selectedTypes.push('post-commit')
  if (selectedTypes.length === 0) selectedTypes.push('post-commit') // default = back-compat

  function installOne(type) {
    const { template: tplPath, marker, dest } = HOOK_TYPES[type]
    let template
    try {
      template = rfSync(tplPath, 'utf-8')
    } catch (err) {
      console.error(`Error: could not read ${type} template: ${err.message}`)
      return 1
    }
    let unreadable = false
    if (statSync(dest, { throwIfNoEntry: false })?.isDirectory()) {
      console.error(`Error: the ${type} hook at ${dest} is a folder, so it was left as it is`)
      console.error('')
      console.error(`Move or rename that folder, then run \`compose hooks install --${type}\` again.`)
      return 1
    }
    if (exSync(dest)) {
      let existing = null
      try { existing = rfSync(dest, 'utf-8') } catch { /* said below */ }
      if (existing === null && !hookFlags.force) {
        console.error(`Error: the ${type} hook at ${dest} cannot be read, so it was left as it is`)
        console.error('')
        console.error(`Make it readable, or run \`compose hooks install --${type} --force\` to replace it.`)
        return 1
      }
      unreadable = existing === null
      const isOurs = existing?.includes(marker)
      if (!isOurs && !hookFlags.force) {
        console.error(`Error: a foreign ${type} hook already exists at ${dest}`)
        console.error('')
        console.error(`Run \`compose hooks install --${type} --force\` to overwrite.`)
        return 1
      }
    }
    // Hook install must pick exactly one workspace. Repo-level hooks bake one ID.
    const wsHint = hookFlags['workspace']
    let wsId
    try {
      wsId = resolveWorkspace({ cwd: projectRoot, workspaceId: wsHint }).id
    } catch (err) {
      dieOnWorkspaceError(err)
    }
    const substituted = template
      .replace(/__COMPOSE_NODE__/g, composeNode)
      .replace(/__COMPOSE_BIN__/g, composeBin)
      .replace(/__COMPOSE_WORKSPACE_ID__/g, wsId)
    try {
      if (unreadable) rmDest(dest)
      replaceFile(dest, substituted, { flush: true })
      chmodSync(dest, 0o755)
    } catch (err) {
      console.error(`Error: could not write the ${type} hook: ${err.message}`)
      return 1
    }
    console.log(`Installed ${type} hook at ${dest}`)
    console.log(`  COMPOSE_NODE=${composeNode}`)
    console.log(`  COMPOSE_BIN=${composeBin}`)
    console.log(`  COMPOSE_WORKSPACE_ID=${wsId}`)
    return 0
  }

  function uninstallOne(type) {
    const { marker, dest } = HOOK_TYPES[type]
    if (!exSync(dest)) {
      console.log(`No ${type} hook installed.`)
      return 0
    }
    const content = rfSync(dest, 'utf-8')
    if (!content.includes(marker)) {
      console.warn(`Warning: ${type} hook exists but does not appear to be a Compose hook (marker not found). Leaving alone.`)
      return 0
    }
    const { rmSync: rmS } = require('fs')
    rmS(dest)
    console.log(`Removed ${type} hook at ${dest}`)
    return 0
  }

  // Resolve the expected workspace id once (identical across hook types).
  // Hook-status detection itself lives in lib/hooks-status.js (shared with the
  // /api/environment-health endpoint); this just supplies the comparison id.
  function resolveExpectedWsId() {
    const wsHint = hookFlags['workspace']
    try {
      return resolveWorkspace(wsHint ? { cwd: projectRoot, workspaceId: wsHint } : { cwd: projectRoot }).id
    } catch { return null /* ignore for status */ }
  }

  if (sub === 'install') {
    let exitCode = 0
    for (const t of selectedTypes) exitCode = installOne(t) || exitCode
    process.exit(exitCode)
  }

  if (sub === 'uninstall') {
    const { rmSync: _rmS } = await import('fs') // ensure fs.rmSync is available
    // uninstallOne calls require('fs') but we're ESM — replace with import-based deletion
    for (const t of selectedTypes) {
      const { marker, dest } = HOOK_TYPES[t]
      if (!exSync(dest)) { console.log(`No ${t} hook installed.`); continue }
      const content = rfSync(dest, 'utf-8')
      if (!content.includes(marker)) {
        console.warn(`Warning: ${t} hook exists but does not appear to be a Compose hook (marker not found). Leaving alone.`)
        continue
      }
      _rmS(dest)
      console.log(`Removed ${t} hook at ${dest}`)
    }
    process.exit(0)
  }

  // status (default)
  if (!sub || sub === 'status') {
    // Status reports on ALL known hook types (selection flags ignored), so users
    // see the full picture. Selection only affects install/uninstall.
    const computed = computeHooksStatus({
      projectRoot,
      expectedWsId: resolveExpectedWsId(),
      composeNode,
      composeBin,
    })
    for (const t of Object.keys(HOOK_TYPES)) {
      for (const line of formatHookStatusLines(t, computed[t], { composeNode, composeBin })) {
        console.log(line)
      }
    }
    process.exit(0)
  }

  console.error(`Unknown hooks subcommand: "${sub}". Use: install | uninstall | status`)
  process.exit(1)
}

if (cmd === 'guard') {
  // compose guard {install,uninstall,status,verify} — COMP-CANON-GUARD S4/S5.
  // Manages the write-time PreToolUse hook registration in .claude/settings.json.
  // Scoped to compose's own checkout (dogfooding): the hook script uses a
  // relative import into lib/, so it only works where .claude/ and lib/ are
  // siblings — this repo. Cross-project install is design Open Question 2.
  const sub = args[0] || 'status'
  const { readFileSync: rfSync, existsSync: exSync, mkdirSync: mkSync } = await import('fs')
  const { join: pjoin } = await import('path')
  const { installGuardHook, uninstallGuardHook, guardHookStatus, HOOK_COMMAND, HOOK_MATCHER } =
    await import('../lib/canon-guard.js')

  const projectRoot = PACKAGE_ROOT
  const claudeDir = pjoin(projectRoot, '.claude')
  const settingsPath = pjoin(claudeDir, 'settings.json')
  const hookScript = pjoin(claudeDir, 'hooks', 'canon-guard.mjs')

  function readSettings() {
    if (!exSync(settingsPath)) return {}
    try {
      return JSON.parse(rfSync(settingsPath, 'utf-8'))
    } catch (e) {
      console.error(`Error: ${settingsPath} is not valid JSON: ${e.message}`)
      process.exit(1)
    }
  }
  function writeSettings(obj) {
    mkSync(claudeDir, { recursive: true })
    replaceFile(settingsPath, JSON.stringify(obj, null, 2) + '\n', { flush: true })
  }

  if (sub === 'init') {
    // Establish the first record baseline (trust-on-first-use). This exists
    // BECAUSE `verify --fix` correctly refuses to stamp records: without a
    // separate, deliberate bootstrap there would be no way to create the very
    // first manifest, and drift detection would report every record as `added`
    // forever. Kept distinct so the one-time act of trusting the current records
    // is explicit and auditable rather than a side effect of a repair flag.
    // Reject unrecognised args rather than silently ignoring them: `init` WRITES
    // a baseline, so a mistyped or unsupported scope flag must never quietly
    // baseline the wrong workspace.
    const initExtra = args.slice(1).filter((a) => a !== '--cwd' && !a.startsWith('--cwd='))
    if (args.slice(1).length > 0) {
      console.error('Usage: compose guard init')
      console.error('`guard init` baselines the workspace it is run IN — cd there instead of passing a scope flag.')
      if (initExtra.length !== args.slice(1).length) {
        console.error('(--cwd is not supported here: it would write the baseline to a different repo than the one you named.)')
      }
      process.exit(1)
    }

    const { root: cwd } = resolveCwdWithWorkspace(args)
    const { computeRecordHashes, initManifestExclusive, manifestPathFor, recordFileSet } =
      await import('../lib/judgment-attest.js')

    // `init` WRITES trust, so be explicit about the destination. The shared
    // resolver honours COMPOSE_TARGET, which can point somewhere other than the
    // shell's cwd — never let that be silent for this command.
    if (resolve(cwd) !== resolve(process.cwd())) {
      console.log(`Baselining resolved workspace: ${cwd}`)
      console.log('(resolved via COMPOSE_TARGET / workspace config, not your current directory)')
    }

    const records = recordFileSet(cwd)
    if (records.length === 0) {
      console.log('No judgment records found — nothing to baseline.')
      process.exit(0)
    }

    // Existence is decided by the FILESYSTEM and the write is exclusive (O_EXCL).
    // A parsed-value check was wrong twice over: a manifest whose contents are
    // literally `null` parses to null and would read as "absent" (overwriting a
    // real baseline), and a check-then-write race let two initializers both pass
    // the check. Re-baselining over an existing manifest is the laundering step,
    // so it must fail on the write itself, not on an advisory look.
    let hashes
    try {
      hashes = computeRecordHashes(cwd)
    } catch (e) {
      if (e?.code === 'JUDGMENT_RECORD_MALFORMED') {
        console.error(`Refusing to baseline: ${e.message}`)
        console.error('A malformed record cannot be trusted as-is — fix or remove it, then re-run.')
        process.exit(1)
      }
      throw e
    }

    try {
      initManifestExclusive(cwd, hashes)
    } catch (e) {
      if (e?.code === 'EEXIST') {
        console.error(`A judgment record baseline already exists: ${manifestPathFor(cwd)}`)
        console.error('`guard init` will not overwrite it — that would launder any raw record edit.')
        console.error('Use `compose guard verify --fix` for projection drift, or the judgment_* tools to change records.')
        process.exit(1)
      }
      throw e
    }

    console.log(`Baselined ${records.length} judgment record${records.length === 1 ? '' : 's'}.`)
    console.log('These records are trusted AS-IS: there is no prior attestation to verify them against.')
    console.log('From here, drift detection reports any careless change that does not go through the judgment tools.')
    console.log(`Commit ${manifestPathFor(cwd)} so the baseline travels with the repo and re-baselining shows up as a reviewable diff.`)
    process.exit(0)
  }

  if (sub === 'verify') {
    const { root: cwd } = resolveCwdWithWorkspace(args)
    const verifyArgs = args.slice(1)
    const fix = verifyArgs.includes('--fix')
    if (verifyArgs.some((arg) => arg !== '--fix') || verifyArgs.filter((arg) => arg === '--fix').length > 1) {
      console.error('Usage: compose guard verify [--fix]')
      process.exit(1)
    }

    const { verifyJudgmentCanon } = await import('../lib/judgment-verify.js')
    const { regenerateProjections } = await import('../lib/judgment-gen.js')
    const { computeRecordHashes, writeManifest } = await import('../lib/judgment-attest.js')

    function formatProjectionFinding(finding) {
      const match = /^(.*) \(([^)]+)\)$/.exec(finding)
      return match ? `${match[1]} [${match[2]}]` : finding
    }

    function printDrift(result) {
      console.error('Judgment canon drift detected:')
      if (result.treeDrift.length > 0) {
        console.error('  Tree drift (records-anchored file set):')
        for (const finding of result.treeDrift) {
          console.error(`    - ${finding.path} [${finding.kind}]`)
        }
      }
      if (result.projectionDrift.length > 0) {
        console.error('  Projection drift (records-anchored):')
        for (const finding of result.projectionDrift) {
          console.error(`    - ${formatProjectionFinding(finding)}`)
        }
      }
      if (result.recordDrift.length > 0) {
        console.error('  Record drift detection (careless changes only):')
        for (const finding of result.recordDrift) {
          console.error(`    - ${finding.path} [${finding.kind}]`)
        }
      }
    }

    let result = await verifyJudgmentCanon(cwd)

    if (fix) {
      const projectionDriftBefore = result.projectionDrift
      if (projectionDriftBefore.length > 0) {
        regenerateProjections(cwd)

        // `--fix` NEVER writes the record manifest. The earlier "refresh it when
        // records already passed" branch was both unnecessary and unsafe:
        // unnecessary because a passing record set already matches the manifest,
        // and unsafe because verifyJudgmentCanon releases the judgment lock when
        // it returns, so a raw edit landing between that verdict and the rewrite
        // would be stamped — laundering a hand-edit through the repair flag,
        // exactly what R1 forbids. Projections are derived and safe to
        // regenerate; records are not, so `--fix` simply does not touch them.
        if (result.recordDrift.length > 0) {
          console.log('Record drift was deliberately not fixed: --fix cannot bless record edits; use the judgment tools to make record changes.')
        }

        result = await verifyJudgmentCanon(cwd)
        const remainingProjectionDrift = new Set(result.projectionDrift)
        const repaired = projectionDriftBefore.filter((finding) => !remainingProjectionDrift.has(finding))
        if (repaired.length > 0) {
          console.log('Fixed projection drift:')
          for (const finding of repaired) {
            console.log(`  - ${formatProjectionFinding(finding)}`)
          }
        }
      } else {
        console.log('No projection drift to fix.')
        if (result.recordDrift.length > 0) {
          console.log('Record drift was deliberately not fixed: --fix cannot bless record edits; use the judgment tools to make record changes.')
        }
      }

      if (result.treeDrift.length > 0) {
        console.log('Tree drift was not fixed: --fix only regenerates derived projections.')
      }
    }

    if (result.ok) {
      console.log('Judgment canon drift detection passed.')
      process.exit(0)
    }

    printDrift(result)
    process.exit(1)
  }

  if (sub === 'install') {
    if (!exSync(hookScript)) {
      console.error(`Error: hook script missing at ${hookScript}`)
      console.error('npm install: reinstall with `npm install @smartmemory/compose@latest` (add `--global` for a global install).')
      console.error('source checkout: update the checkout, or restore the tracked .claude/hooks/canon-guard.mjs file.')
      process.exit(1)
    }
    const { settings, changed } = installGuardHook(readSettings())
    if (changed) {
      writeSettings(settings)
      console.log('Installed canon-guard PreToolUse hook in .claude/settings.json')
    } else {
      console.log('canon-guard hook already installed (current).')
    }
    console.log(`  matcher: ${HOOK_MATCHER}`)
    console.log(`  command: ${HOOK_COMMAND}`)
    process.exit(0)
  }

  if (sub === 'uninstall') {
    const { settings, changed } = uninstallGuardHook(readSettings())
    if (changed) {
      writeSettings(settings)
      console.log('Removed canon-guard hook from .claude/settings.json')
    } else {
      console.log('No canon-guard hook installed.')
    }
    process.exit(0)
  }

  if (!sub || sub === 'status') {
    const st = guardHookStatus(readSettings())
    const scriptState = exSync(hookScript) ? 'present' : 'MISSING'
    if (st.state === 'installed') console.log('canon-guard: installed (current)')
    else if (st.state === 'stale') console.log('canon-guard: installed (stale — re-run `compose guard install`)')
    else console.log('canon-guard: absent — run `compose guard install`')
    console.log(`  hook script: ${scriptState} (${hookScript})`)
    // Derived from the registry, never hardcoded, so registry changes cannot
    // silently desynchronize status output. "Claude-runtime only" is not
    // modesty — Bash and Codex writes never reach this hook (drift detection,
    // not enforcement).
    const { guardedDisplaysFor } = await import('../lib/canon-registry.js')
    for (const pattern of guardedDisplaysFor('hook')) {
      console.log(`  guards: ${pattern} (Write|Edit|NotebookEdit) — Claude-runtime only`)
    }
    // `compose guard status` must keep working outside a workspace (it always
    // has, for the canon-guard hook state above); only the newer `signing:`
    // block needs a resolved workspace, so resolve it tolerantly here instead
    // of going through resolveCwdWithWorkspace -> dieOnWorkspaceError.
    let signingWorkspaceRoot = null
    try {
      const wsId = getWorkspaceFlag(args)
      signingWorkspaceRoot = resolveWorkspace({ workspaceId: wsId === '__COMPOSE_WORKSPACE_ID__' ? null : wsId }).root
    } catch { /* no workspace resolved — signing block is skipped below */ }

    if (!signingWorkspaceRoot) {
      console.log('signing: (no workspace resolved — run inside a compose workspace or pass --workspace)')
      if (args.includes('--prune')) process.exit(1)
      process.exit(0)
    }

    const { pruneGuardGenerations, signingStatusLines } = await import('../lib/guard-cli.js')
    if (args.includes('--prune')) {
      const pruned = await pruneGuardGenerations(signingWorkspaceRoot)
      for (const line of pruned.lines) console.log(line)
      if (pruned.status === 'refused') process.exit(1)
    }
    const signing = await signingStatusLines(signingWorkspaceRoot, { coverage: args.includes('--coverage') })
    for (const line of signing.lines) console.log(line)
    process.exit(0)
  }

  console.error(`Unknown guard subcommand: "${sub}". Use: install | uninstall | status [--prune] [--coverage] | init | verify [--fix] | enrol | sign | descriptors`)
  process.exit(1)
}

if (cmd === 'validate') {
  // compose validate [--scope=feature|project] [--code=CODE] [--block-on=error|warning|info] [--json]
  let scope = 'project'
  let code = null
  let blockOn = 'error'
  let asJson = false
  let externalXref = false
  let doFix = false
  let doApply = false
  let fixClasses = null
  for (let i = 0; i < args.length; i++) {
    const a = args[i]
    if (a === '--help' || a === '-h') {
      console.log(`Usage: compose validate [options]

Options:
  --scope=feature|project     Scope (default: project)
  --code=CODE                 Feature code (required when scope=feature)
  --block-on=LEVEL            Exit non-zero if any finding >= LEVEL (default: error)
                              LEVEL: error | warning | info
  --json                      Emit findings as JSON (default: human-readable)
  --fix                       Reconcile mechanical drift (dry-run: prints a fix plan)
  --apply                     With --fix, write the fixes (default is dry-run)
  --fix-class=CSV             Override the fix class set, e.g.
                              dangling_link,invalid_link_kind,status_fj_vision,
                              partial_age,roadmap_status_rewrite,invalid_link_kind_repair

Exit codes:
  0   no findings >= block-on threshold
  1   findings >= block-on threshold present
  2   usage error (or reconcile refused on a non-local provider)`)
      process.exit(0)
    }
    if (a === '--json') { asJson = true; continue }
    if (a === '--external') { externalXref = true; continue }
    if (a === '--fix') { doFix = true; continue }
    if (a === '--apply') { doApply = true; continue }
    if (a.startsWith('--fix-class=')) { fixClasses = a.slice('--fix-class='.length).split(',').map((s) => s.trim()).filter(Boolean); continue }
    if (a.startsWith('--scope=')) scope = a.slice('--scope='.length)
    else if (a === '--scope') scope = args[++i]
    else if (a.startsWith('--code=')) code = a.slice('--code='.length)
    else if (a === '--code') code = args[++i]
    else if (a.startsWith('--block-on=')) blockOn = a.slice('--block-on='.length)
    else if (a === '--block-on') blockOn = args[++i]
    else if (a === '--workspace' || a.startsWith('--workspace=')) {
      // --workspace is a valid global flag consumed by resolveCwdWithWorkspace(args)
      // below; skip it here so the unknown-flag guard doesn't reject it. Don't
      // consume the next token: a bare `--workspace <id>` leaves <id> as a
      // positional (harmlessly ignored by this loop, parsed by resolveCwdWith-
      // Workspace), so `--workspace --help` still resolves --help correctly.
    }
    else if (a.startsWith('--')) {
      console.error(`Unknown flag: ${a}`)
      process.exit(2)
    }
  }
  if (!['feature', 'project'].includes(scope)) {
    console.error(`Invalid --scope=${scope}; expected feature or project`)
    process.exit(2)
  }
  if (scope === 'feature' && !code) {
    console.error(`--scope=feature requires --code=<CODE>`)
    process.exit(2)
  }
  if (!['error', 'warning', 'info'].includes(blockOn)) {
    console.error(`Invalid --block-on=${blockOn}; expected error, warning, or info`)
    process.exit(2)
  }

  const { validateFeature, validateProject } = await import('../lib/feature-validator.js')
  const { root: valCwd } = resolveCwdWithWorkspace(args)
  let result
  try {
    result = scope === 'feature'
      ? await validateFeature(valCwd, code)
      : await validateProject(valCwd, { external: externalXref })
  } catch (err) {
    if (err.code === 'INVALID_INPUT') {
      console.error(`Error [INVALID_INPUT]: ${err.message}`)
      process.exit(2)
    }
    console.error(`Error: ${err.message}`)
    process.exit(2)
  }

  // --fix: reconcile mechanical drift. Dry-run prints a plan; --apply writes and
  // re-validates so the exit code reflects what's left after the fixes.
  let reconcile = null
  if (doFix) {
    const { reconcileProject } = await import('../lib/feature-reconciler.js')
    reconcile = await reconcileProject(valCwd, {
      apply: doApply,
      classes: fixClasses,
      scope,
      code,
      external: externalXref,
    })
    if (reconcile.refused === 'non_local_provider') {
      console.error('compose validate --fix: reconcile is local-provider only (this workspace uses a remote tracker). No changes made.')
      process.exit(2)
    }
    if (doApply) {
      // Re-validate so findings/exit reflect the post-fix state.
      result = scope === 'feature'
        ? await validateFeature(valCwd, code)
        : await validateProject(valCwd, { external: externalXref })
    }
    if (!asJson) {
      const verb = doApply ? 'applied' : 'would apply'
      const total = reconcile.plan.length
      console.log(`compose validate --fix (${doApply ? 'apply' : 'dry-run'}): ${verb} ${total} fix(es)`)
      for (const e of reconcile.plan) {
        const cls = e.classes.join(',')
        console.log(`  [${cls}] ${e.feature_code}: ${e.action}`)
        console.log(`    before: ${Array.isArray(e.before) ? e.before.join(', ') : e.before}`)
        console.log(`    after:  ${Array.isArray(e.after) ? e.after.join(', ') : e.after}`)
      }
      for (const s of reconcile.skipped_classes || []) {
        console.log(`  (skipped class ${s.class}: ${s.reason})`)
      }
      if (doApply) {
        const failed = (reconcile.applied || []).filter((a) => !a.ok)
        if (failed.length) {
          console.log(`  ${failed.length} fix(es) failed:`)
          for (const f of failed) console.log(`    ${f.feature_code} ${f.action}: ${f.error}`)
        }
        const noops = (reconcile.applied || []).filter((a) => a.ok && a.noop)
        if (noops.length) {
          console.log(`  ${noops.length} fix(es) made no change (refused as unsafe/ambiguous; left for manual review):`)
          for (const n of noops) console.log(`    ${n.feature_code} ${n.action}`)
        }
      }
      console.log('')
    }
  }

  // Threshold: findings at or above this severity block the exit code
  const SEV_RANK = { error: 3, warning: 2, info: 1 }
  const threshold = SEV_RANK[blockOn]
  const blocking = result.findings.filter((f) => SEV_RANK[f.severity] >= threshold)

  if (asJson) {
    console.log(JSON.stringify(reconcile ? { ...result, reconcile } : result, null, 2))
  } else {
    const byKind = {}
    for (const f of result.findings) {
      const sev = f.severity.toUpperCase()
      const tag = `[${sev}] ${f.kind}${f.feature_code ? ' ' + f.feature_code : ''}`
      if (!byKind[tag]) byKind[tag] = []
      byKind[tag].push(f.detail)
    }
    if (result.findings.length === 0) {
      console.log(`compose validate: no findings (scope=${scope}${code ? ' code=' + code : ''})`)
    } else {
      console.log(`compose validate findings (scope=${scope}${code ? ' code=' + code : ''}):`)
      for (const tag of Object.keys(byKind).sort()) {
        console.log(`  ${tag}`)
        for (const detail of byKind[tag]) console.log(`    - ${detail}`)
      }
      console.log(`\n${result.findings.length} finding(s); ${blocking.length} at or above --block-on=${blockOn}`)
    }
  }

  process.exit(blocking.length > 0 ? 1 : 0)
}

if (cmd === 'pipeline') {
  const { runPipelineCli } = await import('../lib/pipeline-cli.js')
  const { root: pipeCwd } = resolveCwdWithWorkspace(args)
  try {
    runPipelineCli(pipeCwd, args)
  } catch (err) {
    console.error(`Error: ${err.message}`)
    process.exit(1)
  }
  process.exit(0)
}

// COMP-MODEL-AB: compose experiment <spec.json> [--prune-workspaces] [--rerun <runId|failed|all>]
if (cmd === 'experiment') {
  const specArg = args[0]
  if (!specArg || specArg.startsWith('-')) {
    console.error('Usage: compose experiment <spec.json> [--prune-workspaces] [--rerun <runId|failed|all>]')
    console.error('')
    console.error('Runs a sandboxed A/B experiment across model configs.')
    console.error('Writes results.json + report.md next to the spec file.')
    console.error('A spec with a budget reuses finished runs on restart; --rerun failed also reruns timeouts,')
    console.error('--rerun all reruns everything, --rerun <runId> reruns one run.')
    process.exit(1)
  }
  const pruneWorkspaces = args.includes('--prune-workspaces')
  // COMP-STAGE-GRADING-12 (B1): --rerun <v> or --rerun=<v>
  let rerun = null
  const rerunIdx = args.findIndex((a) => a === '--rerun' || a.startsWith('--rerun='))
  if (rerunIdx !== -1) {
    rerun = args[rerunIdx].includes('=') ? args[rerunIdx].slice('--rerun='.length) : args[rerunIdx + 1]
    if (!rerun || rerun.startsWith('-')) {
      console.error('Error: --rerun requires failed, all, or a runId')
      process.exit(1)
    }
  }
  const specPath = resolve(specArg)
  if (!existsSync(specPath)) {
    console.error(`Error: spec file not found: ${specPath}`)
    process.exit(1)
  }
  const { runExperiment } = await import('../lib/experiment.js')
  try {
    const result = await runExperiment(specPath, { pruneWorkspaces, ...(rerun ? { rerun } : {}) })
    console.log(`Results: ${result.resultsPath}`)
    console.log(`Report:  ${result.reportPath}`)
    const incompleteRuns = result.runs.filter((run) => run.metrics?.outcome?.completed !== true)
    if (incompleteRuns.length > 0) {
      console.error(
        `Experiment incomplete: ${incompleteRuns.length} of ${result.runs.length} run(s) did not complete.`
      )
      for (const run of incompleteRuns) {
        console.error(`  ${run.runId}: ${run._error || (run.skipped ? `skipped (${run.skipped}, ${run.budget?.stoppedBy})` : 'completed=false')}`)
      }
      process.exit(1)
    }
  } catch (err) {
    console.error(`Error: ${err.message}`)
    process.exit(1)
  }
  process.exit(0)
}

if (cmd === 'build') {
  await emitDriftNudge()
  // Parse --cwd <path> for cross-repo builds
  let agentWorkDir = null
  const cwdIdx = args.indexOf('--cwd')
  if (cwdIdx !== -1) {
    const cwdValue = args[cwdIdx + 1]
    if (!cwdValue || cwdValue.startsWith('-')) {
      console.error('Error: --cwd requires a path argument')
      process.exit(1)
    }
    agentWorkDir = resolve(cwdValue)
  }
  let filteredArgs = args.filter((a, i) => i !== cwdIdx && (cwdIdx === -1 || i !== cwdIdx + 1))
  getWorkspaceFlag(filteredArgs)

  // Extract value-taking build flags before --team counts positional features.
  // --cwd is already removed; leave --template for the explicit team conflict.
  const ceilingIdx = filteredArgs.findIndex(a => a === '--cost-ceiling-usd' || a.startsWith('--cost-ceiling-usd='))
  let costCeilingUsd
  if (ceilingIdx !== -1) {
    const inline = filteredArgs[ceilingIdx].includes('=')
    costCeilingUsd = Number(inline ? filteredArgs[ceilingIdx].split('=')[1] : filteredArgs[ceilingIdx + 1])
    if (!Number.isFinite(costCeilingUsd) || costCeilingUsd <= 0) {
      console.error('--cost-ceiling-usd requires a finite positive USD amount')
      process.exit(1)
    }
    filteredArgs.splice(ceilingIdx, inline ? 1 : 2)
  }

  // --team flag (COMP-TEAMS)
  let teamTemplate = null
  try {
    const teamResult = parseTeamFlag(filteredArgs)
    teamTemplate = teamResult.template
    if (teamTemplate) filteredArgs = teamResult.args
  } catch (err) {
    console.error(`Error: ${err.message}`)
    process.exit(1)
  }

  // --template <name>
  let templateName = null
  const templateIdx = filteredArgs.indexOf('--template')
  if (templateIdx !== -1) {
    const templateValue = filteredArgs[templateIdx + 1]
    if (!templateValue || templateValue.startsWith('-')) {
      console.error('Error: --template requires a name argument')
      process.exit(1)
    }
    // COMP-PIPELINE-QUARANTINE round 3: refuse templates that belong to another
    // command's runner. `compose build` is feature mode, which sends
    // {featureCode, description, implementer_agent, reviewer_agent}; these four
    // specs declare a different runner's envelope (task / projectName+intent /
    // gateCommands), so selecting one here resolves the spec and then fails at
    // plan time with an unhelpful error. Point at the command that can drive it.
    const MODE_BOUND_TEMPLATES = {
      'bug-fix': 'compose fix <bug-code>',
      plan: 'compose plan "<intent>"',
      new: 'compose new',
      gsd: 'compose gsd <feature-code>',
    }
    // Compare the BASENAME: resolveTemplatePath builds `<cwd>/pipelines/<name>.stratum.yaml`
    // via join(), which normalizes away a leading `./`, so `--template ./bug-fix`
    // resolved the same spec while slipping past an exact-string check.
    const templateKey = basename(String(templateValue)).replace(/\.stratum\.ya?ml$/, '')
    if (MODE_BOUND_TEMPLATES[templateKey]) {
      console.error(
        `Error: --template ${templateValue} is not a build template — it belongs to ` +
        `\`${MODE_BOUND_TEMPLATES[templateKey]}\`, which supplies the inputs it declares.`
      )
      process.exit(1)
    }
    templateName = templateValue
  }
  if (teamTemplate && !templateName) {
    templateName = teamTemplate
  }
  let filteredArgs2 = filteredArgs.filter((a, i) => i !== templateIdx && (templateIdx === -1 || i !== templateIdx + 1))

  const featureCodes = filteredArgs2.filter(a => !a.startsWith('-'))
  const featureCode = featureCodes[0]
  const abort = filteredArgs2.includes('--abort')
  const all = filteredArgs2.includes('--all')
  const dryRun = filteredArgs2.includes('--dry-run')
  const skipTriage = filteredArgs2.includes('--skip-triage')
  const resume = filteredArgs2.includes('--resume')
  const fresh = filteredArgs2.includes('--fresh')
  // COMP-BUILD-QUICK: --quick selects the trimmed build-quick pipeline
  // (design → implement → ship). Symmetric to fix mode's Quick path; the real
  // mirror is the existing --template mechanism (fix dispatches template:'bug-fix'),
  // so --quick is sugar for template:'build-quick'. Single-feature only.
  const quick = filteredArgs2.includes('--quick')
  // COMP-CODEX-IMPL: --codex flips the implementer to Codex (Claude reviews). v1 is
  // full-build, single-feature only — mutually exclusive with --quick and batch.
  const codex = filteredArgs2.includes('--codex')
  const nonInteractiveBuild = filteredArgs2.includes('--non-interactive')

  // COMP-MODEL-AB: --implementer=<agentStr> / --reviewer=<agentStr> override the
  // --codex-derived defaults. Format: --implementer=claude::critical (= operator).
  // Mutual exclusion applies when the explicit value conflicts with --codex's implicit
  // assignment; identical values (e.g. --codex --implementer=codex) are allowed.
  const implementerFlagMatch = filteredArgs2.find(a => a.startsWith('--implementer='))
  const implementerArg = implementerFlagMatch ? implementerFlagMatch.slice('--implementer='.length) : null
  const reviewerFlagMatch = filteredArgs2.find(a => a.startsWith('--reviewer='))
  const reviewerArg = reviewerFlagMatch ? reviewerFlagMatch.slice('--reviewer='.length) : null

  // COMP-MODEL-ROUTE: --route-mode=<off|shadow> overrides .compose/compose.json#routing.mode
  // for ONE run. Highest-precedence term; the project setting is what accumulates a corpus
  // across ordinary builds, this is the per-run override and the way to turn it off after a
  // routing refusal without editing config.
  const routeModeFlagMatch = filteredArgs2.find(a => a.startsWith('--route-mode='))
  const routeModeArg = routeModeFlagMatch ? routeModeFlagMatch.slice('--route-mode='.length) : null
  if (routeModeArg !== null && !['off', 'shadow'].includes(routeModeArg)) {
    console.error(`Error: --route-mode must be "off" or "shadow" (got "${routeModeArg}")`)
    process.exit(1)
  }

  if (implementerArg) {
    try { validateAgentString(implementerArg) } catch (err) {
      console.error(`Error: --implementer: ${maskSecrets(err.message)}`)
      process.exit(1)
    }
  }
  if (reviewerArg) {
    try { validateAgentString(reviewerArg) } catch (err) {
      console.error(`Error: --reviewer: ${maskSecrets(err.message)}`)
      process.exit(1)
    }
  }

  const { root: buildCwd } = resolveCwdWithWorkspace(args)

  // Multiple codes: compose build FEAT-1 FEAT-2 FEAT-3
  const isMulti = featureCodes.length > 1
  // Single prefix: compose build STRAT-COMP (no trailing digit). An exact
  // feature on disk always wins over the prefix heuristic — codes like
  // COMP-SEMVER-STRICT have no trailing digit but are single features.
  const isExactFeature = featureCodes.length === 1 && featureCode &&
    existsSync(join(buildCwd, 'docs', 'features', featureCode, 'feature.json'))
  // A Stop takes one exact code, including a product name with no feature folder.
  const isPrefix = !abort && featureCodes.length === 1 && featureCode && !isExactFeature && !/\d$/.test(featureCode)
  const isBatch = all || isPrefix || isMulti

  if (abort && isBatch) {
    console.error('Error: --abort accepts at most one exact code, without --all')
    process.exit(1)
  }
  if (costCeilingUsd !== undefined && isBatch) {
    console.error('--cost-ceiling-usd is single-build only; batch is not supported')
    process.exit(1)
  }
  if (resume && fresh) {
    console.error('--resume and --fresh are mutually exclusive')
    process.exit(1)
  }
  if ((resume || fresh) && isBatch) {
    console.error('Error: --resume/--fresh cannot be combined with --all/prefix/multi (single feature only)')
    process.exit(1)
  }

  // COMP-BUILD-QUICK: --quick is a single-feature shortcut for a specific
  // template, so it conflicts with an explicit --template and with batch builds.
  if (quick && templateName) {
    console.error('Error: --quick and --template are mutually exclusive (--quick selects the build-quick template)')
    process.exit(1)
  }
  if (quick && isBatch) {
    console.error('Error: --quick cannot be combined with --all/prefix/multi (single feature only)')
    process.exit(1)
  }

  // COMP-CODEX-IMPL: v1 scopes --codex to the full build, single feature.
  if (codex && quick) {
    console.error('Error: --codex and --quick are mutually exclusive in v1 (build-quick Codex parity is a follow-up)')
    process.exit(1)
  }
  if (codex && templateName) {
    console.error('Error: --codex and --template are mutually exclusive (--codex parameterizes the build template)')
    process.exit(1)
  }
  if (codex && isBatch) {
    console.error('Error: --codex cannot be combined with --all/prefix/multi (single feature only in v1)')
    process.exit(1)
  }

  // COMP-MODEL-AB: mutual exclusion — conflict only when the explicit value differs
  // from what --codex would set (--codex sets implementer=codex, reviewer=claude).
  if (codex && implementerArg && implementerArg !== 'codex') {
    console.error(`Error: --implementer=${implementerArg} conflicts with --codex (--codex sets implementer=codex); omit --codex or use --implementer=codex`)
    process.exit(1)
  }
  if (codex && reviewerArg && reviewerArg !== 'claude') {
    console.error(`Error: --reviewer=${reviewerArg} conflicts with --codex (--codex sets reviewer=claude); omit --codex or use --reviewer=claude`)
    process.exit(1)
  }

  if (!featureCode && !abort && !all) {
    console.error('Usage: compose build <feature-code> [feature-code...]')
    console.error('       compose build STRAT-COMP          (prefix — builds all matching)')
    console.error('       compose build --all               (builds entire roadmap)')
    console.error('')
    console.error('Options:')
    console.error('  --quick        Trimmed lifecycle (design → implement → ship) for small additive work')
    console.error('  --abort        Abort the active build')
    console.error('  --resume       Resume the active build for <feature-code>')
    console.error('  --fresh        Start a fresh build, discarding stale failed/resumable state')
    console.error('  --cost-ceiling-usd <amount>  Override a configured ceiling (single build; holds still require a human)')
    console.error('  --all          Build all PLANNED features in dependency order')
    console.error('  --dry-run      Print build order without executing (batch builds only)')
    console.error('  --cwd <path>   Agent working directory (for cross-repo features)')
    console.error('  --route-mode <off|shadow>  Override routing observation for this run')
    process.exit(1)
  }

  if (dryRun && !isBatch) {
    console.error('Error: --dry-run is available only for batch builds (--all, multiple codes, or a prefix match)')
    process.exit(1)
  }

  // Auto-init if needed. COMP-BUILD-QUICK: a workspace initialized before the
  // build-quick pipeline existed won't have pipelines/build-quick.stratum.yaml,
  // and there's no bundled preset fallback — so when --quick is requested and
  // that file is absent, treat it as init-needed (runInit re-seeds it) rather
  // than letting runBuild fail later with "Lifecycle spec not found".
  const needsInit =
    !existsSync(join(buildCwd, '.compose', 'compose.json')) ||
    !existsSync(join(buildCwd, 'pipelines', 'build.stratum.yaml')) ||
    (quick && !existsSync(join(buildCwd, 'pipelines', 'build-quick.stratum.yaml')))
  if (needsInit && !dryRun && !abort) {
    console.log('Running compose init...\n')
    // Thread the RESOLVED workspace root into runInit. Without it runInit seeds
    // process.cwd(), which differs from buildCwd when invoked from a subdirectory
    // — the guard checks buildCwd but the seed would land in the wrong dir, so
    // runBuild would still fail with the same missing-spec error (Codex review).
    await runInit(args.filter(a => a.startsWith('--')), buildCwd)
    console.log('')
  }

  if (isBatch && teamTemplate) {
    console.error('Error: --team cannot be used with batch builds (--all, multiple features, or prefix matching)')
    process.exit(1)
  }

  if (isBatch) {
    import('../lib/build-all.js').then(({ runBuildAll }) => {
      const batchOpts = { cwd: buildCwd, dryRun }
      if (agentWorkDir) batchOpts.workingDirectory = agentWorkDir
      if (isMulti) {
        batchOpts.features = featureCodes
      } else if (isPrefix) {
        batchOpts.filter = featureCode
      }
      runBuildAll(batchOpts).then((result) => {
        process.exit(result.failed.length > 0 ? 1 : 0)
      }).catch((err) => {
        console.error(`Build all failed: ${maskSecrets(err.message)}`)
        process.exit(1)
      })
    })
  } else {
    let resumeFlowId = null
    if (resume && !abort && featureCode) {
      const { recordOfFeature } = await import('../lib/build-record.js')
      const active = recordOfFeature(join(buildCwd, '.compose', 'data'), featureCode)
      if (
        !active?.flowId ||
        ['complete', 'aborted', 'killed'].includes(active.status)
      ) {
        console.error(`Nothing to resume for ${featureCode} (no in-progress or failed build found)`)
        process.exit(1)
      }
      resumeFlowId = active.flowId
    }

    import('../lib/build.js').then(async ({ runBuild }) => {
      const singleOpts = { abort, cwd: buildCwd }
      if (agentWorkDir) singleOpts.workingDirectory = agentWorkDir
      if (skipTriage) singleOpts.skipTriage = true
      if (templateName) singleOpts.template = templateName
      if (quick) singleOpts.template = 'build-quick'   // COMP-BUILD-QUICK
      if (codex) singleOpts.codex = true               // COMP-CODEX-IMPL
      if (implementerArg) singleOpts.implementer = implementerArg   // COMP-MODEL-AB
      if (reviewerArg) singleOpts.reviewer = reviewerArg             // COMP-MODEL-AB
      if (resume) singleOpts.resume = true
      if (costCeilingUsd !== undefined) singleOpts.costCeilingUsd = costCeilingUsd
      if (fresh) singleOpts.fresh = true
      if (nonInteractiveBuild) singleOpts.gateOpts = { nonInteractive: true }
      if (resumeFlowId) singleOpts.resumeFlowId = resumeFlowId
      if (routeModeArg !== null) singleOpts.route_mode = routeModeArg
      if (featureCode && !abort && !resumeFlowId) {
        // Picked by hand: it is said what is still open, and it is built. "Build all" holds it (the same rule).
        const { openPrerequisites } = await import('../lib/build-all-plan.js')
        try {
          const open = openPrerequisites({ cwd: buildCwd, code: featureCode })
          const { releaseHolds } = await import('../lib/release-hold.js')
          if (open && !releaseHolds(buildCwd)(featureCode)) console.log(`${featureCode} ${open}. You picked it by hand, so it is built anyway.`)
        } catch (err) { console.warn(`[build] WARNING: whether ${featureCode} waits for another feature could not be read: ${maskSecrets(err.message)}`) }
      }
      runBuild(featureCode, singleOpts).then(async (result) => {
        await pendingTeardown()
        process.exit(result?.ok === false ? 1 : 0)
      }).catch(async (err) => {
        await pendingTeardown()
        console.error(err.buildStopped ? 'The build was stopped.' : `Build failed: ${maskSecrets(err.message)}`)
        // COMP-MODEL-ROUTE: routing observation refuses rather than recording a censored
        // sample (design.md: missing/drifted roots refuse even ordinary-only runs). Without
        // this line the user sees only the refusal text and has no way to know a SETTING
        // caused it, or how to proceed.
        if (typeof err?.code === 'string' && err.code.startsWith('ROUTING_')) {
          console.error('')
          console.error(`Routing observation refused this run (${err.code}).`)
          console.error('It records a shadow corpus and never changes which model runs, but it refuses')
          console.error('rather than store an incomplete sample. To continue without it:')
          console.error('  compose build <feature> --route-mode=off     (this run only)')
          console.error('  or set routing.mode to "off" in .compose/compose.json  (persistently)')
        }
        process.exit(1)
      })
    })
  }
} else if (cmd === 'fix') {
  // compose fix <bug-code> — runs the bug-fix.stratum.yaml pipeline.
  // Thin delegation to runBuild() with template='bug-fix'. The pipeline owns
  // iteration (test step retries=5 + ensure passing==true; retro_check enforces
  // hard-stop at attempt 2 for visual/CSS bugs and flags fix chains).
  let agentWorkDir = null
  const cwdIdx = args.indexOf('--cwd')
  if (cwdIdx !== -1) {
    const cwdValue = args[cwdIdx + 1]
    if (!cwdValue || cwdValue.startsWith('-')) {
      console.error('Error: --cwd requires a path argument')
      process.exit(1)
    }
    agentWorkDir = resolve(cwdValue)
  }
  const filteredArgs = args.filter((a, i) => i !== cwdIdx && (cwdIdx === -1 || i !== cwdIdx + 1))
  getWorkspaceFlag(filteredArgs)
  const bugCodes = filteredArgs.filter(a => !a.startsWith('-'))
  const bugCode = bugCodes[0]
  const abort = filteredArgs.includes('--abort')
  const resume = filteredArgs.includes('--resume')

  if (!bugCode && !abort) {
    console.error('Usage: compose fix <bug-code>')
    console.error('')
    console.error('Runs the bug-fix pipeline (reproduce → diagnose → scope → fix → test → verify → retro → ship).')
    console.error('')
    console.error('Options:')
    console.error('  --abort        Abort the active fix run')
    console.error('  --resume       Resume the active fix run for <bug-code>')
    console.error('  --cwd <path>   Agent working directory (for cross-repo bugs)')
    process.exit(1)
  }

  const { root: fixCwd } = resolveCwdWithWorkspace(args)
  if (!abort && (!existsSync(join(fixCwd, '.compose', 'compose.json')) || !existsSync(join(fixCwd, 'pipelines', 'bug-fix.stratum.yaml')))) {
    console.log('Running compose init...\n')
    // Thread the RESOLVED workspace root, exactly as the build path does. Without
    // it runInit seeds process.cwd(), which differs from fixCwd when `compose fix`
    // is invoked from a subdirectory — the guard checks fixCwd but the seed lands
    // elsewhere, so the run still fails with the same missing-spec error.
    await runInit(args.filter(a => a.startsWith('--')), fixCwd)
    console.log('')
  }

  // COMP-FIX-HARD T4: bug description lives at docs/bugs/<bug-code>/description.md.
  // If absent, scaffold a stub and exit 1 so the user can fill it before retrying.
  let bugDescription = null
  if (!abort && bugCode) {
    const bugDir = join(fixCwd, 'docs', 'bugs', bugCode)
    const descPath = join(bugDir, 'description.md')
    if (!existsSync(descPath)) {
      mkdirSync(bugDir, { recursive: true })
      const scaffold = `# ${bugCode}: <symptom in one sentence>

## Steps to reproduce

1.
2.
3.

## Expected behavior

## Actual behavior

## Environment / Notes
`
      replaceFile(descPath, scaffold, { flush: true })
      console.error(`No description found at docs/bugs/${bugCode}/description.md. Scaffold written. Edit it and re-run 'compose fix ${bugCode}'.`)
      process.exit(1)
    }
    try {
      bugDescription = readDocument(descPath).trim()
    } catch (err) {
      console.error(`Failed to read ${descPath}: ${maskSecrets(err.message)}`)
      process.exit(1)
    }
    if (!bugDescription) {
      console.error(`docs/bugs/${bugCode}/description.md is empty. Edit it and re-run 'compose fix ${bugCode}'.`)
      process.exit(1)
    }
  }

  // COMP-FIX-HARD T8: --resume requires a matching active build for this bug.
  let resumeFlowId = null
  if (resume && !abort && bugCode) {
    const { recordOfFeature } = await import('../lib/build-record.js')
    const active = recordOfFeature(join(fixCwd, '.compose', 'data'), bugCode)
    if (!active?.flowId) {
      console.error(`No active build to resume for ${bugCode}`)
      process.exit(1)
    }
    // Refuse to resume a feature build as a bug build. Mode is best-effort:
    // legacy active-build.json files that predate the mode field have no
    // active.mode, in which case we trust the runBuild-side mode check.
    if (active.mode && active.mode !== 'bug') {
      console.error(`Cannot --resume: active build for ${bugCode} is in ${active.mode} mode, not bug mode.`)
      process.exit(1)
    }
    resumeFlowId = active.flowId
  }

  import('../lib/build.js').then(({ runBuild }) => {
    const opts = { abort, cwd: fixCwd, template: 'bug-fix', mode: 'bug' }
    if (agentWorkDir) opts.workingDirectory = agentWorkDir
    if (bugDescription) opts.description = bugDescription
    if (resumeFlowId) opts.resumeFlowId = resumeFlowId
    runBuild(bugCode, opts).then(async (result) => {
      await pendingTeardown()
      process.exit(result?.ok === false ? 1 : 0)
    }).catch(async (err) => {
      await pendingTeardown()
      console.error(err.buildStopped ? 'The fix was stopped.' : `Fix failed: ${maskSecrets(err.message)}`)
      process.exit(1)
    })
  })
} else if (cmd === 'plan') {
  await emitDriftNudge()
  // compose plan "<intent>" — runs the plan.stratum.yaml product-planning
  // lifecycle (explore_design → plan → ship). Thin delegation to runBuild() with
  // template='plan', mode='plan'. Derives a PLAN-<slug> code from the intent
  // (override with --code). Always passes opts.description so the dead
  // descriptionLoader:'plan' branch never runs (it would read a stray design.md).
  // Emits build-ready docs/features/<code>/{feature.json, design.md} that
  // `compose build <code>` consumes.
  let agentWorkDir = null
  const cwdIdx = args.indexOf('--cwd')
  if (cwdIdx !== -1) {
    const cwdValue = args[cwdIdx + 1]
    if (!cwdValue || cwdValue.startsWith('-')) {
      console.error('Error: --cwd requires a path argument')
      process.exit(1)
    }
    agentWorkDir = resolve(cwdValue)
  }
  const codeIdx = args.indexOf('--code')
  const explicitCode = codeIdx !== -1 ? args[codeIdx + 1] : null
  const abort = args.includes('--abort')
  const resume = args.includes('--resume')
  // Everything that isn't a flag or a value-taking flag's argument is the intent.
  // Skip the values of every value-taking flag so e.g. `--workspace foo` or
  // `--team t` never pollute the derived intent/slug.
  const skip = new Set()
  for (const flag of ['--cwd', '--code', '--workspace', '--team']) {
    const fi = args.indexOf(flag)
    if (fi !== -1) { skip.add(fi); skip.add(fi + 1) }
  }
  const intent = args.filter((a, i) => !a.startsWith('-') && !skip.has(i)).join(' ')

  if (!intent && !abort && !resume) {
    console.error('Usage: compose plan "<what you want to build>" [--code PLAN-X] [--resume] [--abort]')
    console.error('')
    console.error('Runs the product-planning lifecycle (frame → research → ideate → converge → handoff).')
    console.error('Emits build-ready docs/features/<code>/{feature.json, design.md} for `compose build`.')
    console.error('')
    console.error('Options:')
    console.error('  --code <CODE>  Use an explicit plan code instead of a derived PLAN-<slug>')
    console.error('  --resume       Resume the active plan run')
    console.error('  --abort        Abort the active plan run')
    console.error('  --cwd <path>   Agent working directory')
    process.exit(1)
  }

  const { root: planCwd } = resolveCwdWithWorkspace(args)
  if (!abort && (!existsSync(join(planCwd, '.compose', 'compose.json')) || !existsSync(join(planCwd, 'pipelines', 'plan.stratum.yaml')))) {
    console.log('Running compose init...\n')
    await runInit(args.filter(a => a.startsWith('--')), planCwd)
    console.log('')
  }

  // Resolve the plan code. --resume/--abort operate on the ACTIVE plan build, so they
  // take the code from its record (never derive a fresh one — that would
  // mint PLAN-<slug>-2 and miss the live flow). A fresh run derives a
  // deterministic PLAN-<slug> from the intent, dedup'd against existing workspaces.
  let planCode = explicitCode
  let resumeFlowId = null
  if (resume || abort) {
    const { buildRecords, recordOfFeature } = await import('../lib/build-record.js')
    const planData = join(planCwd, '.compose', 'data')
    const records = buildRecords(planData)
    // Without a code: the plan build that started last, also when a build of another kind started after it.
    const active = (planCode ? recordOfFeature(planData, planCode) : records.find((r) => r.mode === 'plan')) ?? records[0] ?? null
    if (!planCode) planCode = active?.featureCode ?? null
    if (resume) {
      if (!active || !active.flowId || (planCode && active.featureCode !== planCode)) {
        console.error(`No active plan build to resume${planCode ? ` for ${planCode}` : ''}.`)
        process.exit(1)
      }
      if (active.mode && active.mode !== 'plan') {
        console.error(`Cannot --resume: active build for ${active.featureCode} is in ${active.mode} mode, not plan mode.`)
        process.exit(1)
      }
      planCode = active.featureCode
      resumeFlowId = active.flowId
    }
    // --abort: only abort an active PLAN build — abortBuild does not check mode,
    // so guard here or `compose plan --abort` could kill a feature/fix run.
    if (abort && active && active.mode && active.mode !== 'plan') {
      console.error(`Cannot --abort as plan: the active build for ${active.featureCode} is in ${active.mode} mode, not plan mode.`)
      process.exit(1)
    }
    // planCode is now the active build's code (or an explicit --code);
    // runBuild(planCode, {abort}) finds the record of that code.
  } else if (!planCode) {
    const rawSlug = intent.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 24).replace(/-+$/, '')
    const slug = rawSlug || 'session'
    const base = `PLAN-${slug}`.toUpperCase()
    let candidate = base
    let n = 2
    while (existsSync(join(planCwd, 'docs', 'plans', candidate))) {
      candidate = `${base}-${n}`
      n++
    }
    planCode = candidate
  }

  import('../lib/build.js').then(({ runBuild }) => {
    const opts = { abort, cwd: planCwd, template: 'plan', mode: 'plan', description: intent }
    if (agentWorkDir) opts.workingDirectory = agentWorkDir
    if (resumeFlowId) opts.resumeFlowId = resumeFlowId
    runBuild(planCode, opts).then(async (result) => {
      await pendingTeardown()
      process.exit(result?.ok === false ? 1 : 0)
    }).catch(async (err) => {
      await pendingTeardown()
      console.error(err.buildStopped ? 'The plan run was stopped.' : `Plan failed: ${maskSecrets(err.message)}`)
      process.exit(1)
    })
  })
} else if (cmd === 'gsd') {
  // compose gsd <feature-code> — runs the per-task fresh-context dispatch
  // pipeline (pipelines/gsd.stratum.yaml). Hard-requires existing
  // docs/features/<code>/blueprint.md with a parseable Boundary Map.

  // COMP-GSD-6: `compose gsd query <feature>` — instant read-only JSON snapshot
  // (no LLM/server/Stratum). For status pollers + CI dashboards.
  if (args[0] === 'query') {
    const qCode = args.find((a, i) => i > 0 && !a.startsWith('-'))
    if (!qCode) {
      console.error('Usage: compose gsd query <feature-code> [--cwd <path>]')
      process.exit(1)
    }
    const { root: qRoot } = resolveCwdWithWorkspace(args.slice(1))
    const qCwdIdx = args.indexOf('--cwd')
    const qCwd = qCwdIdx !== -1 ? resolve(args[qCwdIdx + 1]) : qRoot
    const { buildGsdQuery } = await import('../lib/gsd-state.js')
    const snapshot = buildGsdQuery(qCwd, qCode)
    console.log(JSON.stringify(snapshot, null, 2))
    process.exit(snapshot.status === 'absent' ? 3 : 0)
  }

  // COMP-GSD-7: `compose gsd report <feature>` — (re)generate the milestone HTML
  // report from persisted run artifacts (auto-generated on completion; this is
  // the retroactive/archival path). Writes docs/gsd-reports/<feature>.html.
  if (args[0] === 'report') {
    const rCwdIdx = args.indexOf('--cwd')
    const rCwdValIdx = rCwdIdx !== -1 ? rCwdIdx + 1 : -1
    const rCode = args.find((a, i) => i > 0 && i !== rCwdValIdx && !a.startsWith('-'))
    if (!rCode) {
      console.error('Usage: compose gsd report <feature-code> [--cwd <path>]')
      process.exit(1)
    }
    const { root: rRoot } = resolveCwdWithWorkspace(args.slice(1))
    const rCwd = rCwdIdx !== -1 ? resolve(args[rCwdIdx + 1]) : rRoot
    const { generateGsdMilestoneReport } = await import('../lib/gsd-milestone-report.js')
    const r = generateGsdMilestoneReport(rCode, rCwd)
    if (!r.ok) {
      console.error(`gsd report: ${r.error}`)
      process.exit(1)
    }
    console.log(`Milestone report written: ${r.path}`)
    process.exit(0)
  }

  const gsdCode = args.find(a => !a.startsWith('-'))
  const gsdResume = args.includes('--resume')
  const gsdResetBudget = args.includes('--reset-budget')
  const gsdHeadless = args.includes('--headless')
  if (!gsdCode) {
    console.error('Usage: compose gsd <feature-code> [--resume] [--reset-budget] [--headless]')
    console.error('       compose gsd query <feature-code>   (instant JSON status snapshot)')
    console.error('       compose gsd report <feature-code>  (generate milestone HTML report)')
    console.error('')
    console.error('Runs the per-task fresh-context dispatch pipeline (COMP-GSD-2).')
    console.error('Hard-requires docs/features/<code>/blueprint.md with a valid Boundary Map.')
    console.error('Detects stuck tasks (COMP-GSD-5) and halts with a structured diagnostic.')
    console.error('Enforces budget ceilings (COMP-GSD-4) from .compose/compose.json gsd.budget.*')
    console.error('')
    console.error('Options:')
    console.error('  --resume        Resume a halted run: re-dispatch the unfinished tasks')
    console.error('                  from .compose/gsd/<code>/pause.json (skips completed tasks).')
    console.error('  --reset-budget  Clear the feature\'s cumulative budget ledger before running')
    console.error('                  (use after raising or removing a spent gsd.budget.cumulative cap).')
    console.error('  --headless      Unattended supervisor (COMP-GSD-6): auto-resume on crash/stuck')
    console.error('                  with backoff + crash recovery. Policy: gsd.headless.* in compose.json.')
    console.error('  --cwd <path>    Working directory (defaults to current)')
    process.exit(1)
  }
  const { root: gsdCwd } = resolveCwdWithWorkspace(args)
  const cwdIdx = args.indexOf('--cwd')
  const gsdAgentCwd = cwdIdx !== -1 ? resolve(args[cwdIdx + 1]) : gsdCwd

  // COMP-GSD-6: --headless hands off to the supervisor, which spawns plain
  // `compose gsd` children and auto-resumes per policy. Exit 0 on completion,
  // non-zero on a terminal stop (failed/fatal/budget/stuck-exhausted/aborted).
  if (gsdHeadless) {
    const { runGsdHeadless } = await import('../lib/gsd-supervisor.js')
    try {
      const r = await runGsdHeadless(gsdCode, { cwd: gsdAgentCwd, resume: gsdResume })
      if (r.ok) {
        console.log(`gsd headless: complete after ${r.attempts} attempt(s).`)
        process.exit(0)
      }
      console.error(`gsd headless: stopped with status "${r.status}" after ${r.attempts} attempt(s).`)
      console.error(`Query: compose gsd query ${gsdCode}`)
      process.exit(r.status === 'failed' || r.status === 'fatal' ? 1 : 2)
    } catch (err) {
      console.error(`gsd headless failed: ${maskSecrets(err.message)}`)
      process.exit(1)
    }
  }

  const { runGsd } = await import('../lib/gsd.js')
  try {
    if (gsdResetBudget) {
      // COMP-GSD-4: clear the cumulative ledger so a spent ceiling no longer
      // refuses the run. Runs before dispatch; per-run windows reset anyway.
      const { resetGsdUsage } = await import('../lib/budget-ledger.js')
      resetGsdUsage(resolve(gsdAgentCwd, '.compose'), gsdCode)
      console.log(`gsd: cleared cumulative budget ledger for ${gsdCode}.`)
    }
    const result = await runGsd(gsdCode, { cwd: gsdAgentCwd, resume: gsdResume })
    if (result.status === 'stuck') {
      // COMP-GSD-5: a stuck halt is a clean, recoverable stop — not a crash.
      console.error(`gsd stuck: task ${result.stuckTaskId} tripped the ${result.signal} detector.`)
      console.error(`Diagnostic: .compose/gsd/${gsdCode}/stuck.md`)
      console.error(`Resume with: compose gsd ${gsdCode} --resume`)
      process.exit(2)
    }
    if (result.status === 'budget') {
      // COMP-GSD-4: a budget halt is a clean, recoverable stop — not a crash.
      if (result.axis === 'cumulative') {
        console.error(`gsd budget: cumulative ceiling for ${gsdCode} is already spent.`)
        console.error(`Diagnostic: .compose/gsd/${gsdCode}/budget.md`)
        console.error(`Raise gsd.budget.cumulative.* or clear it: compose gsd ${gsdCode} --reset-budget`)
      } else if (result.axis === 'limit') {
        console.error(`gsd budget: ${result.reason}`)
        if (result.flowId) console.error(`Then resume: compose gsd ${gsdCode} --resume`)
      } else {
        console.error(`gsd budget: the ${result.axis} ceiling tripped mid-run.`)
        console.error(`Diagnostic: .compose/gsd/${gsdCode}/budget.md`)
        console.error(`Raise gsd.budget.* and resume: compose gsd ${gsdCode} --resume`)
      }
      process.exit(2)
    }
    if (result.status !== 'complete') {
      // COMP-GSD-6: any non-complete terminal (e.g. a stratum 'killed') is a
      // failure, not success — don't print "complete" or exit 0.
      console.error(`gsd ${result.status}: run ended without completing.`)
      console.error(`Inspect: compose gsd query ${gsdCode}`)
      process.exit(1)
    }
    console.log(`gsd complete: ${result.blackboardEntries} task results captured.`)
  } catch (err) {
    console.error(`gsd failed: ${maskSecrets(err.message)}`)
    process.exit(1)
  }
} else if (cmd === 'triage') {
  const triageCode = args.find(a => !a.startsWith('-'))
  if (!triageCode) {
    console.error('Usage: compose triage <feature-code>')
    process.exit(1)
  }
  import('../lib/triage.js').then(({ runTriage }) => {
    import('../lib/feature-json.js').then(({ readFeature, writeFeature, updateFeature }) => {
      const { root: trCwd } = resolveCwdWithWorkspace(args)
      runTriage(triageCode, { cwd: trCwd }).then((result) => {
        console.log(`\nFeature: ${triageCode}`)
        console.log(`Tier:     ${result.tier}`)
        console.log(`Rationale: ${result.rationale}`)
        console.log(`\nProfile:`)
        for (const [k, v] of Object.entries(result.profile)) {
          console.log(`  ${k}: ${v}`)
        }
        console.log(`\nSignals:`)
        console.log(`  file paths found:  ${result.signals.fileCount}`)
        console.log(`  task count:        ${result.signals.taskCount}`)
        console.log(`  security paths:    ${result.signals.securityPaths}`)
        console.log(`  core paths:        ${result.signals.corePaths}`)

        // Persist to feature.json
        const triageTimestamp = new Date().toISOString()
        const existing = readFeature(trCwd, triageCode)
        if (!existing) {
          writeFeature(trCwd, {
            code: triageCode,
            description: triageCode,
            status: 'PLANNED',
            complexity: String(result.tier),
            profile: result.profile,
            triageRationale: result.rationale,
            triageTimestamp,
          })
          console.log(`\nCreated feature.json for ${triageCode}`)
        } else {
          updateFeature(trCwd, triageCode, {
            complexity: String(result.tier),
            profile: result.profile,
            triageRationale: result.rationale,
            triageTimestamp,
          })
          console.log(`\nUpdated feature.json for ${triageCode}`)
        }
        process.exit(0)
      }).catch((err) => {
        console.error(`Triage failed: ${maskSecrets(err.message)}`)
        process.exit(1)
      })
    })
  })
} else if (cmd === 'start') {
  const { unknownStartWord } = await import('../lib/cli-commands.js')
  const unknown = unknownStartWord(args)
  if (unknown !== null) {
    console.error(`Compose did not start: it does not know "${unknown}"; for the options, run: compose start --help`)
    process.exit(1)
  }

  // Resolve target root BEFORE spawning supervisor.
  // Use the unified resolver — it handles COMPOSE_TARGET as either ID or absolute path,
  // --workspace=<id>, and discovery. No need for the legacy explicitTarget short-circuit.
  const { root: targetRoot } = resolveCwdWithWorkspace(args)

  if (!targetRoot || !existsSync(join(targetRoot, '.compose', 'compose.json'))) {
    console.error('[compose] No .compose/ found (searched from cwd upward).')
    console.error("[compose] Run 'compose init' first, or set COMPOSE_TARGET.")
    process.exit(1)
  }

  // --host=<addr> forwards COMPOSE_HOST to the supervisor → api-server child.
  // supervisor.js already threads COMPOSE_HOST to api-server only; agent-server
  // stays 127.0.0.1 always (see supervisor.js ~line 146).
  const hostFlagIdx = args.findIndex((a) => a.startsWith('--host='))
  const startEnv = { ...process.env, COMPOSE_TARGET: targetRoot }
  if (hostFlagIdx !== -1) {
    startEnv.COMPOSE_HOST = args[hostFlagIdx].slice('--host='.length)
  }

  const supervisorArgs = [join(PACKAGE_ROOT, 'server', 'supervisor.js')]
  if (args.includes('--takeover')) supervisorArgs.push('--takeover')
  if (args.includes('--pair-browser')) supervisorArgs.push('--pair-browser')

  const child = spawn('node', supervisorArgs, {
    stdio: 'inherit',
    cwd: PACKAGE_ROOT,
    env: startEnv,
  })
  child.on('error', (err) => {
    console.error(`Failed to start compose: ${err.message}`)
    process.exit(1)
  })
  child.on('exit', (code) => process.exit(code ?? 0))
  // Ending this process ends what it started. The signal goes to our own child by its handle, never to a number that may belong
  // to another program by now. The supervisor ends its servers, then this process ends with it.
  for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP']) process.on(signal, () => child.kill(signal))
} else if (cmd === 'remote') {
  // ---------------------------------------------------------------------------
  // compose remote — remote access management (COMP-MOBILE-REMOTE S03)
  // ---------------------------------------------------------------------------
  const { runRemoteCommand } = await import('../lib/cli-remote.js')
  const { root: remoteCwd } = resolveCwdWithWorkspace(args)

  await runRemoteCommand(args, {
    port: resolvePort(),
    token: process.env.COMPOSE_API_TOKEN,
    cwd: remoteCwd,
    lines: { push: (l) => console.log(l) },
    // qr and poll use defaults (qrcode-terminal + setTimeout)
  }).catch((err) => {
    // Errors already printed to output; only exit non-zero
    if (
      err.message !== 'COMPOSE_API_TOKEN not set' &&
      err.message !== '--yes required' &&
      err.message !== 'Missing device-id'
    ) {
      console.error(`remote: ${err.message}`)
    }
    process.exit(1)
  })
} else if (cmd === 'judgment') {
  // ---------------------------------------------------------------------------
  // compose judgment trace <slug> — causal ancestry of a position
  // (COMP-JUDGMENT-PRECEDENT slice A). Read-only. The store has always persisted
  // revision chains and the `supersedes` ref; nothing surfaced them.
  // ---------------------------------------------------------------------------
  // `args` excludes the command itself (const [,, cmd, ...args]), so the
  // subcommand is args[0] — same shape as `subcmd = args[0]` elsewhere.
  const sub = args[0]
  if (sub !== 'trace') {
    console.log('Usage: compose judgment trace <slug> [--json]')
    process.exit(sub ? 1 : 0)
  }
  const slug = args[1]
  if (!slug || slug.startsWith('--')) {
    console.error('Usage: compose judgment trace <slug> [--json]')
    process.exit(1)
  }
  const { root: jCwd } = resolveCwdWithWorkspace(args)
  const { getJudgmentTrace } = await import('../lib/judgment-writer.js')
  try {
    const t = await getJudgmentTrace(jCwd, slug)
    if (args.includes('--json')) {
      console.log(JSON.stringify(t, null, 2))
      process.exit(0)
    }
    console.log(`${t.slug}  [${t.status}]`)
    for (const r of t.revisions) {
      const marks = [r.retracted ? 'retracted' : null, r.conviction ? `conviction=${r.conviction}` : null]
        .filter(Boolean).join(' ')
      const d = Array.isArray(r.delta) && r.delta.length ? `  (${r.delta.join('; ')})` : ''
      console.log(`  r${r.rev}  ${r.written_at ?? '—'}  ${r.claim_count} claim(s)${marks ? '  ' + marks : ''}${d}`)
    }
    if (Array.isArray(t.supersededBy) && t.supersededBy.length) {
      console.log(`  superseded by: ${t.supersededBy.map(s => `${s.slug}#r${s.rev}`).join(', ')}`)
    }
    let anc = t.supersedes, depth = 1
    while (anc) {
      const pin = anc.pinned ? `#r${anc.rev}` : ''
      console.log(`${'  '.repeat(depth)}↳ supersedes ${anc.slug}${pin}  [${anc.status}]`)
      for (const r of anc.revisions) {
        const d = Array.isArray(r.delta) && r.delta.length ? `  (${r.delta.join('; ')})` : ''
        console.log(`${'  '.repeat(depth + 1)}r${r.rev}  ${r.written_at ?? '—'}  conviction=${r.conviction ?? '—'}${d}`)
      }
      anc = anc.supersedes; depth++
    }
    if (t.cycle) console.error(`  WARNING: supersession cycle — ${t.cycle}`)
    for (const w of t.warnings) console.error(`  WARNING: ${w}`)
    process.exit(0)
  } catch (err) {
    console.error(err?.message || String(err))
    process.exit(1)
  }
} else if (cmd === 'ideabox') {
  // ---------------------------------------------------------------------------
  // compose ideabox — idea management CLI
  //
  // The implementation lives in lib/ideabox-cli.js (COMP-PLAN-IDEA-UNIFY S3b-1).
  // It was ~300 lines inline here, which made the cutover to the record store
  // testable only by spawning a subprocess. Behaviour is unchanged; the backing
  // store is not — every mutation now writes a record and re-renders
  // docs/product/ideabox.md as a projection of them.
  // ---------------------------------------------------------------------------
  const { root: ibCwd } = resolveCwdWithWorkspace(args)
  let ibConfig = {}
  const ibCfgPath = join(ibCwd, '.compose', 'compose.json')
  if (existsSync(ibCfgPath)) {
    try { ibConfig = JSON.parse(readFileSync(ibCfgPath, 'utf-8')) } catch {}
  }
  const { runIdeaboxCommand } = await import('../lib/ideabox-cli.js')
  try {
    process.exit(await runIdeaboxCommand(ibCwd, args, { config: ibConfig }))
  } catch (err) {
    console.error(err?.message || String(err))
    process.exit(1)
  }
} else if (cmd === 'qa-scope') {
  // ---------------------------------------------------------------------------
  // compose qa-scope <featureCode>
  // COMP-QA item 116: inspect which routes are affected by a feature's filesChanged
  // ---------------------------------------------------------------------------
  const qsCode = args.find(a => !a.startsWith('-'))
  if (!qsCode) {
    console.error('Usage: compose qa-scope <feature-code>')
    process.exit(1)
  }

  const { root: qsCwd } = resolveCwdWithWorkspace(args)

  import('../lib/feature-json.js').then(async ({ readFeatureChanges }) => {
    const { mapFilesToRoutes, classifyRoutes } = await import('../lib/qa-scoping.js')
    const filesChanged = readFeatureChanges(qsCwd, qsCode)
    if (!filesChanged) {
      console.error(`Feature not found: ${qsCode}`)
      process.exit(1)
    }

    if (filesChanged.length === 0) {
      console.log(`No filesChanged recorded for ${qsCode}.`)
      console.log('Run a build first so the pipeline tracks touched files.')
      process.exit(0)
    }

    const result = mapFilesToRoutes(filesChanged, { cwd: qsCwd })
    const affected = result.affectedRoutes

    console.log(`\nQA Scope for ${qsCode}`)
    console.log(`Framework:  ${result.framework}`)
    console.log(`Docs-only:  ${result.docsOnly}`)
    console.log(`\nAffected routes (${affected.length}):`)
    if (affected.length === 0) {
      console.log('  (none — no code files mapped to known routes)')
    } else {
      for (const r of affected) console.log(`  ${r}`)
    }

    console.log(`\nUnmapped files (${result.unmappedFiles.length}):`)
    if (result.unmappedFiles.length === 0) {
      console.log('  (none)')
    } else {
      for (const f of result.unmappedFiles) console.log(`  ${f}`)
    }

    if (affected.length > 0 && result.knownRoutes?.length) {
      const { adjacent } = classifyRoutes(affected, result.knownRoutes)
      console.log(`\nAdjacent routes (${adjacent.length}):`)
      for (const route of adjacent) console.log(`  ${route}`)
      console.log('Checked against configured routes only.')
    } else if (affected.length > 0) {
      console.error('Adjacent routes unavailable: no route inventory for this workspace')
      process.exit(1)
    }
    process.exit(0)
  }).catch((err) => {
    console.error(`qa-scope failed: ${err.message}`)
    process.exit(1)
  })

} else if (cmd === 'context') {
  // ---------------------------------------------------------------------------
  // compose context decisions [--feature <FC>] [--format text|json]
  // COMP-CTX-3: read-side of the decision log. During `compose build` each gate
  // outcome is auto-appended to docs/context/decisions.md (appendDecisionEntry);
  // this surfaces it. Read-only; no server.
  // ---------------------------------------------------------------------------
  const contextSubcmd = args[0]
  if (contextSubcmd === 'decisions') {
    const { existsSync, readFileSync } = await import('node:fs')
    const { join } = await import('node:path')
    const { resolveContextPath } = await import('../lib/project-paths.js')
    const flagVal = (flag) => {
      const i = args.indexOf(flag)
      return i !== -1 && args[i + 1] ? args[i + 1] : null
    }
    const featureFilter = flagVal('--feature')
    const format = flagVal('--format') || 'text'

    const decisionsPath = join(resolveContextPath(process.cwd()), 'decisions.md')
    if (!existsSync(decisionsPath)) {
      console.error(`No decision log at ${decisionsPath} — run \`compose init\` to scaffold docs/context/, then decisions accrue during builds.`)
      process.exit(1)
    }
    const raw = readDocument(decisionsPath)

    // Each entry is a "## [YYYY-MM-DD] FEATURE — step" heading + body
    // (see appendDecisionEntry in lib/build.js). Slice raw on the headings.
    const heads = []
    const re = /^## \[(\d{4}-\d{2}-\d{2})\] (\S+) — (.+)$/gm
    let m
    while ((m = re.exec(raw)) !== null) {
      heads.push({ idx: m.index, date: m[1], feature: m[2], step: m[3] })
    }
    const blocks = heads.map((h, i) => ({
      ...h,
      text: raw.slice(h.idx, i + 1 < heads.length ? heads[i + 1].idx : raw.length).trim(),
    }))
    const filtered = featureFilter ? blocks.filter(b => b.feature === featureFilter) : blocks

    if (format === 'json') {
      const out = filtered.map(b => ({
        date: b.date,
        feature: b.feature,
        step: b.step,
        outcome: (b.text.match(/\*\*Outcome:\*\* (.+)/) || [])[1] || null,
        rationale: (b.text.match(/\*\*Rationale:\*\* ([\s\S]+?)(?:\n## |\s*$)/) || [])[1]?.trim() || null,
      }))
      console.log(JSON.stringify(out, null, 2))
    } else if (filtered.length === 0) {
      console.log(featureFilter ? `No decisions recorded for ${featureFilter}.` : 'No decisions recorded yet.')
    } else {
      const label = featureFilter ? ` for ${featureFilter}` : ''
      console.log(`Decision log${label} — ${filtered.length} entr${filtered.length === 1 ? 'y' : 'ies'}:\n`)
      for (const b of filtered) console.log(b.text + '\n')
    }
  } else {
    console.error('usage: compose context decisions [--feature <FC>] [--format text|json]')
    process.exit(1)
  }

} else if (cmd === 'lineage') {
  // ---------------------------------------------------------------------------
  // compose lineage <stamp|stale|show> --feature <FC> [--changed <file>] [--format text|json]
  // COMP-PROV-LINEAGE: W3C PROV-O artifact lineage (vocabulary only, no RDF).
  //   stamp — materialise wasGeneratedBy/wasDerivedFrom markers into artifacts
  //   stale — reachability query: given a --changed artifact, list stale descendants
  //   show  — print the derivation graph for the feature's canonical artifacts
  // See docs/features/COMP-PROV-LINEAGE/. Read-only except `stamp`; no server.
  // ---------------------------------------------------------------------------
  const lineageSub = args[0]
  const flagVal = (flag) => {
    const i = args.indexOf(flag)
    return i !== -1 && args[i + 1] ? args[i + 1] : null
  }
  const feature = flagVal('--feature')
  const format = flagVal('--format') || 'text'
  if (!feature || !['stamp', 'stale', 'show'].includes(lineageSub)) {
    console.error('usage: compose lineage <stamp|stale|show> --feature <FC> [--changed <file>] [--format text|json]')
    process.exit(1)
  }
  const { isFeatureCode } = await import('../lib/feature-code.js')
  if (!isFeatureCode(feature)) {
    console.error(`Invalid feature code: ${JSON.stringify(feature)} (must match ${'^[A-Z][A-Z0-9-]*[A-Z0-9]$'})`)
    process.exit(1)
  }
  const { join } = await import('node:path')
  const { existsSync } = await import('node:fs')
  const { resolveFeaturesPath } = await import('../lib/project-paths.js')
  const {
    stampFeatureLineage, findStaleDescendants, buildDerivationGraph,
  } = await import('../lib/lineage.js')
  const featureDir = join(resolveFeaturesPath(process.cwd()), feature)
  if (!existsSync(featureDir)) {
    console.error(`No feature folder at ${featureDir}`)
    process.exit(1)
  }

  if (lineageSub === 'stamp') {
    const results = stampFeatureLineage(featureDir)
    if (format === 'json') {
      console.log(JSON.stringify(results, null, 2))
    } else if (results.length === 0) {
      console.log(`No canonical artifacts found in ${feature}.`)
    } else {
      const changed = results.filter(r => r.changed).length
      console.log(`Stamped lineage on ${feature} — ${changed} of ${results.length} artifact(s) updated:\n`)
      for (const r of results) {
        const from = r.wasDerivedFrom.length ? r.wasDerivedFrom.join(', ') : '(origin)'
        console.log(`  ${r.changed ? '✓' : '·'} ${r.file}  wasGeneratedBy=${r.wasGeneratedBy ?? '?'}  wasDerivedFrom=${from}`)
      }
    }
  } else if (lineageSub === 'stale') {
    const changedFile = flagVal('--changed')
    if (!changedFile) {
      console.error('compose lineage stale: --changed <file> is required')
      process.exit(1)
    }
    // Must be a bare filename inside the feature folder — no path traversal.
    if (changedFile.includes('/') || changedFile.includes('\\') || changedFile.includes('..')) {
      console.error(`compose lineage stale: --changed must be a bare filename, got ${JSON.stringify(changedFile)}`)
      process.exit(1)
    }
    const results = findStaleDescendants(featureDir, changedFile)
    if (format === 'json') {
      console.log(JSON.stringify(results, null, 2))
    } else {
      const stale = results.filter(r => r.stale)
      if (results.length === 0) {
        console.log(`${changedFile} has no downstream artifacts in ${feature}.`)
      } else if (stale.length === 0) {
        console.log(`No stale descendants of ${changedFile} — all ${results.length} downstream artifact(s) are newer.`)
      } else {
        console.log(`${stale.length} artifact(s) downstream of ${changedFile} are STALE (older than the change):\n`)
        for (const r of stale) console.log(`  ⚠ ${r.file}`)
      }
    }
  } else if (lineageSub === 'show') {
    const graph = buildDerivationGraph(featureDir)
    if (format === 'json') {
      console.log(JSON.stringify(Object.fromEntries(graph), null, 2))
    } else if (graph.size === 0) {
      console.log(`No canonical artifacts found in ${feature}.`)
    } else {
      console.log(`Derivation graph for ${feature}:\n`)
      for (const [file, parents] of graph) {
        console.log(parents.length ? `  ${file}  ⟵  ${parents.join(', ')}` : `  ${file}  (origin)`)
      }
    }
  }

} else if (cmd === 'builds') {
  // See BUILDS_USAGE for listing, inspecting, merging and discarding saved builds.
  const { root } = resolveCwdWithWorkspace(args)
  const { runBuildsCommand } = await import('../lib/builds-cli.js')
  process.exitCode = await runBuildsCommand(root, args)
} else if (cmd === 'gates' || cmd === 'gate') {
  // ---------------------------------------------------------------------------
  // compose gate list [--item <id>] [--status pending|all|resolved] [--format text|json]
  // compose gate resolve <gateId> (--approve|--revise|--kill) [--version <from the list>] [--comment <text>] [--reason <text>]
  //   COMP-PARITY-1: CLI gate resolution — wraps GET/POST /api/vision/gates[/:id/resolve]
  // compose gate answer < AnswerEvent.json
  //   COMP-NOTIFY-GATES-1: notify answer handler (AnswerEvent on stdin, ProductReply on stdout)
  // compose gates report [--since 24h|7d|1h|<ISO>] [--feature <FC>]
  //                       [--format text|json] [--rubber-stamp-ms <N>]
  //   COMP-OBS-GATELOG: audit gate log report (Decision 5)
  // (`gate` and `gates` are aliases.)
  // ---------------------------------------------------------------------------
  const gatesSubcmd = args[0]

  if (gatesSubcmd === 'report') {
    const { readGateLog } = await import('../server/gate-log-store.js')
    const flagIdx = (flag) => args.indexOf(flag)
    const flagVal = (flag) => {
      const i = flagIdx(flag)
      return i !== -1 && args[i + 1] ? args[i + 1] : null
    }

    // Parse --since: shorthand (24h, 7d, 1h) or ISO date string
    const sinceStr = flagVal('--since')
    let sinceMs = null
    if (sinceStr) {
      const shorthand = sinceStr.match(/^(\d+)(h|d)$/)
      if (shorthand) {
        const n = parseInt(shorthand[1], 10)
        const mult = shorthand[2] === 'h' ? 3600000 : 86400000
        sinceMs = Date.now() - n * mult
      } else {
        const parsed = Date.parse(sinceStr)
        if (!isNaN(parsed)) sinceMs = parsed
        else {
          console.error(`--since: cannot parse "${sinceStr}" (use e.g. 24h, 7d, or ISO date)`)
          process.exit(1)
        }
      }
    } else {
      // Default: last 24h
      sinceMs = Date.now() - 86400000
    }

    const featureFilter = flagVal('--feature')
    const format = flagVal('--format') || 'text'
    const rubberStampMs = parseInt(flagVal('--rubber-stamp-ms') || '3000', 10)

    const entries = readGateLog({ since: sinceMs, featureCode: featureFilter || undefined })

    if (format === 'json') {
      // Per-gate_id stats as JSON
      const stats = buildGateStats(entries, rubberStampMs)
      console.log(JSON.stringify(stats, null, 2))
      process.exit(0)
    }

    // Text table
    const stats = buildGateStats(entries, rubberStampMs)
    if (stats.length === 0) {
      console.log('No gate log entries found for the specified window.')
      process.exit(0)
    }

    const col = (s, w) => String(s ?? '').padEnd(w)
    const hdr = col('gate_id', 28) + col('logged', 8) + col('approve%', 10) + col('deny%', 7) + col('interrupt%', 12) + col('median_ms', 11) + 'rubber_stamp%'
    const sep = '-'.repeat(hdr.length)
    console.log(hdr)
    console.log(sep)
    for (const row of stats) {
      const flag = row.rubber_stamp_pct > 50 ? '  <- rubber-stamp candidate' : ''
      console.log(
        col(row.gate_id, 28) +
        col(row.logged_decisions, 8) +
        col(row.approve_pct.toFixed(1), 10) +
        col(row.deny_pct.toFixed(1), 7) +
        col(row.interrupt_pct.toFixed(1), 12) +
        col(row.median_ms !== null ? row.median_ms : 'N/A', 11) +
        row.rubber_stamp_pct.toFixed(1) + flag
      )
    }
    process.exit(0)
  }

  if (gatesSubcmd === 'answer') {
    // COMP-NOTIFY-GATES-1: the notify client's command handler for source compose.gate.
    // One contract AnswerEvent on stdin, one ProductReply (with `close` on accepted) on
    // stdout. Exit 0 whenever a reply was printed; 2 on input that does not parse; 3 on
    // a transient store/server failure (no reply, so the client keeps its cursor and retries).
    const chunks = []
    for await (const c of process.stdin) chunks.push(c)
    let event
    try {
      event = JSON.parse(Buffer.concat(chunks).toString('utf8'))
      if (!event || typeof event !== 'object' || Array.isArray(event)) throw new Error('not an object')
    } catch (e) {
      console.error(`gate answer: stdin is not one AnswerEvent JSON object (${e.message})`)
      process.exit(2)
    }
    const { answerGate } = await import('../lib/notify-gate.js')
    let reply
    try {
      reply = await answerGate(event)
    } catch (e) {
      console.error(`gate answer: ${e.message}`)
      process.exit(3)
    }
    process.stdout.write(`${JSON.stringify(reply)}\n`)
    process.exit(0)
  }

  if (gatesSubcmd === 'list' || gatesSubcmd === 'resolve') {
    // --- COMP-PARITY-1: CLI gate list/resolve over the :4001 vision endpoints ---
    const { shortVersion, versionForAnswer } = await import('../server/gate-review.js')
    const flagVal = (flag) => { const i = args.indexOf(flag); return i !== -1 && args[i + 1] ? args[i + 1] : null }
    const hasFlag = (flag) => args.includes(flag)
    const baseUrl = process.env.COMPOSE_URL || `http://127.0.0.1:${resolvePort()}`

    // Tolerant workspace resolution (mirror `compose loops`): attach the header
    // when resolvable, otherwise send none (server soft-falls back to boot ws).
    let _wsId = null
    let _decisionWs = null
    let _wsRoot = null
    try {
      const wsId = getWorkspaceFlag(args)
      const ws = resolveWorkspace({ workspaceId: wsId === '__COMPOSE_WORKSPACE_ID__' ? null : wsId })
      _wsId = ws.id || null
      _wsRoot = ws.root ?? null
      // COMP-UI-GATES-IN-DRAWER-1 fix r2: a gate decision must name its project; a workspace resolved without an id
      // (legacy project) names the id the server derives for the same root.
      _decisionWs = _wsId || (ws.root ? deriveId({ root: ws.root }).id : null)
    } catch { /* no header */ }

    const reqJson = async (method, urlStr, body) => {
      const { default: http } = await import(urlStr.startsWith('https') ? 'https' : 'http')
      return new Promise((resolveP, reject) => {
        const u = new URL(urlStr)
        const data = body ? JSON.stringify(body) : null
        const headers = { ...ownHeaders(urlStr, { method, body: data, project: _wsRoot }) }
        if (_wsId) headers['X-Compose-Workspace-Id'] = _wsId
        if (data) { headers['Content-Type'] = 'application/json'; headers['Content-Length'] = Buffer.byteLength(data) }
        const r = http.request({
          hostname: u.hostname,
          port: u.port || (urlStr.startsWith('https') ? 443 : 80),
          path: u.pathname + u.search,
          method,
          headers,
        }, (res) => {
          let buf = ''
          res.on('data', c => { buf += c })
          res.on('end', () => {
            if (res.statusCode === 401) return reject(new Error(signInRefusal(urlStr)))
            try { resolveP({ status: res.statusCode, body: JSON.parse(buf) }) } catch { resolveP({ status: res.statusCode, body: buf }) }
          })
        })
        r.on('error', reject)
        if (data) r.end(data); else r.end()
      })
    }

    const dieUnreachable = (err) => {
      if (err && (err.code === 'ECONNREFUSED' || /ECONNREFUSED/.test(err.message || ''))) {
        console.error(`compose server not reachable on :${resolvePort()} — start it with \`npm run dev:server\` (or \`npm run dev:watch\`)`)
      } else {
        console.error(`gate ${gatesSubcmd}: ${err.message}`)
      }
      process.exit(1)
    }

    if (gatesSubcmd === 'list') {
      const itemId = flagVal('--item')
      const status = flagVal('--status') || 'pending'
      const format = flagVal('--format') || 'text'
      if (!['pending', 'all', 'resolved'].includes(status)) {
        console.error(`gate list: --status must be one of pending|all|resolved (got '${status}')`)
        process.exit(1)
      }
      if (!['text', 'json'].includes(format)) {
        console.error(`gate list: --format must be one of text|json (got '${format}')`)
        process.exit(1)
      }
      const params = new URLSearchParams()
      if (status !== 'pending') params.set('status', status)
      if (itemId) params.set('itemId', itemId)
      const qs = params.toString() ? `?${params.toString()}` : ''
      let resp
      try { resp = await reqJson('GET', `${baseUrl}/api/vision/gates${qs}`) } catch (e) { dieUnreachable(e) }
      if (resp.status !== 200) {
        console.error(`gate list failed (HTTP ${resp.status}): ${resp.body?.error || JSON.stringify(resp.body)}`)
        process.exit(1)
      }
      // The server only honors itemId on the pending path; filter client-side so
      // --item works uniformly across --status all|resolved too (Codex review).
      let gates = resp.body.gates || []
      if (itemId) gates = gates.filter(g => g.itemId === itemId)
      if (format === 'json') { console.log(JSON.stringify(gates, null, 2)); process.exit(0) }
      if (gates.length === 0) { console.log(`No ${status} gates.`); process.exit(0) }
      const ageOf = (iso) => {
        const m = Math.floor((Date.now() - new Date(iso).getTime()) / 60000)
        if (m < 60) return `${m}m`
        const h = Math.floor(m / 60)
        return h < 24 ? `${h}h` : `${Math.floor(h / 24)}d`
      }
      // Record-per-gate, not a fixed-width table: real gate ids are long
      // `<uuid>:<step>:<round>` strings, so columns smush together. Keep the full
      // copy-pasteable id on its own line (it's the arg to `gate resolve`).
      console.log(`${gates.length} ${status} gate${gates.length === 1 ? '' : 's'}:\n`)
      for (const g of gates) {
        console.log(`${g.id}  [${g.status || 'pending'}]`)
        console.log(`    item ${g.itemId || '·'}   step ${g.stepId || '·'}   ${g.fromPhase || '·'}→${g.toPhase || '·'}   ${ageOf(g.createdAt)}`)
        if (g.reviewVersion) console.log(`    version ${shortVersion(g)}${g.artifact ? `   file ${g.artifact}` : ''}`)
        console.log('')
      }
      process.exit(0)
    }

    if (gatesSubcmd === 'resolve') {
      const gateId = args[1] && !args[1].startsWith('-') ? args[1] : null
      if (!gateId) {
        console.error('usage: compose gate resolve <gateId> (--approve|--revise|--kill) [--version <from the list>] [--comment <text>] [--reason <text>]')
        process.exit(1)
      }
      const outcomes = ['approve', 'revise', 'kill'].filter(o => hasFlag(`--${o}`))
      if (outcomes.length !== 1) {
        console.error('gate resolve: exactly one of --approve | --revise | --kill is required')
        process.exit(1)
      }
      const outcome = outcomes[0]
      const comment = flagVal('--comment') ?? flagVal('--reason') ?? undefined
      const gateUrl = `${baseUrl}/api/vision/gates/${encodeURIComponent(gateId)}`
      let shown
      try { shown = await reqJson('GET', gateUrl) } catch (e) { dieUnreachable(e) }
      let reviewVersion
      try { reviewVersion = versionForAnswer(shown.status === 200 ? shown.body : null, flagVal('--version')) } catch (e) {
        console.error(`gate resolve: ${e.message} (compose gate resolve ${gateId} --${outcome} --version ${shortVersion(shown.body)})`)
        process.exit(1)
      }
      let resp
      try {
        resp = await reqJson('POST', `${gateUrl}/resolve`, { outcome, comment, resolvedBy: 'cli', ...(reviewVersion ? { reviewVersion } : {}), ...(_decisionWs ? { workspaceId: _decisionWs } : {}) })
      } catch (e) { dieUnreachable(e) }
      if (resp.status < 200 || resp.status >= 300) {
        console.error(`gate resolve failed (HTTP ${resp.status}): ${resp.body?.error || JSON.stringify(resp.body)}`)
        process.exit(1)
      }
      const storedOutcome = resp.body?.gateOutcome
      if (!storedOutcome) {
        console.error(`gate resolve failed: server response did not include the outcome for ${gateId}`)
        process.exit(1)
      }
      if (resp.body.alreadyResolved) {
        if (storedOutcome !== outcome) {
          console.error(`Gate ${gateId} already resolved as ${storedOutcome} (requested ${outcome})`)
          process.exit(1)
        }
        console.log(`Gate ${gateId} already resolved as ${storedOutcome}`)
      } else if (storedOutcome !== outcome) {
        console.error(`gate resolve failed: server reported ${storedOutcome} for ${gateId} (requested ${outcome})`)
        process.exit(1)
      } else {
        console.log(`Gate ${gateId} resolved: ${storedOutcome}${comment ? ` — ${comment}` : ''}`)
      }
      process.exit(0)
    }
  }

  console.error(`Unknown gate subcommand: ${gatesSubcmd}`)
  console.error('Usage:')
  console.error('  compose gate list [--item <id>] [--status pending|all|resolved] [--format text|json]')
  console.error('  compose gate resolve <gateId> (--approve|--revise|--kill) [--version <from the list>] [--comment <text>] [--reason <text>]')
  console.error('  compose gate answer < AnswerEvent.json   (notify answer handler: ProductReply on stdout)')
  console.error('  compose gates report [--since 24h] [--feature FC] [--format text|json] [--rubber-stamp-ms N]')
  process.exit(1)

} else if (cmd === 'loops') {
  // ---------------------------------------------------------------------------
  // compose loops add --feature <FC> --kind <kind> --summary "<text>" [--ttl-days N] [--parent-branch <bid>]
  // compose loops list --feature <FC> [--include-resolved] [--format json]
  // compose loops resolve <loopId> --feature <FC> --note "<text>"
  // COMP-OBS-LOOPS (Decision 4)
  // ---------------------------------------------------------------------------
  const loopsSubcmd = args[0]

  const flagVal = (flag) => {
    const i = args.indexOf(flag)
    return i !== -1 && args[i + 1] ? args[i + 1] : null
  }
  const hasFlag = (flag) => args.includes(flag)

  const featureCode = flagVal('--feature')

  // --feature is required on every subcommand
  if (!featureCode) {
    console.error('compose loops: --feature <FC> is required on every subcommand')
    console.error('  compose loops add --feature <FC> --kind <kind> --summary "<text>"')
    console.error('  compose loops list --feature <FC>')
    console.error('  compose loops resolve <loopId> --feature <FC> --note "<text>"')
    process.exit(1)
  }

  // Resolve compose server URL. Default must match the API server port
  // (resolvePort: COMPOSE_PORT > PORT > 4001) — a stale :3000 here made every
  // `compose loops` call fail with ECONNREFUSED in a default install.
  const baseUrl = process.env.COMPOSE_URL || `http://127.0.0.1:${resolvePort()}`

  // COMP-WORKSPACE-HTTP T7: resolve workspace tolerantly so we can attach
  // X-Compose-Workspace-Id to the HTTP calls below. Loops CLI did not previously
  // need a workspace; if resolution fails for any reason, we send no header
  // (server middleware soft-falls back to boot workspace, preserving prior
  // behavior). We call resolveWorkspace directly so we can swallow the error
  // instead of going through resolveCwdWithWorkspace -> dieOnWorkspaceError.
  let _loopsWorkspaceId = null
  let _loopsRoot = null
  try {
    const wsId = getWorkspaceFlag(args)
    const ws = resolveWorkspace({ workspaceId: wsId === '__COMPOSE_WORKSPACE_ID__' ? null : wsId })
    _loopsWorkspaceId = ws.id || null
    _loopsRoot = ws.root ?? null
    _resolvedCwdCache = { root: ws.root, id: ws.id }
  } catch { /* preserve prior tolerant behavior — no header sent */ }

  async function httpGet(url, workspaceId) {
    const { default: http } = await import(url.startsWith('https') ? 'https' : 'http')
    return new Promise((resolve, reject) => {
      const u = new URL(url)
      const headers = { ...ownKeyHeaders(url) }
      if (workspaceId) headers['X-Compose-Workspace-Id'] = workspaceId
      const options = {
        hostname: u.hostname,
        port: u.port || (url.startsWith('https') ? 443 : 80),
        path: u.pathname + u.search,
        method: 'GET',
        headers,
      }
      const req = http.request(options, (res) => {
        let buf = ''
        res.on('data', c => { buf += c })
        res.on('end', () => {
          if (res.statusCode === 401) return reject(new Error(signInRefusal(String(url))))
          try { resolve({ status: res.statusCode, body: JSON.parse(buf) }) }
          catch { resolve({ status: res.statusCode, body: buf }) }
        })
      })
      req.on('error', reject)
      req.end()
    })
  }

  async function httpPost(urlStr, body, workspaceId) {
    const { default: http } = await import(urlStr.startsWith('https') ? 'https' : 'http')
    return new Promise((resolve, reject) => {
      const data = JSON.stringify(body)
      const url = new URL(urlStr)
      const headers = { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(data), ...ownHeaders(urlStr, { method: 'POST', body: data, project: _loopsRoot }) }
      if (workspaceId) headers['X-Compose-Workspace-Id'] = workspaceId
      const options = {
        hostname: url.hostname,
        port: url.port || (urlStr.startsWith('https') ? 443 : 80),
        path: url.pathname + url.search,
        method: 'POST',
        headers,
      }
      const req = http.request(options, (res) => {
        let buf = ''
        res.on('data', c => { buf += c })
        res.on('end', () => {
          if (res.statusCode === 401) return reject(new Error(signInRefusal(String(url))))
          try { resolve({ status: res.statusCode, body: JSON.parse(buf) }) }
          catch { resolve({ status: res.statusCode, body: buf }) }
        })
      })
      req.on('error', reject)
      req.end(data)
    })
  }

  // Resolve item id from feature code
  async function getItemByFeatureCode(fc) {
    const r = await httpGet(`${baseUrl}/api/vision/items`, _loopsWorkspaceId)
    if (r.status !== 200) throw new Error(`Failed to list items: ${JSON.stringify(r.body)}`)
    const items = r.body.items || r.body
    const item = items.find(i => i.lifecycle?.featureCode === fc)
    if (!item) throw new Error(`No item found with featureCode=${fc}`)
    return item
  }

  if (loopsSubcmd === 'add') {
    const kind = flagVal('--kind')
    const summary = flagVal('--summary')
    const ttlDays = flagVal('--ttl-days') ? parseInt(flagVal('--ttl-days'), 10) : undefined
    const parentBranch = flagVal('--parent-branch') || undefined
    const discussion = flagVal('--discussion') || undefined

    if (!kind) { console.error('--kind is required'); process.exit(1) }
    if (!summary) { console.error('--summary is required'); process.exit(1) }

    try {
      const item = await getItemByFeatureCode(featureCode)
      const r = await httpPost(`${baseUrl}/api/vision/items/${item.id}/loops`, { kind, summary, ttl_days: ttlDays, parent_branch: parentBranch, discussion }, _loopsWorkspaceId)
      if (r.status !== 201) {
        console.error(`Error: ${JSON.stringify(r.body)}`)
        process.exit(1)
      }
      const format = flagVal('--format')
      if (format === 'json') {
        console.log(JSON.stringify(r.body.loop, null, 2))
      } else {
        console.log(`Created loop: ${r.body.loop.id}`)
        console.log(`  kind:    ${r.body.loop.kind}`)
        console.log(`  summary: ${r.body.loop.summary}`)
      }
      process.exit(0)
    } catch (err) {
      console.error(`loops add failed: ${err.message}`)
      process.exit(1)
    }

  } else if (loopsSubcmd === 'list') {
    const includeResolved = hasFlag('--include-resolved')
    const format = flagVal('--format')
    const nowMs = Date.now()

    try {
      const item = await getItemByFeatureCode(featureCode)
      const r = await httpGet(`${baseUrl}/api/vision/items/${item.id}/loops${includeResolved ? '?includeResolved=true' : ''}`, _loopsWorkspaceId)
      if (r.status !== 200) {
        console.error(`Error: ${JSON.stringify(r.body)}`)
        process.exit(1)
      }
      const loops = r.body.loops

      if (format === 'json') {
        console.log(JSON.stringify(loops, null, 2))
        process.exit(0)
      }

      if (loops.length === 0) {
        console.log(`No open loops for ${featureCode}`)
        process.exit(0)
      }

      // Sort oldest first
      const sorted = [...loops].sort((a, b) => Date.parse(a.created_at) - Date.parse(b.created_at))
      // ANSI red for stale
      const RED = '\x1b[31m'
      const RESET = '\x1b[0m'

      const { versionWords } = await import('../lib/work-version-words.js')
      for (const loop of sorted) {
        const { isStaleLoop } = await import('../server/open-loops-store.js')
        const stale = isStaleLoop(loop, nowMs)
        const prefix = stale ? `${RED}>TTL ` : '     '
        const suffix = stale ? RESET : ''
        const status = loop.resolution ? '[resolved]' : '[open]'
        console.log(`${prefix}${loop.id.slice(0, 8)}  ${status}  [${loop.kind}]  ${loop.summary}${suffix}`)
        const about = (word, { version, discussion }) => `               ${word} about ${versionWords(version)}${discussion ? ` · ${discussion}` : ''}`
        console.log(about('opened', loop))
        if (loop.resolution) console.log(about('closed', loop.resolution))
      }
      process.exit(0)
    } catch (err) {
      console.error(`loops list failed: ${err.message}`)
      process.exit(1)
    }

  } else if (loopsSubcmd === 'resolve') {
    const loopId = args[1]
    const note = flagVal('--note') || ''

    if (!loopId || loopId.startsWith('-')) {
      console.error('Usage: compose loops resolve <loopId> --feature <FC> --note "<reason or evidence>"')
      process.exit(1)
    }

    if (!note.trim()) {
      console.error('Say why the question is closed: --note "<reason or evidence>"')
      process.exit(1)
    }

    try {
      const item = await getItemByFeatureCode(featureCode)
      const r = await httpPost(`${baseUrl}/api/vision/items/${item.id}/loops/${loopId}/resolve`, {
        note,
        resolved_by: process.env.USER || 'unknown',
        discussion: flagVal('--discussion') || undefined,
      }, _loopsWorkspaceId)
      if (r.status !== 200) {
        console.error(`Error: ${JSON.stringify(r.body)}`)
        process.exit(1)
      }
      const format = flagVal('--format')
      if (format === 'json') {
        console.log(JSON.stringify(r.body.loop, null, 2))
      } else {
        console.log(`Resolved loop: ${r.body.loop.id}`)
        if (note) console.log(`  note: ${note}`)
      }
      process.exit(0)
    } catch (err) {
      console.error(`loops resolve failed: ${err.message}`)
      process.exit(1)
    }

  } else {
    console.error(`Unknown loops subcommand: ${loopsSubcmd}`)
    console.error('  compose loops add --feature <FC> --kind <kind> --summary "<text>"')
    console.error('  compose loops list --feature <FC>')
    console.error('  compose loops resolve <loopId> --feature <FC> --note "<text>"')
    process.exit(1)
  }

} else if (cmd === 'tracker') {
  // ---------------------------------------------------------------------------
  // compose tracker status   — print provider name, canonical, pendingOps, conflicts, mixedSources
  // compose tracker sync     — flush op-log and report drained/quarantined counts
  // COMP-TRACKER-PROVIDER T18
  // ---------------------------------------------------------------------------
  try {
    const { runTrackerCli } = await import('../lib/tracker/cli.js')
    const result = await runTrackerCli(process.cwd(), args)
    console.log(result.output)
    if (result.exitCode !== 0) process.exit(result.exitCode)
  } catch (err) {
    console.error(`tracker: ${err.message}`)
    process.exit(1)
  }

} else if (cmd === 'items') {
  // ---------------------------------------------------------------------------
  // compose items — read vision-state.json directly (no server required)
  // ---------------------------------------------------------------------------
  const itemsSub = args[0] && !args[0].startsWith('-') ? args[0] : 'list'
  const jsonFlag = args.includes('--json')

  const { root: itemsCwd } = resolveCwdWithWorkspace(args)
  const vsPath = join(itemsCwd, '.compose', 'data', 'vision-state.json')

  if (!existsSync(vsPath)) {
    console.error('No vision state found at .compose/data/vision-state.json')
    console.error('Run `compose start` at least once to generate it, then you can use `compose items` offline.')
    process.exit(1)
  }

  let visionState
  try {
    visionState = JSON.parse(readFileSync(vsPath, 'utf-8'))
  } catch (err) {
    console.error(`Failed to read vision state: ${err.message}`)
    process.exit(1)
  }

  const allItems = visionState.items || []

  if (itemsSub === 'list') {
    if (jsonFlag) {
      console.log(JSON.stringify(allItems, null, 2))
      process.exit(0)
    }

    if (allItems.length === 0) {
      console.log('No items found.')
      process.exit(0)
    }

    // Table output: id (truncated), title, status, type
    const header = { id: 'ID', title: 'TITLE', status: 'STATUS', type: 'TYPE' }
    const rows = allItems.map(it => ({
      id: (it.id || '').slice(0, 8),
      title: (it.title || '(untitled)').slice(0, 50),
      status: it.status || '-',
      type: it.type || '-',
    }))

    // Compute column widths
    const cols = ['id', 'title', 'status', 'type']
    const widths = {}
    for (const c of cols) {
      widths[c] = Math.max(header[c].length, ...rows.map(r => r[c].length))
    }

    const pad = (s, w) => s + ' '.repeat(Math.max(0, w - s.length))
    const line = cols.map(c => pad(header[c], widths[c])).join('  ')
    console.log(line)
    console.log(cols.map(c => '-'.repeat(widths[c])).join('  '))
    for (const r of rows) {
      console.log(cols.map(c => pad(r[c], widths[c])).join('  '))
    }
    process.exit(0)

  } else if (itemsSub === 'show') {
    const positionalArgs = args.filter(a => !a.startsWith('-'))
    const showId = positionalArgs[1]
    if (!showId) {
      console.error('Usage: compose items show <id>')
      process.exit(1)
    }

    const matches = allItems.filter(it => it.id === showId || it.id.startsWith(showId))
    if (matches.length > 1) {
      console.error(`Ambiguous ID prefix '${showId}' matches ${matches.length} items:`)
      for (const m of matches) console.error(`  ${(m.id || '').slice(0, 8)}  ${m.title || '(untitled)'}`)
      process.exit(1)
    }
    const match = matches[0]
    if (!match) {
      console.error(`No item found matching: ${showId}`)
      process.exit(1)
    }

    if (jsonFlag) {
      console.log(JSON.stringify(match, null, 2))
    } else {
      for (const [key, val] of Object.entries(match)) {
        if (val == null) continue
        if (typeof val === 'object') {
          console.log(`${key}: ${JSON.stringify(val)}`)
        } else {
          console.log(`${key}: ${val}`)
        }
      }
    }
    process.exit(0)

  } else {
    console.error(`Unknown items subcommand: ${itemsSub}`)
    console.error('Usage:')
    console.error('  compose items              List all items')
    console.error('  compose items list         List all items')
    console.error('  compose items show <id>    Show detail for a specific item')
    console.error('  --json                     Output as JSON')
    process.exit(1)
  }

} else if (cmd === 'smartmemory') {
  // ---------------------------------------------------------------------------
  // compose smartmemory sync [--dry-run] [--feature <CODE>]
  //   COMP-SMARTMEMORY-INGEST: idempotent backfill/re-sync of feature-events,
  //   gate-log, journal entries, and per-feature artifacts into SmartMemory.
  // ---------------------------------------------------------------------------
  const sub = args[0]

  if (sub === 'sync') {
    const { runSync } = await import('../lib/smartmemory-sync.js')
    const { flushPending } = await import('../lib/smartmemory-ingest.js')
    const flagIdx = (flag) => args.indexOf(flag)
    const flagVal = (flag) => {
      const i = flagIdx(flag)
      return i !== -1 && args[i + 1] ? args[i + 1] : null
    }
    const dryRun = args.includes('--dry-run')
    const feature = flagVal('--feature')

    const { root: cwd } = resolveCwdWithWorkspace(args)

    let result
    try {
      result = await runSync({ cwd, dryRun, feature })
    } catch (err) {
      console.error(`smartmemory sync failed: ${err.message}`)
      process.exit(1)
    }

    if (dryRun) {
      console.log(`smartmemory sync dry run: candidates=${result.ingested} skipped=${result.skipped} failed=${result.failed}`)
      process.exit(0)
    }

    const counts = `ingested=${result.ingested} unchanged=${result.unchanged} skipped=${result.skipped} failed=${result.failed}`
    await flushPending()
    if (result.failed > 0 || result.stoppedOnQuota) {
      const reason = result.stoppedOnQuota ? 'workspace quota reached' : 'item ingestion failed'
      console.error(`smartmemory sync failed: ${reason} (${counts})`)
      process.exit(1)
    }
    console.log(`smartmemory sync: ${counts}`)
    process.exit(0)
  }

  console.error(`Unknown smartmemory subcommand: ${sub}`)
  console.error('Usage:')
  console.error('  compose smartmemory sync [--dry-run] [--feature <CODE>]')
  process.exit(1)

} else if (cmd === 'metrics') {
  // ---------------------------------------------------------------------------
  // compose metrics [--since <duration|ISO>] [--feature <code>] [--json]
  // ---------------------------------------------------------------------------
  const { root: cwd } = resolveCwdWithWorkspace(args)
  let since = null
  let feature = null
  let json = false

  for (let index = 0; index < args.length; index++) {
    const arg = args[index]
    if (arg === '--json') {
      json = true
      continue
    }
    if (arg === '--since' || arg === '--feature') {
      const value = args[index + 1]
      if (!value || value.startsWith('--')) {
        console.error(`compose metrics: ${arg} requires a value`)
        process.exit(1)
      }
      if (arg === '--since') since = value
      else feature = value
      index++
      continue
    }
    console.error(`compose metrics: unknown flag ${arg}`)
    process.exit(1)
  }

  const { collectDispatchMetrics, renderDispatchMetrics } = await import('../lib/dispatch-metrics.js')
  const report = collectDispatchMetrics(cwd, { since, feature })
  if (json) process.stdout.write(`${JSON.stringify(report, null, 2)}\n`)
  else process.stdout.write(renderDispatchMetrics(report))
  process.exit(0)

} else if (cmd === 'process') {
  // ---------------------------------------------------------------------------
  // compose process publish [--out <file>]   (COMP-COCKPIT-13 U3)
  // Writes the pointer page: the 127.0.0.1 deep link to the Process view, a time and a fixed header, no data.
  // ---------------------------------------------------------------------------
  const sub = args[0]
  if (sub !== 'publish') {
    console.error('Usage: compose process publish [--out <file>]')
    process.exit(1)
  }
  let out = null
  for (let index = 1; index < args.length; index++) {
    const arg = args[index]
    if (arg === '--out') {
      const value = args[index + 1]
      if (!value || value.startsWith('--')) {
        console.error('compose process publish: --out requires a value')
        process.exit(1)
      }
      out = value
      index++
      continue
    }
    console.error(`compose process publish: unknown flag ${arg}`)
    process.exit(1)
  }
  const { buildPointer, detectSourceCheckout, renderPointerPage, writePointerPage, PublishRefused, DEFAULT_POINTER_FILE } = await import('../lib/process-publish.js')
  const { COMPOSE_HOME } = await import('../server/project-root.js')
  const { root: cwd } = resolveCwdWithWorkspace(args)
  let pointer
  try {
    pointer = buildPointer({ env: process.env, hasSourceCheckout: detectSourceCheckout(COMPOSE_HOME) })
  } catch (error) {
    if (!(error instanceof PublishRefused)) throw error
    console.error(`compose process publish: ${error.message}`)
    process.exit(2)
  }
  let target
  try {
    target = writePointerPage(resolve(out ?? join(cwd, DEFAULT_POINTER_FILE)), renderPointerPage(pointer))
  } catch (error) {
    console.error(`compose process publish: ${error.message}`)
    process.exit(1)
  }
  process.stdout.write(`${pointer.url}\n${pointer.generatedAt}\n${target}\n`)
  process.exit(0)

} else if (cmd === 'lesson-history') {
  try {
    const { root } = resolveCwdWithWorkspace(args)
    if (args.length) throw Error('Usage: compose lesson-history [--workspace=<id>]')
    const { readLessonEvidence } = await import('../lib/lesson-evidence.js')
    console.log(JSON.stringify(await readLessonEvidence(root)))
  } catch (error) {
    console.error('compose lesson-history: ' + error.message)
    process.exitCode = 1
  }

} else if (cmd === 'work-control') {
  try {
    const { workControlCli } = await import('../lib/work-control-cli.js')
    const result = await workControlCli(args)
    if (result !== undefined) console.log(JSON.stringify(result))
  } catch (err) {
    console.error('compose work-control: ' + err.message)
    process.exitCode = 1
  }
} else if (cmd === 'verify') {
  // ---------------------------------------------------------------------------
  // compose verify [--flow <id>] [--feature <CODE>] [--commit-sha <sha>] [--files-changed-from-stdin]
  // compose verify --show <CODE>                                   (COMP-VERIFY-FLOW-1)
  // Runs the project's declared user flows (.compose/compose.json verify.flows) the
  // way the completion gate does, or shows what a feature's latest completion proved.
  // Exit: 0 every flow passed (or --show found results), 1 a flow failed, 2 usage/config.
  // ---------------------------------------------------------------------------
  const vflags = {}
  for (let i = 0; i < args.length; i++) {
    const a = args[i]
    if (a === '--help' || a === '-h') { vflags.help = true; continue }
    if (a === '--files-changed-from-stdin') { vflags.stdin = true; continue }
    const m = /^--(flow|feature|show|commit-sha|workspace)(?:=(.*))?$/.exec(a)
    if (!m) { console.error(`compose verify: unknown argument ${a}`); process.exit(2) }
    const v = m[2] ?? args[++i]
    if (!v || v.startsWith('--')) { console.error(`compose verify: --${m[1]} requires a value`); process.exit(2) }
    vflags[m[1]] = v
  }
  if (vflags.help) {
    console.log('Usage: compose verify [--flow <id>] [--feature <CODE>] [--commit-sha <sha>] [--files-changed-from-stdin]')
    console.log('       compose verify --show <CODE>')
    console.log('')
    console.log('Runs the user flows declared in .compose/compose.json verify.flows (contracts/verify-config.schema.json).')
    console.log('A flow passes when it exits 0 AND prints every expected line. A PASS prints an ev:<id> receipt.')
    console.log('  --flow <id>                 run one flow (default: all, or those covering stdin\'s files)')
    console.log('  --feature <CODE>            file logs and receipts under that feature')
    console.log('  --commit-sha <sha>          the commit recorded beside each run (default: HEAD)')
    console.log('  --files-changed-from-stdin  run only the flows whose covers match these paths')
    console.log('  --show <CODE>               show the flows the feature\'s latest completion ran')
    process.exit(0)
  }
  const { root: cwd } = resolveCwdWithWorkspace(args)
  const vf = await import('../lib/verify-flows.js')

  if (vflags.show) {
    const code = vflags.show
    const { getCompletions } = await import('../lib/completion-writer.js')
    const { readEvidence } = await import('../lib/evidence.js')
    const all = getCompletions(cwd, { feature_code: code, limit: 500 }).completions
      .slice().sort((a, b) => String(a.recorded_at).localeCompare(String(b.recorded_at)))
    const latest = all[all.length - 1] || null
    let shown = 0
    if (!latest) {
      console.log(`${code}: no completion recorded`)
    } else {
      console.log(`${code}: latest completion ${latest.completion_id} recorded ${latest.recorded_at}`)
      const flows = Array.isArray(latest.verify_flows) ? latest.verify_flows : []
      if (!flows.length) console.log('  no declared user flow ran for this completion')
      for (const f of flows) {
        shown++
        console.log(`  ${f.verdict} ${f.id}  ${f.evidence_id || '(no receipt)'}  commit ${f.commit_sha || '(none)'}`)
        console.log(`    log: ${f.log}`)
        const rec = f.evidence_id ? readEvidence(f.evidence_id) : null
        if (f.evidence_id && !rec) console.log(`    receipt: ${f.evidence_id} is NOT in the evidence store`)
        else if (rec) {
          // Re-check the receipt's claim (the line is in the log it names). The store's
          // 15-minute freshness window applies when a receipt is minted, not to a later read.
          // Keys in the stored line are masked, in the log they are not.
          let held = false
          try { held = readFileSync(rec.evidence.log, 'utf8').split(/\r?\n/).some((l) => l.includes(rec.evidence.output_line) || maskSecrets(l).includes(rec.evidence.output_line)) } catch { held = false }
          console.log(held
            ? `    receipt: ${rec.id} re-checked: ${JSON.stringify(rec.evidence.output_line)} is in ${rec.evidence.log}`
            : `    receipt: ${rec.id} does NOT re-check: ${JSON.stringify(rec.evidence.output_line)} is not in ${rec.evidence.log}`)
        }
      }
    }
    // Runs after the latest completion (refused attempts, ad-hoc checks) are history, not proof.
    const after = vf.readRuns(cwd, code).filter((r) => !latest || r.started_at > latest.recorded_at)
    if (after.length) {
      console.log(`  later runs not bound to a completion (${after.length}):`)
      for (const r of after) console.log(`    ${r.verdict} ${r.id}${r.code ? ` ${r.code}` : ''}  ${r.started_at}  log: ${r.log}`)
    }
    process.exit(latest || after.length ? 0 : 1)
  }

  let cfg
  try {
    cfg = vf.loadVerifyConfig(cwd)
  } catch (e) {
    console.error(`compose verify: ${e.message}`)
    process.exit(2)
  }
  if (!cfg) {
    console.error(`compose verify: ${join(cwd, '.compose', 'compose.json')} declares no verify block; nothing to run`)
    process.exit(2)
  }
  let flows = cfg.flows
  if (vflags.flow) {
    flows = cfg.flows.filter((f) => f.id === vflags.flow)
    if (!flows.length) {
      console.error(`compose verify: no declared flow "${vflags.flow}" (declared: ${cfg.flows.map((f) => f.id).join(', ')})`)
      process.exit(2)
    }
  } else if (vflags.stdin) {
    const { createInterface } = await import('readline')
    const files = []
    for await (const line of createInterface({ input: process.stdin, crlfDelay: Infinity })) if (line.trim()) files.push(line.trim())
    // F-1: a flow whose covers match nothing would read as a correct "not touched".
    for (const w of vf.uncoveredFlowWarnings(cfg.flows, cwd, files)) console.log(w)
    const sel = vf.selectFlows(cfg.flows, files)
    console.log(sel.line)
    flows = sel.flows
  } else {
    console.log(`verify: running all ${cfg.flows.length} declared flow${cfg.flows.length === 1 ? '' : 's'}`)
  }
  let commitSha = vflags['commit-sha'] || null
  if (!commitSha) {
    const r = gitSync(['rev-parse', 'HEAD'], { cwd, encoding: 'utf8' })
    commitSha = r.status === 0 ? r.stdout.trim() : null
  }
  const results = await vf.runFlows(flows, { workspaceRoot: cwd, featureCode: vflags.feature, commitSha, onLine: (l) => console.log(l) })
  process.exit(results.every((r) => r.verdict === 'PASS') ? 0 : 1)

} else {
  console.error(`Unknown command: ${cmd}`)
  process.exit(1)
}

// ---------------------------------------------------------------------------
// Helper: build per-gate stats for `compose gates report`
// ---------------------------------------------------------------------------
function buildGateStats(entries, rubberStampMs = 3000) {
  const byGate = new Map()

  for (const e of entries) {
    const gid = e.gate_id
    if (!byGate.has(gid)) byGate.set(gid, [])
    byGate.get(gid).push(e)
  }

  const rows = []
  for (const [gate_id, gEntries] of byGate) {
    const n = gEntries.length
    const approve = gEntries.filter(e => e.decision === 'approve').length
    const deny = gEntries.filter(e => e.decision === 'deny').length
    const interrupt = gEntries.filter(e => e.decision === 'interrupt').length
    const durations = gEntries
      .map(e => e.duration_to_decide_ms)
      .filter(d => typeof d === 'number')
      .sort((a, b) => a - b)
    const median_ms = durations.length > 0
      ? durations[Math.floor(durations.length / 2)]
      : null
    const rubber_stamp_count = durations.filter(d => d < rubberStampMs).length
    const rubber_stamp_pct = n > 0 ? (rubber_stamp_count / n) * 100 : 0

    rows.push({
      gate_id,
      logged_decisions: n,
      approve_pct: n > 0 ? (approve / n) * 100 : 0,
      deny_pct:    n > 0 ? (deny    / n) * 100 : 0,
      interrupt_pct: n > 0 ? (interrupt / n) * 100 : 0,
      median_ms,
      rubber_stamp_pct,
    })
  }

  return rows.sort((a, b) => a.gate_id.localeCompare(b.gate_id))
}
