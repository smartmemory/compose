#!/usr/bin/env node
// lib/records-cli.js — COMP-RECORDS-STORE-1
//
// The records store (lib/records.js) from a shell, for ops scripts (through
// ops claude/scripts/records_client.py) and for a person.
//
//   node lib/records-cli.js open       --kind ask|decision|job|unit --title <t> [--text <x>] [--id <id>] [--key name=value]... [--why <w>]
//   node lib/records-cli.js transition <id> <open|done|void> [--why <w>] [--successor <s>]
//   node lib/records-cli.js void       <id> --why <w> [--successor <s>]
//   node lib/records-cli.js attach     <id> <ev:id> [--note <n>]
//   node lib/records-cli.js list       [--kind k] [--state s] [--key name=value]...
//   node lib/records-cli.js read       <id>
//   node lib/records-cli.js migrate    (live-state orders -> decision records, idempotent)
//   node lib/records-cli.js mirror-drain   (send queued decision/ask entries to SmartMemory, in order)
//   node lib/records-cli.js mirror-status  (queued, pending and sent counts)
//   node lib/records-cli.js mirror-backfill (queue every decision/ask record not yet mirrored; no network, idempotent)
//   every command: [--root <ws>] [--json] [--now <iso>]; writers: --by <who> (else COMPOSE_SESSION_NAME)
//
// Root: --root, else COMPOSE_RECORDS_ROOT, else the Compose workspace at or above the cwd.
// Exit 0 ok; 2 refused (one line on stderr naming the id, its state and why; with
// --json also {"ok":false,"refused":{...}} on stdout); 1 error.
// State writers on ask and decision records (open, transition, void, and migrate, which
// writes decisions) are refused to the implementer and reviewer profiles
// (COMPOSE_SESSION_PROFILE), the rule the live-state writers use: a spawned worker never
// decides or voids an owner's ask or order. Job and unit records, and attach (which never
// changes a state), stay open to every profile, so a job's own wrapper can record it.
// Mirror (COMP-RECORDS-SM-MIRROR-1, off unless `smartmemory.enabled` and `records_mirror`):
// a write queues its decision/ask records; run from a shell, a write then tries one drain,
// and a failed send is one WARNING on stderr, never a failed write (exit stays 0). The key is
// held by the Compose API server only (COMP-RECORDS-SM-DRAIN-1), so when this shell has no
// key the write does not try a drain at all: the server's drainer sends the queue.
// mirror-backfill is a guarded writer (orchestrator profile only), like migrate.

import { realpathSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { ownerOrderWriterDenial, resolveProfile } from '../server/mcp-tool-policy.js';
import {
  RecordsError, attachEvidence, listRecords, openRecord, readRecord, recordsDataDir, transitionRecord, voidRecord,
} from './records.js';
import { backfillMirror, drainMirror, mirrorConfig, mirrorStatus } from './records-sm-mirror.js';
import { migrateLiveStateToRecords } from './state-migrations.js';

const FLAGS = new Set(['root', 'kind', 'title', 'text', 'id', 'key', 'why', 'successor', 'note', 'state', 'by', 'now']);
const WRITERS = new Set(['open', 'transition', 'void', 'attach', 'migrate']);
const GUARDED_KINDS = new Set(['ask', 'decision', 'observation', 'discussion', 'release', 'learning']);

/** The kind and state a state write touches (kind null: not a guarded write, or an unknown id the op itself will refuse). */
function guardedTarget(cmd, opts, dataDir) {
  if (cmd === 'migrate' || cmd === 'mirror-backfill') return { kind: 'decision', state: null };
  if (cmd === 'open') return { kind: opts.kind, state: null };
  if (cmd !== 'transition' && cmd !== 'void') return { kind: null, state: null };
  try { const r = readRecord(dataDir, opts.pos[0]); return { kind: r.kind, state: r.state }; } catch { return { kind: null, state: null }; }
}
const COMMANDS = ['open', 'transition', 'void', 'attach', 'list', 'read', 'migrate', 'mirror-drain', 'mirror-status', 'mirror-backfill'];
const POSITIONAL = { transition: 2, void: 1, attach: 2, read: 1 };

export function parseArgs(argv) {
  const [cmd, ...rest] = argv;
  const opts = { pos: [], keys: {} };
  for (let i = 0; i < rest.length; i++) {
    const a = rest[i];
    if (a === '--json') { opts.json = true; continue; }
    if (!a.startsWith('--')) { opts.pos.push(a); continue; }
    const k = a.slice(2);
    if (!FLAGS.has(k)) throw new RecordsError(`unknown flag --${k}`, 'usage');
    if (i + 1 >= rest.length) throw new RecordsError(`--${k} needs a value`, 'usage');
    const v = rest[++i];
    if (k === 'key') {
      const eq = v.indexOf('=');
      if (eq < 1) throw new RecordsError('--key takes name=value', 'usage');
      opts.keys[v.slice(0, eq)] = v.slice(eq + 1);
    } else opts[k] = v;
  }
  const want = POSITIONAL[cmd] ?? 0;
  if (opts.pos.length !== want) throw new RecordsError(`${cmd ?? '(none)'} takes ${want} positional argument(s), got ${opts.pos.length}`, 'usage');
  return { cmd, opts };
}

function human(cmd, res) {
  if (cmd === 'list') return res.records.map((r) => `${r.id}\t${r.kind}\t${r.state}\t${r.title}`).join('\n') || '(no records)';
  if (cmd === 'migrate') {
    return `migrated: ${res.created.length} created, ${res.voided.length} voided, ${res.done.length} done; ` +
      `active before ${res.active_before}, after ${res.active_after}${res.warnings.length ? '\n' + res.warnings.join('\n') : ''}`;
  }
  const r = res.record;
  const lines = [`${r.id} ${r.kind} ${r.state}: ${r.title}`];
  for (const t of r.transitions) lines.push(`  ${t.at} ${t.from ?? '-'} -> ${t.to} by ${t.by}${t.why ? `: ${t.why}` : ''}${t.successor ? ` (successor ${t.successor})` : ''}`);
  for (const e of r.evidence) lines.push(`  evidence ${e.ev} ${e.at} by ${e.by}${e.note ? `: ${e.note}` : ''}`);
  if (res.warning) lines.push(res.warning);
  return lines.join('\n');
}

export function run(argv, { now: nowIn = new Date(), env = process.env, cwd = process.cwd() } = {}) {
  const { cmd, opts } = parseArgs(argv);
  if (!cmd || !COMMANDS.includes(cmd)) {
    throw new RecordsError(`unknown command: ${cmd ?? '(none)'} (${COMMANDS.join(' | ')})`, 'usage');
  }
  const now = opts.now !== undefined ? new Date(opts.now) : nowIn;
  if (Number.isNaN(now.getTime())) throw new RecordsError('--now must be an ISO date-time', 'usage');
  const dataDir = recordsDataDir({ root: opts.root, env, cwd });
  const target = guardedTarget(cmd, opts, dataDir);
  if (GUARDED_KINDS.has(target.kind)) {
    const why = ownerOrderWriterDenial(`records ${cmd} (${target.kind})`, resolveProfile(env.COMPOSE_SESSION_PROFILE, null));
    if (why) throw new RecordsError(why, 'denied', { id: opts.pos[0] ?? opts.id ?? null, state: target.state });
  }
  if (cmd === 'open' && opts.kind === 'release') throw new RecordsError('a release is recorded with `compose release`, which checks what it is made from', 'denied', { id: opts.id ?? null, state: null });
  if (cmd === 'open' && opts.kind === 'learning') throw new RecordsError('a lesson comparison is saved with Save a baseline in the lesson history, which checks its results', 'denied', { id: opts.id ?? null, state: null });
  const by = opts.by || env.COMPOSE_SESSION_NAME;
  if (WRITERS.has(cmd) && cmd !== 'migrate' && !by) throw new RecordsError('--by <who> is required (or COMPOSE_SESSION_NAME)', 'usage');
  const [p1, p2] = opts.pos;
  if (cmd === 'mirror-drain') return drainMirror(dataDir).then((r) => (opts.json ? JSON.stringify({ ok: true, ...r }) : mirrorLine(r)));
  let res;
  switch (cmd) {
    case 'open':
      res = openRecord(dataDir, { id: opts.id, kind: opts.kind, title: opts.title, text: opts.text, keys: opts.keys, by, why: opts.why }, { now });
      break;
    case 'transition':
      res = transitionRecord(dataDir, { id: p1, to: p2, by, why: opts.why, successor: opts.successor }, { now });
      break;
    case 'void':
      res = voidRecord(dataDir, { id: p1, why: opts.why, by, successor: opts.successor }, { now });
      break;
    case 'attach':
      res = attachEvidence(dataDir, { id: p1, ev: p2, note: opts.note, by }, { now, evidenceStore: env.COMPOSE_EVIDENCE_STORE });
      break;
    case 'list':
      res = { records: listRecords(dataDir, { kind: opts.kind, state: opts.state, keys: opts.keys }) };
      break;
    case 'read':
      res = { record: readRecord(dataDir, p1) };
      break;
    case 'migrate':
      res = migrateLiveStateToRecords(dataDir, { now, ...(opts.by ? { by: opts.by } : {}) });
      break;
    case 'mirror-backfill': {
      const b = backfillMirror(dataDir, { now });
      return opts.json ? JSON.stringify({ ok: true, ...b })
        : b.enabled ? `mirror backfill: ${b.queued} queued, ${b.already_queued} already queued, ${b.already_sent} already sent (${b.records} decision/ask records)`
          : `mirror off: nothing queued (${b.records} decision/ask records)`;
    }
    case 'mirror-status': {
      const st = mirrorStatus(dataDir);
      return opts.json ? JSON.stringify({ ok: true, ...st })
        : `mirror ${st.enabled ? 'on' : 'off'}: ${st.queued} queued, ${st.pending} pending, ${st.sent_records} record(s) sent${st.pending ? `\n${st.pending_ids.join('\n')}` : ''}`;
    }
  }
  return opts.json ? JSON.stringify({ ok: true, ...res }) : human(cmd, res);
}

function mirrorLine(r) {
  if (!r.enabled) return `mirror off: nothing sent (${r.left} queued)`;
  if (r.locked) return 'mirror: another drain is running; nothing sent';
  return `mirror: ${r.sent} sent, ${r.skipped} skipped, ${r.left} left${r.failed ? ` (stopped at ${r.failed})` : ''}`;
}

/**
 * After a state write from a shell: one drain attempt when the mirror is on. Never
 * throws and never changes the exit code; a failure is the drain's one WARNING.
 */
export async function postWriteDrain(argv, { env = process.env, cwd = process.cwd() } = {}) {
  const cmd = argv[0];
  if (!['open', 'transition', 'void', 'migrate'].includes(cmd)) return null;
  try {
    const { opts } = parseArgs(argv);
    const dataDir = recordsDataDir({ root: opts.root, env, cwd });
    const { enabled, cfg } = mirrorConfig(dataDir);
    if (!enabled) return null;
    if (!cfg.apiKeyEnv || !env[cfg.apiKeyEnv]) return null; // no key in this shell: the API server's drainer sends it
    return await drainMirror(dataDir, { warn: (m) => process.stderr.write(m + '\n') });
  } catch (err) {
    process.stderr.write(`[records-mirror] WARNING: drain after ${cmd} failed (${err.message}); entries stay queued\n`);
    return null;
  }
}

/** Exit code and output streams for an error (refused = 2, anything else = 1). */
export function failure(err, json) {
  const refused = err instanceof RecordsError && err.refused;
  const line = refused
    ? `records: refused ${err.id ?? '-'} state=${err.state ?? 'none'}: ${err.message}`
    : `records: error: ${err.message}`;
  const out = json ? JSON.stringify(refused
    ? { ok: false, refused: { id: err.id, state: err.state, code: err.code, why: err.message } }
    : { ok: false, error: { code: err.code ?? null, why: err.message } }) : null;
  return { code: refused ? 2 : 1, line, out };
}

function invokedDirectly() {
  try { return Boolean(process.argv[1]) && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url)); } catch { return false; }
}
if (invokedDirectly()) {
  const argv = process.argv.slice(2);
  try {
    process.stdout.write(await run(argv) + '\n');
  } catch (err) {
    const f = failure(err, argv.includes('--json'));
    process.stderr.write(f.line + '\n');
    if (f.out) process.stdout.write(f.out + '\n');
    process.exit(f.code);
  }
  await postWriteDrain(argv);
}
