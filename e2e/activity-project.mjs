// Real assignment commands, real workspace-scoped service and a read-only
// browser. No mailbox routes or job programs are configured in this fixture.
import { expect } from '@playwright/test';
import { mkdirSync, writeFileSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { makeSandbox, startServer, startCockpit, stopAll } from '../scripts/flows/flow-env.mjs';
import { createWorkController } from '../lib/work-control.js';
import { digest } from '../lib/work-contracts.js';
import { writeFlow } from '../lib/flow-location.js';

function prepare(root, from = Math.floor(Date.now() / 60000) * 60000 - 360_000) {
  const workspace = 'ws', project = 'app';
  const at = min => new Date(from + min * 60000).toISOString();
  const dir = join(root, '.compose/data/work-control');
  mkdirSync(dir, { recursive: true });
  const policy = { controller: 'compose', workspace, project, policyRevision: 'v1', maxMinutes: 60,
    participants: { author: { routeRevision: 'a', roles: ['request', 'verify'] }, reviewer: { routeRevision: 'r', roles: ['review'] } } };
  const config = join(root, '.compose/compose.json');
  writeFileSync(config, JSON.stringify({ ...JSON.parse(readFileSync(config)), project: { name: project, lanes: [], modules: [] } }));
  writeFileSync(join(dir, 'policy.json'), JSON.stringify(policy));
  writeFileSync(join(root, 'brief.md'), 'A private brief');
  const step = (work, min, actor, change) => {
    const controller = createWorkController({ root, policy, actor, clock: () => new Date(at(min)) });
    return controller.execute({
      attempt: { assignment: 'export', revision: 1, attempt: 'attempt-' + work }, change,
      context: { subject: { workspace, project, work }, request: 'receipt-' + work, actor,
        baseVersion: controller.status(work).version, idempotencyKey: 'check-' + min },
    }).receipt;
  };
  const offer = work => step(work, 0, 'author', {
    op: 'offer', participant: 'reviewer', permission: 'review', returnTo: 'author', acceptBy: at(30),
    criteria: ['A receipt'], deliverable: 'Review ' + work, input: { locator: 'brief.md', sha256: digest('A private brief') },
    plan: null, routeRevision: 'r', policyRevision: 'v1', workflowRevision: 'w' });
  const sent = offer('TEST-EXPORT');
  const delivered = step('TEST-EXPORT', 1, 'compose', { op: 'delivered', transportReceipt: 'test-delivery' });
  const accept = () => step('TEST-EXPORT', 2, 'reviewer', { op: 'accept', firstStep: 'Read the export', firstEvidenceBy: at(30) });
  const progress = () => {
    const finding = 'TEST-EXPORT first review finding';
    writeFileSync(join(root, 'finding.md'), finding);
    return step('TEST-EXPORT', 3, 'reviewer', { op: 'progress', checkAt: at(30),
      evidence: { locator: 'finding.md', sha256: digest(finding) } });
  };
  return { accept, offer, sent, delivered, progress, visit: { workspace, from, until: from + 360000 },
    journal: join(dir, 'events.jsonl') };
}

export async function run(page, body, seed, { from, queue } = {}) {
  const sb = makeSandbox('test-replay'), taken = new Set();
  let server, dev;
  try {
    const fixture = prepare(sb.ws, from);
    seed?.(sb.ws, fixture);
    const queues = join(sb.ws, 'queues');
    mkdirSync(queues, { recursive: true });
    writeFileSync(join(queues, 'sample-units.json'), JSON.stringify({ units: queue?.(fixture) ?? {
      'TEST-EXPORT': { state: 'review', ready_at: fixture.sent.at, title: 'Export accounts' },
    } }));
    const previous = process.env.COMPOSE_PROCESS_QUEUES_DIR;
    try {
      process.env.COMPOSE_PROCESS_QUEUES_DIR = queues;
      server = await startServer(sb, taken);
    } finally {
      if (previous === undefined) delete process.env.COMPOSE_PROCESS_QUEUES_DIR;
      else process.env.COMPOSE_PROCESS_QUEUES_DIR = previous;
    }
    if (process.env.COMPOSE_PACKAGED_UI !== '1') dev = await startCockpit(sb, server, taken);
    const base = (dev || server).base;
    const errors = [], writes = [];
    page.on('pageerror', error => errors.push(error.message));
    page.on('request', req => {
      if (!['GET', 'HEAD'].includes(req.method()) &&
          /\/api\/(work-control|agent|launch|builds|vision\/gates|fleet\/owner-answer)/.test(req.url())) writes.push(req.url());
    });
    page.setDefaultTimeout(12000);
    const open = async visit => page.goto(base + '/' + writeFlow('', visit));
    const area = page.getByRole('region', { name: 'Activity Replay' });
    await body({ ...fixture, base, open, area });
    expect(errors).toEqual([]);
    expect(writes).toEqual([]);
  } finally { stopAll(dev?.child, server?.child); sb.remove(); }
}
