#!/usr/bin/env node
/**
 * lib/work-plan-cli.js — the door ops tools use to write and read plan records (COMP-PLAN-RECORD-BUILD-1).
 *
 *   node lib/work-plan-cli.js create --root <workspace> <json|->        (op create or import only)
 *   node lib/work-plan-cli.js change --root <workspace> <json|->        (any op; `-` = JSON lines on stdin)
 *   node lib/work-plan-cli.js show <plan-id> --root <workspace> [--json]
 *   node lib/work-plan-cli.js list --root <workspace> [--json] [--full]   (--full: every plan view without its log, one call)
 *
 * create/change print one result line per request (contract `result`): accepted | unchanged | refused | invalid.
 * Exit 0 when every request was accepted or unchanged, 2 when any was refused or invalid (or show found no plan or a
 * corrupt one), 1 on bad usage. The root is always explicit (ops passes the fleet workspace), like launch-events-cli.js.
 */
import { readFileSync, realpathSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { applyChange, listPlans, loadWorkPlanConfig, readPlan, WorkPlanCorrupt } from './work-plan.js';

const USAGE = 'usage: work-plan-cli.js create|change --root <dir> <json|-> | show <plan-id> --root <dir> [--json] | list --root <dir> [--json] [--full]\n';

function opt(argv, name) {
  const i = argv.indexOf(name);
  return i >= 0 ? argv[i + 1] : undefined;
}

function positional(argv) {
  const out = [];
  for (let i = 1; i < argv.length; i++) {
    if (argv[i] === '--root') { i++; continue; }
    if (argv[i] === '--json' || argv[i] === '--full') continue;
    out.push(argv[i]);
  }
  return out;
}

function showText(v) {
  const lines = [`plan ${v.plan_id} v${v.version}${v.unit ? ` (unit ${v.unit})` : ''}${v.source ? ` from ${v.source.file}:${v.source.line}` : ''}`];
  for (const s of v.steps) {
    const deps = s.depends_on.map((d) => (s.depends_on_notes?.[d] ? `${d} (${s.depends_on_notes[d]})` : d)).join(', ') || '-';
    const job = s.job ? `  job ${s.job.label}${s.job.ended ? ' (ended)' : ''}` : '';
    lines.push(`  ${s.step}  [${s.state_kind}] ${s.state}  <- ${deps}${job}`);
  }
  lines.push(`order: ${v.order.join(', ')}`);
  lines.push(`ready: ${v.ready.join(', ') || '-'}`);
  lines.push(`blocked: ${v.blocked.map((b) => `${b.step} (waiting on ${b.waiting_on.join(', ')})`).join('; ') || '-'}`);
  lines.push(`log: ${v.log.length}`);
  for (const r of v.log) lines.push(`  v${r.version} ${r.ts} ${r.by}: ${r.summary}${r.reason ? ` — ${r.reason}` : ''}`);
  return `${lines.join('\n')}\n`;
}

export function main(argv = process.argv.slice(2), io = { out: process.stdout, err: process.stderr, stdin: () => readFileSync(0, 'utf8') }) {
  const [cmd] = argv;
  const root = opt(argv, '--root');
  const json = argv.includes('--json');
  if (!root || !['create', 'change', 'show', 'list'].includes(cmd)) { io.err.write(USAGE); return 1; }
  for (const w of loadWorkPlanConfig(root).warnings) io.err.write(`${w}\n`);
  if (cmd === 'list') {
    const full = argv.includes('--full');
    const rows = listPlans(root, { full });
    const count = (x) => (Array.isArray(x) ? x.length : x);
    io.out.write(json ? `${JSON.stringify(rows)}\n` : rows.map((r) => (r.error ? `${r.file}  ERROR ${r.error}` : `${r.plan_id}  v${r.version}  steps=${count(r.steps)} ready=${count(r.ready)}`)).join('\n') + (rows.length ? '\n' : ''));
    return rows.some((r) => r.error) ? 2 : 0;
  }
  const args = positional(argv);
  if (cmd === 'show') {
    if (args.length !== 1) { io.err.write(USAGE); return 1; }
    let v;
    try { v = readPlan(root, args[0]); } catch (e) {
      if (!(e instanceof WorkPlanCorrupt)) throw e;
      io.err.write(`WARNING work-plan: ${e.message}\n`);
      return 2;
    }
    if (!v) { io.err.write(`no plan ${args[0]}\n`); return 2; }
    io.out.write(json ? `${JSON.stringify(v)}\n` : showText(v));
    return 0;
  }
  if (args.length !== 1) { io.err.write(USAGE); return 1; }
  const texts = args[0] === '-' ? io.stdin().split('\n').filter((l) => l.trim()) : [args[0]];
  let worst = 0;
  for (const text of texts) {
    let req;
    let r;
    try { req = JSON.parse(text); } catch (e) { r = { status: 'invalid', errors: [`not JSON: ${e.message}`] }; }
    if (!r && cmd === 'create' && !['create', 'import'].includes(req?.op)) r = { status: 'invalid', plan_id: req?.plan_id, errors: ['create takes op create or import; use change'] };
    if (!r) r = applyChange(root, req, io.now ? { now: io.now } : {});
    io.out.write(`${JSON.stringify(r)}\n`);
    if (r.status === 'refused' || r.status === 'invalid') worst = 2;
  }
  return worst;
}

const _self = fileURLToPath(import.meta.url);
let _entry = null;
try { _entry = process.argv[1] && realpathSync(process.argv[1]); } catch { _entry = null; }
if (_entry === _self) process.exitCode = main();
