/**
 * lib/fluid/ideabox-ops.js — the ideabox mutations, owned once.
 *
 * COMP-PLAN-IDEA-UNIFY S3b-2 (D20).
 *
 * WHY THIS MODULE EXISTS
 * ----------------------
 * S3b-1 cut the CLI over to the record store and closed the cockpit's write
 * path with a 409 rather than let it overwrite generated output. The obvious way
 * to reopen it is to have `server/ideabox-routes.js` call the provider "the way
 * the CLI does". That is the S3b-1 mistake, repeated.
 *
 * S3b-1 put serialized mutation and `reclaimAborted` into `local-provider.js`
 * instead of the seam, so `smartmemory-provider.js` satisfied the interface
 * completely while having neither — a second implementation that looks finished
 * and silently lacks the guarantees. Two independent call sites that must each
 * remember to run the migration gate before writing, and to re-render after,
 * fail in exactly that shape: the route looks correct, passes review, and
 * destroys an upgrading user's ideabox the first time it is used.
 *
 * So the two invariants live HERE, in code neither surface can skip:
 *
 *  1. `ensureIdeaboxMigrated` runs FIRST, before any write. Without it, a
 *     project with a populated markdown ideabox and an empty store has its ideas
 *     replaced by whatever the caller just typed.
 *  2. The projection is rewritten AFTER the record is durable, never before. If
 *     the render throws, the record is already saved and `compose ideabox
 *     render` completes the job. The other order writes a file describing a
 *     state that was never stored.
 *
 * WHAT AN OP RETURNS, AND WHY IT IS NOT A MESSAGE
 * ----------------------------------------------
 * `{ record, markdown, ...facts }`. The op does no printing and no serializing:
 * the CLI needs a line of text and the API needs a JSON body, and an op that
 * chose for them would force one surface to parse the other's presentation. The
 * `markdown` it hands back is the exact projection it just wrote, which is what
 * lets the API derive its response by parsing that string instead of re-reading
 * a file whose mtime it would have to race (D21).
 */

import { existsSync, readFileSync, realpathSync, lstatSync } from 'node:fs';
import { deriveId } from '../discover-workspaces.js';
import { hash } from '../roadmap-journal.js';
import { legacyAccess } from '../roadmap-reader/legacy-access.js';
import { allLevelled, writeFeature } from '../feature-json.js';
import { addMissingRow } from '../feature-writer.js';
import { rowMissingWords } from '../feature-fault-words.js';
import { join, relative } from 'node:path';

import { captureIntent } from './idea-capture.js';
import { fluidProviderFor } from './factory.js';
import { ensureIdeaboxMigrated } from './ideabox-migrate.js';
import { writeIdeaboxProjection } from './render-ideabox.js';
import { FluidAmbiguousMatch, FluidRecordNotFound, KIND } from './provider.js';
import { isSetAside } from './record-shape.js';
import { resolveIdeaboxPath, resolveFeaturesPathFromConfig } from '../project-paths.js';

// ---------------------------------------------------------------------------
// Typed failures
//
// Typed rather than string-matched. The routes previously decided their status
// code with `err.message.includes('not found')`, which makes every error message
// load-bearing: rewording one silently turns a 404 into a 500. Each op names its
// failure and the caller maps it once.
// ---------------------------------------------------------------------------

/** The caller addressed a record that does not exist. HTTP 404. */
export class IdeaboxNotFound extends Error {
  constructor(id) {
    super(`Idea not found: ${id}`);
    this.name = 'IdeaboxNotFound';
    this.code = 'IDEA_NOT_FOUND';
    this.id = id;
  }
}

/** The caller's input is malformed or out of range. HTTP 400. */
export class IdeaboxInvalid extends Error {
  constructor(message, field) {
    super(message);
    this.name = 'IdeaboxInvalid';
    this.code = 'IDEA_INVALID';
    this.field = field;
  }
}

/** The record exists but is in a state that forbids the operation. HTTP 409. */
export class IdeaboxConflict extends Error {
  constructor(message, detail = {}) {
    super(message);
    this.name = 'IdeaboxConflict';
    this.code = 'IDEA_CONFLICT';
    this.detail = detail;
  }
}

