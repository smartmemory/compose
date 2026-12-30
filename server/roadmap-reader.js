import { withCheckouts } from './attempt-checkouts.js';
import { heldInitiative } from './initiative-paths-routes.js';
import { sourceRevision, withOwnership } from '../lib/roadmap-reader/membership.js';
// Local, workspace-bound reads only. The client must present its original cut for follow-up reads.
import { writableProjects, completionReview } from '../lib/roadmap-service.js';
import { exportRelationships } from '../lib/roadmap-reader/relationships.js';
import { documentAt } from '../lib/roadmap-reader/snapshot.js';

import { readerCuts, run, captureCut } from './roadmap-cuts.js';
import { activityScope, attachActivityReplay } from './activity-replay.js';
import { refusedQuery } from './known-query.js';
import { deriveId } from '../lib/discover-workspaces.js';
import { realpathSync } from 'node:fs';
import { checkedPlan } from '../lib/roadmap-reader/plan-contract.js';
import { childLinks } from '../lib/roadmap-reader/child-links.js';
import { bindRoadmaps, comparisonPeers, namedBy } from '../lib/roadmap-reader/composition.js';
import { describeMember, filterNote, historyFilter, HISTORY_FILTERS, membersOf, recordedIds, sourceNamed } from './roadmap-member-history.js';
import { itemStatusOf } from '../lib/item-statuses.js';
import { withShown } from '../lib/shown-status.js';
import { portfolioSources } from './roadmap-sources.js';
import { noRoadmapYet, NO_ROADMAP_YET } from '../lib/roadmap-start.js';
import { PENDING_FILING } from '../lib/roadmap-journal.js';

export function attachLocalReader(app, workspaces, env = process.env) {
  let sources;
  try {
    sources = portfolioSources(workspaces, env.COMPOSE_ROADMAP_SOURCES);
  } catch {
    // The missing path may have its own configured ID. Basenames and the
    // default registry cannot prove which workspace the operator selected.
    console.warn('[compose] Portfolio unavailable. Check COMPOSE_ROADMAP_SOURCES and restart.');
    sources = { sourceConfigFailed: true };
  }
  // Every start asks the same projects. The build routes sit on the routers of the workspaces, not on the app.
  app.locals.resolveWorkspace = sources.resolveKnownWorkspace;
  if (workspaces.locals) workspaces.locals.resolveWorkspace = sources.resolveKnownWorkspace;
  attachReader(app, sources);
}

const PAGE = 10;

/** An enrolled roadmap kept its old text under old IDs. Every place in a committed plan that names one says today's ID. */
function currentNames(value, resolve) {
  if (!resolve) return value;
  const name = (id) => resolve.get(id) ?? id;
  const row = (r) => r && { ...r, depends_on: r.depends_on.map(name).sort() };
  const change = (c) => ({ ...c, id: name(c.id), before: row(c.before), after: row(c.after) });
  return {
    ...value,
    ...(value.changes && { changes: value.changes.map(change) }),
    ...(value.omitted && { omitted: value.omitted.map(name) }),
    ...(value.earlier && { earlier: value.earlier.map((r) => ({ ...row(r), id: name(r.id) })) }),
    ...(value.later && { later: value.later.map((r) => ({ ...row(r), id: name(r.id) })) }),
  };
}

/**
 * One page of committed plans. Records come first, an enrolled roadmap goes on with the text it was imported from. Every
 * plan is noted with its kind, so a later request can name it and only plans of one kind are compared.
 */
async function revisionPage(entry, before) {
  const { snapshot } = entry;
  const { records, path, resolve } = snapshot;
  entry.issued ??= new Map();
  const from = before && entry.issued.get(before).kind;
  let revisions = [], full = false;
  if (records && from !== 'text') {
    const expected = records.combined ? [...new Set(snapshot.data.features.map((row) => row.project))] : [];
    revisions = await run({ records, head: before ?? records.head, expected: before ? [] : expected });
    full = revisions.length === PAGE;
  }
  if (path && !full) {
    const text = await run({ path, mixedTables: snapshot.mixedTables, head: from === 'text' ? before : snapshot.head });
    full = text.length === PAGE;
    revisions = [...revisions, ...text.map((r) => currentNames(r, resolve))];
  }
  for (const { sha, kind = 'text' } of revisions)
    if (!entry.issued.has(sha)) entry.issued.set(sha, { kind, at: entry.issued.size });
  return { revisions, next: full ? revisions.at(-1).sha : null };
}

