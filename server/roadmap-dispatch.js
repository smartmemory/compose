// Workspace-bound planning client for the existing local ops launcher.
import { realpathSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { capture } from '../lib/roadmap-reader/snapshot.js';
import { projectRoadmap } from '../lib/roadmap-reader/relationships.js';
import { hash } from '../lib/roadmap-journal.js';
import { writableProjects } from '../lib/roadmap-service.js';
import { readActivity } from '../lib/roadmap-activity.js';
import { openLocalWork } from '../lib/work-control-host.js';
import { entryHold, executionLinks, deliveryHold, occupiedKeys, resourceHold } from '../lib/roadmap-dispatch.js';
import { launchReceipts, claimStart, finishStart } from '../lib/roadmap-launch-receipts.js';
import { buildArgv, planWords, parseLauncherResult } from '../lib/launch-scope.js';
import { resolveFleetReaders, readStratum } from './fleet-routes.js';

function workspace(req, cfg) {
  const { root, id } = req.workspace ?? {};
  if (!root || !id || req.get('X-Compose-Workspace-Id') !== id || realpathSync(root) !== realpathSync(cfg.cwd))
    throw Error('This workspace has no bound ops launcher');
  return realpathSync(root);
}

function checkFeature(data, body, root, entries) {
  const row = data.features.find((r) => r.id === body.feature);
  if (!row || !writableProjects(root, data).includes(row.project))
    throw Error('No authorized project for this feature');
  const records = new Map([...data.features, ...data.references].map((f) => [f.id, f]));
  if (
    row.depends_on.some((id) => {
      const dep = records.get(id);
      return (
        !dep || dep.ambiguous || dep.invalidRecord || !['COMPLETE', 'DONE', 'LANDED', 'SHIPPED'].includes(dep.status)
      );
    })
  )
    throw Error('Unfinished or uncertain dependency');
  const work = openLocalWork(root, { system: true });
  const handoffs = work && { roadmapProject: work.roadmapProject, records: work.monitoring().records };
  const links = executionLinks(data, handoffs ?? {}, entries);
  // Check every disputed observation, including units beyond the ten displayed examples.
  let unresolved = false;
  const activity = readActivity(root, data, Date.now(), (unit, kind) => {
    if (
      (unit === body.unit || links.byFeature.get(row.id)?.has(unit)) &&
      ['running', 'requested', 'queued'].includes(kind)
    )
      unresolved = true;
  });
  const hold =
    deliveryHold(row, links, activity.rows) || resourceHold(row.id, occupiedKeys(data, links, activity.rows));
  if (hold) throw Error(hold);
  if (activity.coverage === 'unknown' || activity.replayError) throw Error('Refresh activity before starting work');
  if (unresolved || activity.invalid) throw Error('An unverified attempt needs review');
  return { row, links };
}

async function proposal(root, body, ctx) {
  const { cfg, load, brief, env } = ctx;
  const { entries, sources } = await load();
  if (!sources.readable) throw Error('Unit queue is incomplete');
  const entry = entries.find((e) => e.id === body.unit);
  if (!entry) throw Error('No filed unit available');
  const fleet = await readStratum(resolveFleetReaders(env), env);
  if (!Number.isInteger(fleet.max) || fleet.count !== fleet.jobs.length || fleet.count >= fleet.max)
    throw Error('No confirmed free fleet slot');
  if (fleet.jobs.some((j) => j.session === entry.lane || j.label === entry.label)) throw Error('Lane already occupied');
  const content = await brief(entry.id);
  if (!content) throw Error('Launch brief unavailable');
  const data = projectRoadmap(capture(root).data);
  if (data.workspace !== body.workspace || data.revision !== body.revision)
    throw Error('Roadmap changed. Reload before starting.');
  const { row, links } = checkFeature(data, body, root, entries);
  const hold = entryHold(entry, row.id, links);
  if (hold) throw Error(hold);
  const argv = buildArgv(entry, cfg);
  const words = planWords(entry, argv);
  const summary = {
    workspace: data.workspace,
    revision: data.revision,
    feature: row.id,
    unit: entry.id,
    model: entry.model,
    lane: entry.lane,
    wave: words.wave,
    request: body.request ?? randomUUID(),
    expires: body.expires ?? Date.now() + 120000,
  };
  const digest = hash([summary, argv, content, entry.roadmapId, entry.hold?.decision, row.build_requirements]);
  return { summary: { ...summary, digest }, argv, words };
}

async function start(root, input, ctx) {
  const previous = launchReceipts(root).find((r) => r.request === input.request);
  if (previous) {
    if (
      previous.digest !== input.digest ||
      previous.workspace !== input.workspace ||
      previous.feature !== input.feature ||
      previous.unit !== input.unit
    )
      throw Error('Start request changed');
    return previous;
  }
  if (!Number.isSafeInteger(input.expires) || input.expires < Date.now() || input.expires > Date.now() + 120000)
    throw Error('Preview expired. Check readiness again.');
  const { summary, argv } = await proposal(root, input, ctx);
  if (summary.digest !== input.digest || summary.expires < Date.now()) throw Error('Launch changed. Preview again.');
  const same = claimStart(root, summary);
  if (same) return same;
  const result = await ctx.execute(argv);
  const answer = parseLauncherResult(result);
  if (answer.ok) return finishStart(root, input.request, { state: 'accepted', job: answer.job.label });
  // Only an explicit refusal permits a fresh proposal. Timeouts and malformed responses are indeterminate.
  const refused = result.stdout
    .trim()
    .split('\n')
    .reverse()
    .find((l) => l.trim().startsWith('{'));
  if (refused && JSON.parse(refused).refused === true)
    return finishStart(root, input.request, { state: 'refused', reason: answer.refusal.reason });
  return launchReceipts(root).find((r) => r.request === input.request);
}

export function attachRoadmapDispatch(app, ctx) {
  const route = '/api/roadmap/execution';
  let reading;
  app.get(route, async (req, res) => {
    res.set('Cache-Control', 'no-store');
    try {
      const root = workspace(req, ctx.cfg);
      // Share only overlapping reads. Approval and start always read the launcher again.
      reading ??= ctx.load().finally(() => {
        reading = null;
      });
      const { entries, sources } = await reading;
      res.json({
        workspace: req.workspace.id,
        at: new Date().toISOString(),
        entries,
        complete: sources.readable === true,
        disputed: sources.disputed,
        receipts: launchReceipts(root),
      });
    } catch {
      res.status(409).json({ error: 'No current launch reading for this workspace' });
    }
  });
  for (const op of ['preview', 'start'])
    app.post(route + '/' + op, ctx.guard, async (req, res) => {
      res.set('Cache-Control', 'no-store');
      try {
        const root = workspace(req, ctx.cfg),
          body = req.body;
        const fields = [
          'workspace',
          'revision',
          'feature',
          'unit',
          ...(op === 'start' ? ['request', 'expires', 'digest'] : []),
        ];
        if (
          !body ||
          body.workspace !== req.workspace.id ||
          Object.keys(body).some((k) => !fields.includes(k)) ||
          fields.some((k) => k !== 'expires' && (typeof body[k] !== 'string' || !body[k]))
        )
          throw Error('Invalid start request');
        if (op === 'preview') {
          const { summary, words } = await proposal(root, body, ctx);
          return res.json({ summary, words });
        }
        return res.json(await ctx.exclusive(() => start(root, body, ctx)));
      } catch (error) {
        return res.status(409).json({
          error: error.code ? 'Execution checks unavailable. Check the receipt before retrying.' : error.message,
        });
      }
    });
}