/**
 * The record was written and the projection was not.
 *
 * A distinct type because it is the one failure where the caller MUST NOT tell
 * the user the operation did not happen. It did; only the generated file is
 * stale, and `compose ideabox render` fixes it without touching a record.
 */
export class IdeaboxRenderFailed extends Error {
  constructor(cause, record) {
    super(
      `The idea was saved, but the ideabox file could not be regenerated from the records: ` +
      `${cause?.message ?? cause}. Nothing is lost — fix the cause and run ` +
      `\`compose ideabox render\` to rebuild the file.`
    );
    this.name = 'IdeaboxRenderFailed';
    this.code = 'IDEA_RENDER_FAILED';
    this.cause = cause;
    this.record = record;
  }
}

// ---------------------------------------------------------------------------
// Context
// ---------------------------------------------------------------------------

/**
 * Build the context every op takes.
 *
 * @param {string} cwd project root
 * @param {object} [opts]
 * @param {string} [opts.origin] provenance door — `cli:ideabox` or `ui:ideabox`.
 *   Stamped at write time and never retrofitted, so a record captured in the
 *   cockpit stays distinguishable from one typed at a terminal for its lifetime.
 * @param {object} [opts.config] already-loaded `.compose/compose.json`
 * @param {import('./provider.js').FluidProvider} [opts.provider] an existing
 *   provider, for tests and for callers that hold one already
 */
export async function ideaboxContext(cwd, opts = {}) {
  return {
    cwd,
    provider: opts.provider ?? await fluidProviderFor(cwd),
    ideaboxPath: opts.ideaboxPath ?? resolveIdeaboxPath(cwd),
    config: opts.config ?? {},
    origin: opts.origin ?? 'cli:ideabox',
  };
}

// ---------------------------------------------------------------------------
// Internals shared by every op
// ---------------------------------------------------------------------------

const PRIORITIES = ['P0', 'P1', 'P2'];
const EFFORTS = ['S', 'M', 'L'];
const IMPACTS = ['low', 'medium', 'high'];

/** Invariant 1. Every mutating op calls this before it writes anything. */
const gate = (ctx) => ensureIdeaboxMigrated(ctx.provider, ctx.ideaboxPath);

/**
 * Invariant 2. Called only after the record is durable.
 *
 * Wrapped so the failure carries the record: a caller that reported "could not
 * save the idea" here would be telling the user the opposite of what happened.
 */
async function project(ctx, record) {
  try {
    return await writeIdeaboxProjection(ctx.provider, ctx.ideaboxPath);
  } catch (err) {
    throw new IdeaboxRenderFailed(err, record);
  }
}

/**
 * Find by handle, case-insensitively, the way the CLI has always accepted
 * `idea-3`. Killed ideas are included: a kill can be discussed, re-prioritised
 * and resurrected, and only promotion refuses one (see `promoteIdea`).
 */
export async function findIdea(provider, id) {
  const wanted = String(id ?? '').toUpperCase();
  const records = await provider.listRecords({ kind: KIND.IDEA });
  return records.find((r) => r.handle.toUpperCase() === wanted) ?? null;
}

async function requireIdea(ctx, id) {
  const idea = await findIdea(ctx.provider, id);
  if (!idea) throw new IdeaboxNotFound(id);
  return idea;
}

/**
 * Tags are stored bare — the parser accepts a leading `#` verbatim but no record
 * on disk uses one, and the projection's own convention line documents them as
 * bare words.
 */