/** One page of one roadmap's plans, or null for a cursor this reading never gave out. Client input never selects a Git ref. */
async function historyPage(entry, before) {
  entry.pages ??= new Map();
  entry.cursors ??= new Set();
  if (before !== undefined && !entry.cursors.has(before)) return null;
  if (!entry.pages.has(before))
    entry.pages.set(before, revisionPage(entry, before).catch((e) => {
      entry.pages.delete(before);
      throw e;
    }));
  const page = await entry.pages.get(before);
  if (page.next) entry.cursors.add(page.next);
  return page;
}

/** Every id in the changes read so far from one roadmap. */
const recorded = async ({ snapshot, pages }) =>
  recordedIds(snapshot.history.events, (await Promise.allSettled(pages.values())).flatMap(({ value }) => value?.revisions ?? []));

/** The first page of a history: the roadmap itself and, when it is a parent, every member that is open here (F-17). */
async function wholeHistory(entry, members, { member, filter, project, query }) {
  const used = [];
  let more = false;
  const part = async (from, name) => {
    const { history, data } = from.snapshot;
    const { revisions, next } = await historyPage(from);
    const only = filter?.(data, name, await recorded(from));
    if (only) used.push(only);
    more ||= !!next;
    return { ...history, ...(only && { events: only.events(history.events) }), revisions: only ? only.revisions(revisions) : revisions, next };
  };
  const own = member ? { events: [], invalid: 0, hasLog: false, revisions: [], next: null } : await part(entry);
  const parts = project !== undefined && !member ? [] : member ? [member] : members.opened;
  const read = members.parent && await Promise.all(parts.map(async (m) => ({ ...describeMember(m), ...(await part(m, m.id)) })));
  const note = filter && filterNote(query, used, { more, unopened: !member && project === undefined && members.unopened?.length });
  return {
    ...own,
    ...(members.parent && {
      members: read,
      unopened: members.unopened,
      ...(members.unread && { membersUnread: true }),
    }),
    // `next` goes on through every plan: a page can be empty and older ones still match.
    ...(filter && { filtered: true }),
    ...(note && { note }),
  };
}

const UNCONFIRMED = 'UNCONFIRMED';

/**
 * What the projects themselves say about the copies this roadmap keeps of their items: Map row id -> {workspace, status}.
 * A copy that agrees has no entry. A copy its project did not confirm in this reading is UNCONFIRMED and says why: its own
 * status here is only what somebody noted earlier, so no page may count it as done.
 */
async function ownerStatuses(root, resolve, rows) {
  let member;
  try {
    const nodes = bindRoadmaps(root, resolve);
    member = nodes[0]?.member;
    if (!member?.workspaces.some((w) => w.links?.length)) return new Map();
    const { workspaces } = await run({ composition: nodes });
    if (workspaces[0].unavailable) throw Error(workspaces[0].unavailableReason);
    const why = new Map(workspaces.map((w) => [w.id, w.unavailableReason]));
    const links = childLinks(workspaces[0]);
    const owners = new Map();
    for (const row of rows) {
      const link = links.get(row.id);
      if (!link) continue;
      if (link.ambiguous) {
        owners.set(row.id, { workspace: 'multiple projects', status: UNCONFIRMED, opened: true,
          reason: 'More than one project matches this item. Specify its project in the parent roadmap' });
      } else if (link.status === null) {
        owners.set(row.id, { workspace: link.workspace, status: UNCONFIRMED,
          ...(why.get(link.workspace) ? { reason: why.get(link.workspace) }
            : { opened: true, reason: 'That project is open, but its record of this item is missing or needs a check' }) });
      } else if (link.status !== row.status) {
        owners.set(row.id, { workspace: link.workspace, status: link.status });
      }
    }
    return owners;
  } catch (error) {
    // The Portfolio tab says why. This roadmap alone stays readable, its copies count as not confirmed.
    console.warn('[roadmap reader] copies of other projects not compared:', error.message);
    const reason = 'The other project could not be read. Refresh to try again';
    const copies = rows.filter(row => !member?.integrationItems?.includes(row.id));
    return new Map((member?.workspaces ?? []).flatMap((w) => (w.links ?? [])
      .map((code) => [namedBy(copies, code)?.id ?? code, { workspace: w.id, status: UNCONFIRMED, reason }])));
  }
}

