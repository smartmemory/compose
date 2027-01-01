// One readable, disposable project for the browser cases of workflows 039-101 (plan paths).
// Real records on disk only: roadmap text, feature folders, work list, unit folders, work map.
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { gitSync } from './git-sandbox.js';

export const FEATURES = [
  ['EXPORT-STORE-1', 'Keep export files in the customer region', 'IN_PROGRESS'],
  ['EXPORT-ACCOUNT-1', 'Region setting on every account', 'COMPLETE'],
  ['EXPORT-NOTICE-1', 'Tell people when an export is ready', 'PLANNED'],
  ['BILL-RECEIPT-1', 'Send a receipt after payment', 'PLANNED'],
  ['BILL-REFUND-1', 'Refund a single invoice line', 'PLANNED'],
];

const NEEDS = { 'EXPORT-STORE-1': ['EXPORT-ACCOUNT-1'], 'EXPORT-NOTICE-1': ['EXPORT-STORE-1'] };

const WORK_MAP = `# Work map

| # | Block | State | Next | Waits on | Source |
|---|---|---|---|---|---|
| 1 | Regional exports | ACTIVE | storage | nothing | here |
| 2 | Billing | ACTIVE | receipts | nothing | here |
`;

function roadmap() {
  const entry = ([id, title, status]) => `### ${id} — ${title}\n**Status:** ${status} · **Priority:** P1\n\nWhy: ${title.toLowerCase()}.\n`;
  return '# Roadmap\n\n## Active Development\n\n' + FEATURES.map(entry).join('\n');
}

export function preparePlanProject(root) {
  const put = (name, text) => {
    mkdirSync(join(root, name, '..'), { recursive: true });
    writeFileSync(join(root, name), typeof text === 'string' ? text : JSON.stringify(text, null, 2));
  };
  put('.compose/compose.json', { workspaceId: 'test-plan-paths', version: 2, ops_root: 'ops',
    paths: { roadmap: 'docs/ROADMAP.md' }, capabilities: { stratum: false, lifecycle: false, guard: false } });
  mkdirSync(join(root, '.compose/data'), { recursive: true });
  put('docs/ROADMAP.md', roadmap());
  for (const [code, description, status] of FEATURES) {
    const links = (NEEDS[code] ?? []).map((to_code) => ({ kind: 'depends_on', to_code }));
    put(`docs/features/${code}/feature.json`, { code, description, status, priority: 'P1', level: 'feature', links });
    put(`docs/features/${code}/plan.md`, `# ${code} plan\n\n1. Write the test for ${description.toLowerCase()}.\n2. Build it.\n`);
  }
  put('ops/status/work-map.md', WORK_MAP);
  put('ops/status/work-map.blocks.json', { _not_sure: { ids: [] }, 1: { roadmap: ['EXPORT-'] }, 2: { roadmap: ['BILL-'] } });
  put('ops/queues/product-units.json', { units: {
    'EXPORT-STORE-1': { title: 'Pick the storage region', state: 'held', filed_at: '2026-12-20T02:00:00Z', ready_at: '2026-12-30T02:00:00Z' },
    'EXPORT-NOTICE-1': { title: 'Write the ready notice', state: 'filed', filed_at: '2026-12-22T02:00:00Z' },
    'BILL-RECEIPT-1': { title: 'Receipt template', state: 'filed', filed_at: '2026-12-22T02:00:00Z' },
  } });
  put('ops/units/EXPORT-STORE-1/brief.md', '# EXPORT-STORE-1: pick the storage region\n\nStore each export in the region of its account.\n');
  put('ops/units/EXPORT-STORE-1/report.md', 'Region table drafted. The account setting is read.\n\nVERDICT: NOT-DONE waiting for the region list\n');
  put('.compose/initiative-graph.json', { title: 'Release', sources: [{ name: 'app', repo: root, refs: ['main'] }],
    trees: [{ name: 'Regional exports ready', roots: ['EXPORT-NOTICE-1'], end: 'EXPORT-NOTICE-1' }] });
  commitProject(root);
  return root;
}

function commitProject(root) {
  const env = { GIT_AUTHOR_NAME: 'Sample', GIT_AUTHOR_EMAIL: 'sample@example.invalid',
    GIT_COMMITTER_NAME: 'Sample', GIT_COMMITTER_EMAIL: 'sample@example.invalid' };
  const git = (...args) => gitSync(root, args, { env });
  git('init', '-q', '-b', 'main');
  git('add', '-A');
  git('commit', '-qm', 'Sample project');
}

/** Every file of the project with a content hash, to show what a reading changed. */
export function snapshot(root) {
  const out = {};
  const walk = (dir) => {
    for (const name of readdirSync(dir)) {
      if (name === '.git') continue;
      const path = join(dir, name);
      if (statSync(path).isDirectory()) walk(path);
      else out[relative(root, path)] = createHash('sha256').update(readFileSync(path)).digest('hex').slice(0, 16);
    }
  };
  walk(root);
  return out;
}

export function changed(before, after) {
  return [...new Set([...Object.keys(before), ...Object.keys(after)])].filter((name) => before[name] !== after[name]).sort();
}