export function normalizeTags(raw) {
  const list = Array.isArray(raw) ? raw : String(raw ?? '').split(',');
  return list.map((t) => String(t).trim().replace(/^#/, '')).filter(Boolean);
}

/** `—`, empty and null all mean untriaged; the record stores that as null. */
function normalizePriority(raw) {
  if (raw === null || raw === undefined || raw === '' || raw === '—') return null;
  const p = String(raw).toUpperCase();
  if (!PRIORITIES.includes(p)) {
    throw new IdeaboxInvalid(`Invalid priority: ${raw}. Use P0, P1, P2 or —`, 'priority');
  }
  return p;
}

function normalizeEnum(raw, allowed, field) {
  if (raw === null || raw === undefined || raw === '') return null;
  const v = String(raw);
  if (!allowed.includes(v)) {
    throw new IdeaboxInvalid(`${field} must be ${allowed.join(', ')}, or null`, field);
  }
  return v;
}

/**
 * Resolve a cluster argument to a cluster HANDLE, creating one if the name is
 * new.
 *
 * The renderer matches members by handle, so storing a raw name puts the idea in
 * neither its cluster nor the unclustered bucket: it vanishes from the file
 * while its record sits on disk. Resolution therefore happens BEFORE the write,
 * not after — a durable record that cannot be rendered is the one failure this
 * module cannot undo for the caller.
 *
 * @returns {Promise<{handle: string|null, created: object|null}>}
 */
export async function resolveCluster(provider, name) {
  if (name === null || name === undefined || name === '') return { handle: null, created: null };

  // A handle is accepted as-is but must exist. This lookup does not race: a
  // handle either names a record or it does not, and nothing here creates one.
  const clusters = await provider.listRecords({ kind: KIND.CLUSTER });
  const byHandle = clusters.find((c) => c.handle.toUpperCase() === String(name).toUpperCase());
  if (byHandle) return { handle: byHandle.handle, created: null };

  // The by-name path DOES race, and used to lose (COMP-FLUID-SEAM-GUARANTEES
  // F6-1): looking up and then creating are two operations, and the provider's
  // lock covers each one but not the pair, so two concurrent
  // `add --cluster "Umbrella A"` both missed and both created — leaving two
  // clusters with one name and the ideas split between them. `findOrCreateRecord`
  // is the seam's single atomic operation for exactly this.
  try {
    const { record, created } = await provider.findOrCreateRecord(
      { kind: KIND.CLUSTER, title: String(name) },
      {}
    );
    return { handle: record.handle, created: created ? record : null };
  } catch (err) {
    if (err instanceof FluidAmbiguousMatch) {
      throw new IdeaboxInvalid(
        `"${name}" matches ${err.handles.length} clusters (${err.handles.join(', ')}). ` +
        `Pass the handle instead.`,
        'cluster'
      );
    }
    throw err;
  }
}

// ---------------------------------------------------------------------------
// Operations
// ---------------------------------------------------------------------------

/**
 * Capture a new idea.
 * @returns {Promise<{record: object, markdown: string, createdCluster: object|null}>}
 */
export async function addIdea(ctx, {
  title, body = '', source = '', tags = [], cluster = null,
  requestKey, workspace, author = null, uncertainty = null,
} = {}) {
  if (typeof title !== 'string' || !title.trim() || /[\r\n]/.test(title))
    throw new IdeaboxInvalid('Enter a single-line title.', 'title');
  body ??= '';
  source ??= '';
  tags ??= [];
  if (typeof body !== 'string' || typeof source !== 'string' || (cluster != null && typeof cluster !== 'string') ||
      (!Array.isArray(tags) && typeof tags !== 'string') || (Array.isArray(tags) && tags.some(t => typeof t !== 'string')))
    throw new IdeaboxInvalid('Check the description, source, tags and cluster.', 'description');
  if ([source, cluster, ...[].concat(tags)].some(value => /[\r\n]/.test(value)))
    throw new IdeaboxInvalid('Use a single line for the source, cluster and each tag.', 'source');
  if (author != null && (typeof author !== 'string' || author.length > 160 || /[\r\n]/.test(author)))
    throw new IdeaboxInvalid('Check the author name.', 'author');
  if (uncertainty != null && (typeof uncertainty !== 'string' || uncertainty.length > 2000))
    throw new IdeaboxInvalid('Use up to 2,000 characters for open questions.', 'uncertainty');
  checkOwner(ctx, workspace);
  const input = {
    kind: KIND.IDEA, title: title.trim(), body, source, tags: normalizeTags(tags),
    provenance: { origin: ctx.origin, author: author?.trim() || null, uncertainty: uncertainty?.trim() || null },
  };
  if (requestKey !== undefined) {
    checkKey(requestKey);
    const owner = deriveId({ root: ctx.cwd }).id;
    const group = cluster?.trim() || null;
    input.provenance.capture = captureIntent(owner, requestKey, input, group);
    await gate(ctx);
    let result;
    try {
      result = await ctx.provider.captureIdea(input, group);
    } catch (error) {
      if (error instanceof FluidAmbiguousMatch) throw new IdeaboxInvalid(error.message, 'cluster');
      throw error;
    }
    if (result.conflict) throw new IdeaboxConflict('This request key already identifies a different capture.');
    return { ...result, markdown: await project(ctx, result.record) };
  }
  await gate(ctx);
  const { handle, created: createdCluster } = await resolveCluster(ctx.provider, cluster);
  const record = await ctx.provider.createRecord({ ...input, cluster: handle });
  return { record, markdown: await project(ctx, record), createdCluster };
}

/**
 * Patch an idea's editable fields.
 *
 * `status` is deliberately absent from the allow-list: promotion and kill are
 * lifecycle events with their own consequences (a feature folder, a dated
 * reason), and a status set through a generic field patch would produce a record
 * claiming an outcome that never happened.
 *
 * @param {object} fields any of title, description/body, source, tags, cluster,
 *   mapsTo, effort, impact, priority
 */
export async function updateIdea(ctx, id, fields = {}) {
  checkOwner(ctx, fields.workspace);
  if (fields.revision !== undefined && (typeof fields.revision !== 'string' || !/^[a-f0-9]{64}$/.test(fields.revision)))
    throw new IdeaboxInvalid('Use the revision from the latest idea.', 'revision');
  if (fields.status !== undefined) {
    throw new IdeaboxInvalid(
      'Status changes must go through promote, set aside, reopen, kill or resurrect, not a field update',
      'status'
    );
  }

  const words = fields.body !== undefined ? fields.body : fields.description;
  if (words != null && typeof words !== 'string') throw new IdeaboxInvalid('description must be a string', 'description');

  await gate(ctx);
  const idea = await requireIdea(ctx, id);

  const patch = {};
  if (fields.title !== undefined) {
    if (!String(fields.title ?? '').trim()) throw new IdeaboxInvalid('title cannot be empty', 'title');
    patch.title = String(fields.title).trim();
  }
  // `description` is the client-facing name for the record's `body`; both are
  // accepted so a caller need not know which side of the seam it is on.
  const body = fields.body !== undefined ? fields.body : fields.description;
  if (body !== undefined) patch.body = body ?? '';
  if (fields.source !== undefined) patch.source = fields.source ?? null;
  if (fields.tags !== undefined) patch.tags = normalizeTags(fields.tags);
  if (fields.priority !== undefined) patch.priority = normalizePriority(fields.priority);
  if (fields.effort !== undefined) patch.effort = normalizeEnum(fields.effort, EFFORTS, 'effort');
  if (fields.impact !== undefined) patch.impact = normalizeEnum(fields.impact, IMPACTS, 'impact');

  if (fields.cluster != null && (typeof fields.cluster !== 'string' || /[\r\n]/.test(fields.cluster)))
    throw new IdeaboxInvalid('Use a single line for the cluster.', 'cluster');
  let result;
  try {
    result = await ctx.provider.reviseIdea(idea.handle, {
      patch, revision: fields.revision, cluster: fields.cluster, mapsTo: fields.mapsTo,
    });
  } catch (error) {
    if (error instanceof FluidAmbiguousMatch) throw new IdeaboxInvalid(error.message, 'cluster');
    throw error;
  }
  if (result.missing) throw new IdeaboxNotFound(id);
  if (result.conflict) throw new IdeaboxConflict('This idea changed. Review the latest values before saving again.');
  return { ...result, markdown: await project(ctx, result.record) };
}

/** Set or clear triage priority. `—`, `''` and null all mean untriaged. */
export async function setPriority(ctx, id, priority, revision) {
  // Validated before the migration gate runs: a bad argument should not be the
  // thing that triggers a project's one-time import.
  normalizePriority(priority);
  return updateIdea(ctx, id, { priority, revision });
}

/**
 * Kill an idea, with a dated reason.
 *
 * Killing an already-killed idea is a no-op that still re-renders. Not
 * politeness: every op writes its record before the projection, so "record
 * committed, render failed" invites a retry — and an unconditional write would
 * replace the original date and reason, most likely with "(no reason given)". A
 * kill is dated evidence; a retry must not rewrite it. The render still runs, so
 * the retry finishes the job it failed at.
 *
 * @returns {Promise<{record, markdown, alreadyKilled: boolean}>}
 */
export async function killIdea(ctx, id, reason = '', revision) {
  if (typeof reason !== 'string') throw new IdeaboxInvalid('Use a text reason.', 'reason');
  return lifecycle(ctx, id, { action: 'kill', reason, revision });
}

export async function resurrectIdea(ctx, id, revision) {
  await gate(ctx);
  // A promoted idea whose feature is still there comes back promoted, not new (C9-G03-2).
  const idea = await requireIdea(ctx, id);
  const link = idea.links.find(l => l.type === 'promoted_to');
  const promoted = !!link && existsSync(join(
    link.promotion?.feature_path ? join(ctx.cwd, link.promotion.feature_path)
      : join(resolveFeaturesPathFromConfig(ctx.cwd, ctx.config ?? {}), link.target),
    'feature.json'));
  return lifecycle(ctx, id, { action: 'resurrect', promoted, revision });
}

/** Set an idea aside, with the reason. Doing it twice keeps the first date and reason. */
export async function setAsideIdea(ctx, id, reason, revision) {
  if (typeof reason !== 'string' || !reason.trim() || reason.length > 2000 || /[\r\n]/.test(reason))
    throw new IdeaboxInvalid('Give a reason in one line, up to 2,000 characters.', 'reason');
  return lifecycle(ctx, id, { action: 'set-aside', reason: reason.trim(), revision });
}

export async function reopenIdea(ctx, id, revision) {
  return lifecycle(ctx, id, { action: 'reopen', revision });
}

/** Record that an idea says the same as another. Only this idea is written. */
export async function duplicateIdea(ctx, id, of, revision) {
  if (typeof of !== 'string' || !/^IDEA-\d+$/.test(of))
    throw new IdeaboxInvalid('Name the original idea, for example IDEA-4.', 'of');
  return lifecycle(ctx, id, { action: 'duplicate', of, revision });
}

export async function notDuplicateIdea(ctx, id, revision) {
  return lifecycle(ctx, id, { action: 'not-duplicate', revision });
}

async function lifecycle(ctx, id, change) {
  if (change.revision !== undefined && (typeof change.revision !== 'string' || !/^[a-f0-9]{64}$/.test(change.revision)))
    throw new IdeaboxInvalid('Use the revision from the latest idea.', 'revision');
  await gate(ctx);
  const idea = await requireIdea(ctx, id);
  const result = await ctx.provider.reviseIdea(idea.handle, change);
  if (result.missing) throw new IdeaboxNotFound(id);
  if (result.conflict) throw new IdeaboxConflict('This idea changed. Review the latest values before saving again.');
  if (result.refused) throw new IdeaboxConflict(`${idea.handle} ${result.refused}.`);
  if (result.inactive) throw new IdeaboxConflict(`${id} is not killed, so there is nothing to resurrect`);
  return { ...result, markdown: await project(ctx, result.record) };
}

/**
 * Promote an idea to a feature, creating the feature folder if it is absent.
 *
 * A killed idea is refused (D22). The CLI's lookup finds killed records, so
 * without this guard `compose ideabox promote` on a killed idea would quietly
 * flip it to `promoted` — undoing a dated kill through a command that never
 * mentions kills. The old REST route refused by accident, having searched only
 * the live array; here it is refused on purpose, and both surfaces agree.
 *
 * The promotion is recorded as a typed `promoted_to` link rather than a
 * formatted status string, so the idea-to-feature edge is data in the graph
 * instead of prose to re-parse.
 */
async function preparePromotion(ctx, id, featureCode, plan) {
  const idea = await requireIdea(ctx, id);

  if (idea.status === 'killed') {
    throw new IdeaboxConflict(
      `${idea.handle} was killed${idea.killed?.at ? ' on ' + idea.killed.at.slice(0, 10) : ''} and cannot be promoted. ` +
      `Resurrect it first if the kill was wrong.`,
      { handle: idea.handle, status: idea.status }
    );
  }

  if (isSetAside(idea))
    throw new IdeaboxConflict(`${idea.handle} is set aside. Reopen it before adding it to the backlog.`,
      { handle: idea.handle, status: idea.status });

  let code = featureCode || '';
  if (!code) {
    const slug = idea.title.toLowerCase().replace(/[^a-z0-9]+/g, '-').slice(0, 20).replace(/-+$/, '');
    code = `${idea.handle}-${slug}`.toUpperCase();
  }

  if (typeof code !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9._-]{0,159}$/.test(code))
    throw new IdeaboxInvalid('Invalid feature code', 'featureCode');

  const root = realpathSync(ctx.cwd);
  const workspace = deriveId({ root }).id;
  const featuresBase = resolveFeaturesPathFromConfig(ctx.cwd, ctx.config ?? {});
  const portfolio = existsSync(join(root, '.compose', 'roadmap-portfolio.json'));
  let enrolled, existing, revision;
  if (portfolio) {
    const { prepareBacklog } = await import('../roadmap-service.js');
    try {
      enrolled = prepareBacklog(root, idea, code, plan);
    } catch (error) {
      throw new IdeaboxConflict(error.message);
    }
    revision = enrolled?.revision;
  }
  const featurePath = enrolled?.featurePath ?? join(featuresBase, code);
  if (!enrolled) {
    // One idea, one feature. Another code would make a second feature and take the
    // link away from the first; the same code again stays a harmless repeat. An
    // enrolled project refuses it itself, in prepareBacklog above.
    const targets = idea.links.filter(l => l.type === 'promoted_to').map(l => l.target);
    if (targets.length && !targets.includes(code))
      throw new IdeaboxConflict(`${idea.handle} was already promoted to ${targets.join(', ')}. `
        + 'Open that feature, or add a new idea for a second one.', { handle: idea.handle, promotedTo: targets[0] });

    let rules;
    try {
      rules = legacyAccess([root, featuresBase]);
      rules.assert(code);
      rules.check(join(featurePath, 'feature.json'));
    } catch (error) {
      throw new IdeaboxConflict(error.message);
    }
    if (existsSync(featurePath)) {
      const file = join(featurePath, 'feature.json');
      if (!lstatSync(featurePath).isDirectory() || !existsSync(file) || !lstatSync(file).isFile())
        throw new IdeaboxConflict('This folder has no local feature record. Choose another code.');
      existing = JSON.parse(readFileSync(file, 'utf8'));
      if (existing?.code !== code || !existing.status)
        throw new IdeaboxConflict('Check the existing feature record before linking.');
    }
    revision = [rules.member, existing, portfolio && readFileSync(join(root, '.compose', 'roadmap-portfolio.json'), 'utf8')];
  }
  const action = enrolled?.committed ? 'resume' : existing ? 'link' : 'create';
  const review = {
    workspace, project: enrolled?.project, featureCode: code, action,
    title: existing ? existing.description || code : idea.title,
    status: existing?.status ?? (action === 'create' ? 'PLANNED' : undefined),
    digest: hash([root, featurePath, idea, action, revision]),
  };
  // A promotion that died between the feature and the link left the feature of this idea behind. Its own request finishes it.
  const begun = enrolled?.committed ? enrolled.approved
    : existing?.promotedFrom === idea.handle ? [revision[0], undefined, revision[2]] : null;
  return { idea, code, review, featurePath, enrolled, featuresBase, begun: begun && hash([root, featurePath, idea, 'create', begun]) };
}

export async function previewPromotion(ctx, id, featureCode = '') {
  // Reading a preview never migrates the source file or repairs the journal.
  return (await preparePromotion(ctx, id, featureCode)).review;
}

/** The answer of the promotion this approval already made (its answer was lost), or null. The approval changes with the idea, so it is asked first. */
async function promotedBy(ctx, id, featureCode, digest) {
  const record = await requireIdea(ctx, id);
  const link = record.status === 'promoted' && record.links.find(l => l.type === 'promoted_to' && l.promotion?.digest === digest);
  if (!link || (featureCode && featureCode !== link.target)) return null;
  const { feature_path: featurePath, planning } = link.promotion;
  return { record, markdown: await project(ctx, record), featureCode: link.target, featurePath: join(ctx.cwd, featurePath),
    ...(planning ? { planning } : {}), createdFeature: false };
}

/** `plan` is what a planning draft adds to the new item: `{ title, dependencies: [{ to_code, to_project? }] }`. An existing item is only linked. */
export async function promoteIdea(ctx, id, featureCode = '', digest, plan = {}) {
  await gate(ctx);
  const done = digest !== undefined && await promotedBy(ctx, id, featureCode, digest);
  if (done) return done;
  const { idea, code, review, featurePath, enrolled, featuresBase, begun } =
    await preparePromotion(ctx, id, featureCode, plan);
  if (digest !== undefined && digest !== review.digest && digest !== begun)
    throw new IdeaboxConflict('The idea or roadmap changed. Review promotion again.');

  const createdFeature = review.action === 'create';
  if (enrolled) enrolled.apply();
  else if (createdFeature) {
    writeFeature(ctx.cwd, {
      code, description: plan.title ?? idea.title, status: 'PLANNED', commitment: 'backlog',
      promotedFrom: idea.handle, createdAt: new Date().toISOString(),
      ...(allLevelled(ctx.cwd, featuresBase) && { level: 'feature', links: [] }),
      ...(plan.dependencies?.length && { links: plan.dependencies.map((link) => ({ kind: 'depends_on', ...link })) }),
    }, featuresBase);
  }
  // Also for a feature that was there: an earlier try may have saved it and not reached the roadmap.
  const rowFault = enrolled ? null : await addMissingRow(ctx.cwd, code);

  const planning = enrolled && { workspace: enrolled.workspace, project: enrolled.project };
  const targets = idea.links.filter(l => l.type === 'promoted_to');
  const linked = idea.status === 'promoted' && targets.length === 1 && targets[0].target === code;
  const record = linked ? idea : await ctx.provider.updateRecord(idea.handle, {
    status: 'promoted',
    status_label: null,
    links: [...idea.links.filter(l => l.type !== 'promoted_to'), { type: 'promoted_to', target: code,
      ...(digest !== undefined && { promotion: { digest, feature_path: relative(enrolled ? realpathSync(ctx.cwd) : ctx.cwd, featurePath), ...(planning && { planning }) } }) }],
  });

  return {
    record,
    markdown: await project(ctx, record),
    featureCode: code,
    featurePath,
    ...(planning ? { planning } : {}),
    ...(rowFault && { warning: rowMissingWords(rowFault) }),
    createdFeature,
  };
}

function checkOwner(ctx, workspace) {
  if (workspace !== undefined && workspace !== deriveId({ root: ctx.cwd }).id)
    throw new IdeaboxConflict('Workspace changed. Reopen the original project.');
}

function checkKey(key) {
  if (typeof key !== 'string' || !/^[a-zA-Z0-9][a-zA-Z0-9._-]{7,127}$/.test(key))
    throw new IdeaboxInvalid('Use a stable request key with 8 to 128 letters, digits, periods, dashes or underscores.', 'requestKey');
}

/** Append-only. Two intentionally identical messages can carry distinct keys. */
export async function addDiscussion(ctx, id, { author = null, text, workspace, requestKey } = {}) {
  checkOwner(ctx, workspace);
  if (typeof text !== 'string' || !text.trim()) throw new IdeaboxInvalid('text is required', 'text');
  if (author != null && (typeof author !== 'string' || /[:\r\n]/.test(author)))
    throw new IdeaboxInvalid('Use a name without colons or line breaks.', 'author');
  if (requestKey !== undefined) checkKey(requestKey);
  await gate(ctx);
  const idea = await requireIdea(ctx, id);
  const result = requestKey === undefined
    ? { record: await ctx.provider.appendDiscussion(idea.handle, { text, author }) }
    : await ctx.provider.reviseIdea(idea.handle, { comment: { text, author, requestKey } });
  if (result.missing) throw new IdeaboxNotFound(id);
  if (result.conflict) throw new IdeaboxConflict('This request key already identifies a different comment.');
  return { ...result, markdown: await project(ctx, result.record) };
}

/**
 * Push-back (FOH-3): contradiction-detect a decision or idea against same-kind
 * records, via the provider's CHALLENGE capability.
 *
 * Read-only — no gate, no projection write. Resolution is kind-agnostic (a
 * decision handle resolves, not just an idea) and case-insensitive, matching the
 * other ops; the provider owns the capability check and the challengeable-kind
 * gate, so a miss surfaces as `IdeaboxNotFound` and everything else propagates.
 *
 * @returns {Promise<import('./provider.js').ChallengeResult>}
 */
export async function challengeIdea(ctx, id, opts = {}) {
  const handle = String(id ?? '').toUpperCase(); // getRecord rejects lowercase
  try {
    return await ctx.provider.challenge(handle, opts);
  } catch (err) {
    if (err instanceof FluidRecordNotFound) throw new IdeaboxNotFound(id);
    throw err; // FluidCapabilityUnavailable / FluidKindUnsupported propagate as-is
  }
}

/**
 * Belief-strength read (FOH-4): a record's current confidence and its decay
 * history, via the provider's CONVICTION capability.
 *
 * Unlike `challengeIdea` this DOES run the migration gate first: on a
 * markdown-only project the record only exists after migration, and answering
 * "not found" for an idea sitting right there in the markdown would be wrong.
 * No projection write — nothing in the record body changes on a read.
 *
 * @returns {Promise<import('./provider.js').ConvictionResult>}
 */
export async function convictionOf(ctx, id) {
  await gate(ctx);
  const handle = String(id ?? '').toUpperCase();
  try {
    return await ctx.provider.conviction(handle);
  } catch (err) {
    if (err instanceof FluidRecordNotFound) throw new IdeaboxNotFound(id);
    throw err;
  }
}

/**
 * The records that contradict `id` (FOH-5), via the provider's CONTRADICTION
 * capability — the itemized, resolvable form of what conviction shows only as
 * truncated history text. A best-effort LOWER BOUND (see the seam contract on
 * `contradictions()`): an abandoned edge write can under-report, and the
 * authoritative decay record is `convictionOf(id).history`.
 *
 * Runs the migration gate for the same reason `convictionOf` does: on a
 * markdown-only project the record only exists after migration.
 *
 * @returns {Promise<import('./provider.js').ContradictionHit[]>}
 */
export async function contradictionsOf(ctx, id) {
  await gate(ctx);
  const handle = String(id ?? '').toUpperCase();
  try {
    return await ctx.provider.contradictions(handle);
  } catch (err) {
    if (err instanceof FluidRecordNotFound) throw new IdeaboxNotFound(id);
    throw err;
  }
}

/**
 * Gated resolution of a detected contradiction (FOH-4): decay `against`'s
 * confidence because `id` supersedes it.
 *
 * `id` is the record whose challenge surfaced the conflict; `against` is a
 * conflict handle from that `challengeIdea(id)` result. The caller is TRUSTED
 * on that provenance (v1 boundary — the provider verifies `against` is a real
 * same-kind, non-self record, but cannot verify it was genuinely challenged:
 * detection is LLM-based and there is no durable challenge record yet).
 *
 * Mutation contract, restated where the caller reads it:
 *   - the strategy is always explicit (v1: `accept_new` only) — never a default;
 *   - a 0.5 decay is near-irreversible (no fluid reinforce path exists);
 *   - calling it again decays again (1.0 → 0.5 → 0.0), deliberately un-deduped;
 *   - of the typed failures only `FluidResolutionNoOp` is safe to retry —
 *     `FluidResolutionIndeterminate` means the decay may still land, and a
 *     retry can double-decay.
 *
 * No projection write: the record body is untouched; only the SmartMemory-side
 * confidence moved.
 *
 * @param {object} ctx
 * @param {string} id the challenged (surviving) record
 * @param {{against: string, strategy: string}} opts
 * @returns {Promise<import('./provider.js').ConvictionResult>} `against`'s
 *   post-decay conviction
 */
export async function resolveIdeaChallenge(ctx, id, { against, strategy } = {}) {
  await gate(ctx); // FIRST, like every mutating op — before even input checks
  if (!against || !String(against).trim()) {
    throw new IdeaboxInvalid('against is required — the conflict handle from a prior challenge', 'against');
  }
  const sourceHandle = String(id ?? '').toUpperCase();
  const targetHandle = String(against).toUpperCase();
  try {
    return await ctx.provider.resolveConflict(sourceHandle, targetHandle, { strategy });
  } catch (err) {
    if (err instanceof FluidRecordNotFound) throw new IdeaboxNotFound(err.handle ?? id);
    // FluidInvalidStrategy / FluidInvalidTarget / FluidResolutionNoOp /
    // FluidResolutionConflict / FluidResolutionIndeterminate are typed for the
    // caller and propagate as-is (same convention as challengeIdea).
    throw err;
  }
}