export function attachReader(app, {
  resolveKnownWorkspace = () => null, comparisonBindings = () => [], sourceConfigFailed = false,
} = {}) {
  // A proposal save must honor the reader's exact owner bindings and any configuration refusal.
  if (app.locals) app.locals.proposalSources = { resolveKnownWorkspace, sourceConfigFailed };
  const cuts = readerCuts(app);
  attachActivityReplay(app);
  const route = '/api/roadmap/reader';
  const builds = '/api/builds/activity';
  const units = '/api/units/:id/activity';
  const takes = {
    [route]: ['load'], // the page counts its reloads
    [route + '/activity']: ['cut', 'unit', 'job'],
    [builds]: ['cut', 'unit', 'job'],
    [units]: ['cut', 'unit', 'job'],
    [route + '/history']: ['cut', 'before', ...HISTORY_FILTERS],
    [route + '/history/plans']: ['cut', 'old', 'recent', 'project'],
    [route + '/file']: ['cut', 'id', 'name'],
    [route + '/export']: ['cut'],
    [route + '/plan']: ['cut'],
  };
  app.get(
    [
      builds,
      units,
      route,
      route + '/composition',
      route + '/plan',
      route + '/comparison',
      route + '/activity',
      route + '/history',
      route + '/history/plans',
      route + '/file',
      route + '/export',
    ],
    async (req, res) => {
      res.set('Cache-Control', 'private, no-store');
      const { id, root } = req.workspace ?? {};
      if (!root || !id || req.get('X-Compose-Workspace-Id') !== id) return res.sendStatus(409);
      const takesOnly = takes[req.params.id === undefined ? req.path : units];
      if (takesOnly && refusedQuery(req, res, takesOnly, 'This roadmap read')) return;
      const expired = () =>
        res.status(409).json({ error: 'The source changed or this snapshot expired. Reload the roadmap.' });
      try {
        const comparing = req.path === route + '/comparison';
        const planning = req.path === route + '/plan';
        if (planning || comparing || req.path === route + '/composition') {
          const invalid = () => res.status(400).json({ error: 'Select distinct independent roadmaps open on this server.' });
          const { reading } = req.query;
          if (reading !== undefined && (typeof reading !== 'string' || !/^[a-f0-9]{32}$/.test(reading))) return invalid();
          if (Object.keys(req.query).some(k => k !== 'cut' && k !== 'reading' && !(comparing && k === 'peers'))) return invalid();
          const saved = cuts.get(req.query.cut);
          if (!saved || saved.root !== root || saved.id !== id) return expired();
          if (sourceConfigFailed) return res.status(503).json({
            code: 'PORTFOLIO_SOURCE_CONFIG',
            error: 'Check COMPOSE_ROADMAP_SOURCES and restart the local server.',
          });
          const gone = () => res.status(410).json({ error: 'The initiative reading is no longer available.' });
          const held = reading && heldInitiative(app, req, reading);
          if (reading && !held) return gone();
          const physical = realpathSync(root);
          if (physical !== (saved.snapshot.root ?? saved.snapshot.physicalRoot)) return expired();
          const peers = () => comparisonPeers(physical, comparisonBindings());
          const choices = () => {
            const available = peers();
            const planningOnly = [...available.values()].filter(w => w.portfolioOnly).map(w => w.id);
            return { peers: [...available.keys()], ...(planningOnly.length && { planningOnly }) };
          };
          const bind = () => {
            const family = bindRoadmaps(root, resolveKnownWorkspace);
            if (!comparing) return !family.length && (held || planning)
              ? [{ id: deriveId({ root }).id, root: physical, openedAs: root }] : family;
            if (family.length || typeof req.query.peers !== 'string') return null;
            const ids = req.query.peers.split(',');
            const allowed = peers();
            if (ids.length > 63 || new Set(ids).size !== ids.length || ids.some(k => !allowed.has(k))) return null;
            return [{ id: deriveId({ root }).id, root: physical, openedAs: root }, ...ids.sort().map(k => allowed.get(k))];
          };
          const composition = bind();
          if (!composition) return invalid();
          if (!composition.length) return res.json({ workspaces: [], ...choices() });
          if (composition[0].id !== saved.snapshot.data.workspace) return expired();
          const result = await run({ composition, held });
          if (held && heldInitiative(app, req, reading) !== held) return gone();
          if (held && !comparing && !composition[0].member) Object.assign(result, choices());
          if (
            cuts.get(req.query.cut) !== saved || realpathSync(root) !== physical ||
            result.workspaces[0].revision !== saved.snapshot.data.revision ||
            JSON.stringify(composition) !== JSON.stringify(bind())
          )
            return expired();
          if (planning) return res.json(checkedPlan(result));
          return res.json(comparing ? { ...result, comparison: true } : result);
        }
        if (req.path === route) {
          const taken = await captureCut(app, root, id).catch((err) => {
            if (noRoadmapYet(root)) return null;
            throw err;
          });
          // 404 = there is none, 500 = there is one and it could not be read. The screens tell the two apart.
          if (!taken) return res.status(404).json({ code: 'NO_ROADMAP', error: NO_ROADMAP_YET });
          const { snapshot } = taken;
          const { features, references = [] } = snapshot.data;
          const owners = await ownerStatuses(root, resolveKnownWorkspace, [...features, ...references]);
          const owned = { ...withOwnership(root, snapshot.data) };
          owned.sourceRevision = sourceRevision(owned, snapshot.root ?? snapshot.physicalRoot, owned.membershipRevision);
          owned.features = withShown(owned.features, itemStatusOf(root, snapshot.data.project));
          const says = (row) => (owners.has(row.id) ? { ...row, ownerSays: owners.get(row.id) } : row);
          if (owners.size) Object.assign(owned, { features: owned.features.map(says), references: owned.references?.map(says) });
          return res.json({ ...owned, writableProjects: writableProjects(root, snapshot.data),
            completionReview: completionReview(root, snapshot.data) });
        }
        const entry = cuts.get(req.query.cut);
        if (!entry || entry.root !== root || entry.id !== id) return expired();
        const { snapshot } = entry;
        if (req.path === route + '/activity' || req.path === builds || req.params.id !== undefined) {
          const activity = activityScope(snapshot.data);
          const { cut } = activity;
          if (!entry.reading) entry.reading = run({ root, activity }).finally(() => delete entry.reading);
          const report = await entry.reading;
          if (cuts.get(cut) !== entry) return expired();
          const { job } = req.query;
          const unit = req.params.id ?? req.query.unit;
          if (req.params.id && req.query.unit && unit !== req.query.unit) return res.sendStatus(400);
          if ([unit, job].some((v) => v !== undefined && (typeof v !== 'string' || !v.trim())))
            return res.sendStatus(400);
          if (unit || job) {
            const matches = report.rows.filter(r => (!unit || r.unit === unit) && (!job || r.job === job));
            const rows = req.params.id ? await withCheckouts(matches, report.readAt) : matches;
            if (cuts.get(cut) !== entry) return expired();
            return res.json({ ...report, filtered: true, rows });
          }
          return res.json(report);
        }
        if (req.path === route + '/export') {
          res.attachment('roadmap-relationships.json');
          return res.json(exportRelationships(snapshot.data));
        }
        if (req.path === route + '/history') {
          const { before, project } = req.query;
          const filter = historyFilter(req.query);
          if (filter?.error) return res.status(400).json(filter);
          const alone = project === id || (project === undefined && before !== undefined);
          const members = alone ? {} : await membersOf(entry, resolveKnownWorkspace);
          const { member, error } = sourceNamed(project, id, members);
          if (error) return res.status(400).json({ error });
          if (before === undefined) return res.json(await wholeHistory(entry, members, { member, filter, project, query: req.query }));
          // An older page goes on in the one roadmap its cursor belongs to.
          const from = member ?? entry;
          const page = await historyPage(from, before);
          if (!page) return res.sendStatus(400);
          if (page.revisions[0]?.sha !== before) return expired();
          return res.json({
            ...(member && { workspace: member.id }),
            revisions: filter ? filter(from.snapshot.data, member?.id, await recorded(from)).revisions(page.revisions) : page.revisions,
            next: page.next, ...(filter && { filtered: true }),
          });
        }
        if (req.path === route + '/history/plans') {
          // Both plans were named by this cut before, the later one first. Client input never selects a Git ref.
          const { project } = req.query;
          const named = sourceNamed(project, id, project === undefined || project === id ? {} : await membersOf(entry, resolveKnownWorkspace));
          if (named.error) return res.status(400).json({ error: named.error });
          const from = named.member ?? entry;
          const [old, recent] = [req.query.old, req.query.recent].map((sha) => from.issued?.get(sha));
          if (!old || !recent || old.at <= recent.at) return res.sendStatus(400);
          if (old.kind !== recent.kind) return res.json({ readable: false, reason: 'source' });
          const plans = await run({
            ...(old.kind === 'records' ? { records: from.snapshot.records } : { path: from.snapshot.path, mixedTables: from.snapshot.mixedTables }),
            plans: { old: req.query.old, recent: req.query.recent },
          });
          if (cuts.get(req.query.cut) !== entry) return expired();
          if (!plans.readable) return res.json({ readable: false, reason: 'unread' });
          return res.json({ kind: old.kind, ...(old.kind === 'text' ? currentNames(plans, from.snapshot.resolve) : plans) });
        }
        const file = documentAt(snapshot, req.query.id, req.query.name);
        if (file?.changed) return expired();
        if (file) return res.json(file);
      } catch (err) {
        if (req.path === route && err.message === PENDING_FILING) {
          const issue = await run({ root, workspace: id, interruptedFiling: true }).catch(() => null);
          if (issue) return res.status(409).json(issue);
        }
        console.warn('[roadmap reader]', err.message);
        return res.status(500).json({ error: 'Source unavailable for this workspace.' });
      }
      res.status(404).json({ error: 'Source unavailable for this workspace.' });
    },
  );
}
