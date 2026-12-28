/**
 * efforts-areas.js — COMP-OVERVIEW-1 (plan section 1): area -> effort -> step, and the links between efforts.
 *
 * Pure: efforts-sources.js reads, efforts.js builds the efforts, this module places them and links them. Rules (the plan
 * the owner's reviewers agreed, docs/features/COMP-OVERVIEW-1/plan.md section 1):
 *   - areas are the work-map rows; a wave or release takes its area from explicit membership (a work-map glob on its
 *     id) or one unambiguous area from its units, else Unassigned with a reason; a wave is also placed by a block's
 *     exact `waves` list (COMP-OVERVIEW-3): one block listing it wins over a wildcard elsewhere, two claimants (two
 *     lists, or a list and another block's exact unit entry) or a listed block with no row is Unassigned with the reason;
 *   - remaining units group by their recorded roadmap feature (the shared unit -> record join, ambiguous never picked);
 *     a mapped unit with no feature is its own effort in that area; conflicting or unplaced work goes to Unassigned once,
 *     with each reason named; no catch-all bucket and no block repeated as its own child;
 *   - links come only from exact recorded ids: feature depends_on (roadmap record and legacy feature.json) and a stamp
 *     blocked_on whose whole value is one unit id. Owner, seat and free-text waits stay explanations on the step.
 *     Nothing is inferred from shared areas, names, dates or sequence. from = prerequisite, to = dependent.
 */
import { blockOf } from './efforts.js';
import { collectRecordLinks } from './roadmap-unit-links.js';
import { waitsOnOf } from './unit-record.js';
import { DEP_PROVENANCE, depCite } from './efforts-links-sources.js';

// ---- 1. Constants ---------------------------------------------------------------------------------------------------
export const UNASSIGNED = 'unassigned';
const UNPLACED_BLOCK = 'U'; // roadmap-records-build.js UNPLACED: "no work-map block fits", never an area
const EXACT_ID_RE = /^[A-Z][A-Z0-9]*(?:[.-][A-Z0-9]+)+$/;

// ---- 2. Placement ---------------------------------------------------------------------------------------------------
/** The join from unit and record ids to their feature, or null when the roadmap could not be read. */
export function recordLinks(roadmap) {
  if (!roadmap) return null;
  const entryOf = (rec, via) => ({ id: rec.id, level: rec.level, feature: rec.level === 'feature' ? rec.id : rec.parent, source: via });
  return collectRecordLinks([...roadmap.features.values()], roadmap.tasks, entryOf);
}

function featureBlock(roadmap, featureId, areaKeys) {
  const p = roadmap?.features.get(featureId)?.parent;
  return typeof p === 'string' && p !== UNPLACED_BLOCK && areaKeys.has(p) ? p : null;
}

/** One unit's recorded places: {glob, feature, featureArea, ambiguous}. */
function unitPlace(id, ctx) {
  const glob = blockOf(ctx.blocks, id);
  const entry = ctx.links?.units?.[id] ?? null;
  if (entry?.ambiguous) return { glob, feature: null, featureArea: null, ambiguous: [...new Set(entry.ambiguous.map((a) => a.feature))].sort() };
  const feature = entry?.feature ?? null;
  return { glob, feature, featureArea: feature ? featureBlock(ctx.roadmap, feature, ctx.areaKeys) : null, ambiguous: null };
}

const unassigned = (why) => ({ area: UNASSIGNED, areaWhy: why });

/** Area of a feature group: its record's block, agreeing with every unit the work map places. */
function featureArea(featureId, places, ctx) {
  const fb = featureBlock(ctx.roadmap, featureId, ctx.areaKeys);
  const globs = [...new Set(places.map((p) => p.glob).filter(Boolean))].sort();
  if (fb) {
    const other = places.filter((p) => p.glob && p.glob !== fb);
    if (!other.length) return { area: fb };
    return unassigned('the roadmap places ' + featureId + ' in block ' + fb + '; the work map places ' + other.map((p) => p.id + ' in block ' + p.glob).join(', '));
  }
  if (globs.length === 1) return { area: globs[0] };
  if (globs.length > 1) return unassigned('the units of ' + featureId + ' sit in blocks ' + globs.join(', '));
  return unassigned(featureId + ' has no work-map block and the work map names none of its units');
}

/**
 * Remaining units -> groups {id, kind, feature, name, units, area, areaWhy}: by recorded feature, else one unit each.
 * `ctx` = {blocks, roadmap, links, areaKeys}.
 */
export function groupUnits(units, ctx) {
  const byFeature = new Map();
  const out = [];
  for (const u of units) {
    const p = { id: u.id, ...unitPlace(u.id, ctx) };
    if (p.feature) {
      if (!byFeature.has(p.feature)) byFeature.set(p.feature, []);
      byFeature.get(p.feature).push({ u, p });
      continue;
    }
    let place;
    if (p.ambiguous) place = unassigned(u.id + ' is recorded under more than one feature: ' + p.ambiguous.join(', '));
    else if (p.glob && ctx.areaKeys.has(p.glob)) place = { area: p.glob };
    else if (p.glob) place = unassigned('the work map places ' + u.id + ' in block ' + p.glob + ', which has no work-map row');
    else place = unassigned(u.id + ' has no work-map block and no recorded feature');
    out.push({ id: 'unit:' + u.id, kind: 'unit', feature: null, name: u.title || u.id, units: [u], ...place });
  }
  for (const [f, list] of byFeature) {
    const rec = ctx.roadmap?.features.get(f);
    out.push({ id: 'feature:' + f, kind: 'feature', feature: f, name: rec?.title || f, units: list.map((x) => x.u), ...featureArea(f, list.map((x) => x.p), ctx) });
  }
  return out;
}

/**
 * Which blocks claim a wave id exactly: {listed: blocks whose `waves` list holds it, exact: blocks whose `units` hold
 * the same id with no wildcard}. A `waves` that is present but not a list warns once, naming the block, and counts as empty.
 */
function waveClaims(id, ctx) {
  const listed = []; const exact = [];
  for (const [key, b] of Object.entries(ctx.blocks ?? {})) {
    if (key.startsWith('_') || !b || typeof b !== 'object') continue;
    if (b.waves !== undefined) {
      if (Array.isArray(b.waves)) { if (b.waves.includes(id)) listed.push(key); }
      else if (!ctx.warned?.has(key)) {
        ctx.warned?.add(key);
        (ctx.warn ?? console.warn)('work map: block ' + key + ' has a waves entry that is not a list; ignored');
      }
    }
    if (Array.isArray(b.units) && b.units.some((g) => g === id && !g.includes('*'))) exact.push(key);
  }
  return { listed, exact };
}

/** The area an exact claim gives a wave, or null when no block lists it. Conflicts and a missing row come first. */
function listedWaveArea(id, ctx) {
  const { listed, exact } = waveClaims(id, ctx);
  if (!listed.length) return null;
  const claimants = [...new Set([...listed, ...exact])].sort();
  if (claimants.length > 1) return unassigned(id + ' is claimed by more than one block: blocks ' + claimants.join(', ') + ' (a waves list or an exact unit entry)');
  if (!ctx.areaKeys.has(listed[0])) return unassigned('the work map lists ' + id + ' in block ' + listed[0] + ', which has no work-map row');
  return { area: listed[0] };
}

/** A wave's or release's area: explicit membership, else one unambiguous area from its units. `wave` turns on the waves-list lookup. */
export function memberArea(id, unitIds, ctx, { wave = false } = {}) {
  if (wave) { const l = listedWaveArea(id, ctx); if (l) return l; }
  const own = blockOf(ctx.blocks, id);
  if (own && ctx.areaKeys.has(own)) return { area: own };
  const found = new Set();
  for (const u of unitIds) {
    const p = unitPlace(u, ctx);
    if (p.glob && ctx.areaKeys.has(p.glob)) found.add(p.glob);
    if (p.featureArea) found.add(p.featureArea);
  }
  const list = [...found].sort();
  if (list.length === 1) return { area: list[0] };
  if (list.length > 1) return unassigned('its units sit in blocks ' + list.join(', '));
  return unassigned('no work-map block names ' + id + ' or its units');
}

/** Areas in work-map order, then Unassigned when any effort has no single area; null = the map could not be read. */
export function areasOf(mapRows, efforts, mapOk) {
  if (!mapOk) return null;
  const count = (k) => efforts.filter((e) => e.area === k).length;
  const out = mapRows.map((r) => ({ id: r.key, name: r.name || r.key, efforts: count(r.key), cite: 'map:' + r.key }));
  const n = count(UNASSIGNED);
  if (n) out.push({ id: UNASSIGNED, name: 'Unassigned', efforts: n, cite: null });
  return out;
}

// ---- 3. Links -------------------------------------------------------------------------------------------------------
/** Where each recorded id sits in the model: unit id -> [{effort, piece}], feature id -> Set of effort ids. */
function indexModel(efforts, links) {
  const byUnit = new Map();
  const byFeature = new Map();
  const add = (m, k, v) => { if (!m.has(k)) m.set(k, []); m.get(k).push(v); };
  for (const e of efforts) {
    if (e.feature) add(byFeature, e.feature, e.id);
    for (const p of e.pieces) {
      const u = p.today?.unit;
      if (!u) continue;
      add(byUnit, u, { effort: e, piece: p });
      const f = links?.units?.[u];
      if (f && !f.ambiguous && f.feature) add(byFeature, f.feature, e.id);
    }
  }
  for (const [k, v] of byFeature) byFeature.set(k, [...new Set(v)]);
  return { byUnit, byFeature };
}

/**
 * A reference that is recorded in this workspace but has no effort in the loaded model. The roadmap entry alone does not
 * prove its work was loaded (it may be done, outside the time window or not active), so the reason says only that.
 */
function outsideInfo(ref, ctx) {
  const rec = ctx.roadmap?.features.get(ref);
  if (rec) return { reason: 'outside', title: rec.title ?? null, status: rec.status ?? null };
  const task = ctx.links?.records?.[ref];
  if (task) return { reason: 'outside', title: null, status: null };
  if (ctx.unitIds?.has(ref)) return { reason: 'outside', title: null, status: null };
  return { reason: 'missing' };
}

function featureEdges(efforts, ix, ctx, edges, out) {
  const areaOf = new Map(efforts.map((e) => [e.id, e.area ?? null]));
  for (const [f, dependents] of ix.byFeature) {
    const lists = [];
    const recDeps = ctx.roadmap?.features.get(f)?.depends_on;
    if (Array.isArray(recDeps)) lists.push({ deps: recDeps, prov: 'roadmap' });
    const legacy = ctx.featureDeps?.get(f);
    if (legacy?.deps) lists.push({ deps: legacy.deps, prov: 'feature.json' });   // the legacy string array
    if (legacy?.linkDeps) lists.push({ deps: legacy.linkDeps, prov: 'links' });  // links[] {kind: depends_on, to_code}
    for (const { deps, prov } of lists) {
      const label = DEP_PROVENANCE[prov];
      for (const raw of deps) {
        const ref = String(raw).trim();
        if (!ref || ref === f) continue;
        const cite = depCite(f, ref, prov);
        const pre = ix.byFeature.get(ref) ?? [];
        for (const to of dependents) {
          if (pre.length === 1) {
            if (pre[0] !== to) edges.push({ from: pre[0], to, kind: 'depends_on', label: 'needed before', cite, evidence: [{ label, cite }], fromArea: areaOf.get(pre[0]), toArea: areaOf.get(to) });
          } else if (pre.length > 1) out.push({ from: to, ref, kind: 'depends_on', reason: 'ambiguous', cite, candidates: [...pre].sort() });
          else out.push({ from: to, ref, kind: 'depends_on', cite, ...outsideInfo(ref, ctx) });
        }
      }
    }
  }
}

function stampLinks(efforts, ix, ctx, edges, out) {
  if (!ctx.stamps) return;
  for (const e of efforts) {
    for (const p of e.pieces) {
      const u = p.today?.unit;
      if (!u || p.state === 'done') continue;
      const cite = 'stamp:' + u;
      for (const row of ctx.stamps.get(u) ?? []) {
        for (const w of waitsOnOf({ row })) {
          const ref = w.source === 'stamp blocked_on' ? w.what : null;
          if (!ref || !EXACT_ID_RE.test(ref)) { (p.waits ??= []).push({ text: w.what, source: w.source, cite }); continue; }
          const hits = ix.byUnit.get(ref) ?? [];
          if (hits.length === 1 && hits[0].piece.id !== p.id) {
            const h = hits[0];
            edges.push({ from: h.piece.id, to: p.id, kind: 'waits_on', label: 'waits on', cite, evidence: [{ label: 'lane stamp blocked_on', cite }], fromArea: h.effort.area ?? null, toArea: e.area ?? null });
          } else if (hits.length > 1) out.push({ from: p.id, ref, kind: 'waits_on', reason: 'ambiguous', cite, candidates: hits.map((h) => h.piece.id).sort() });
          else if (!hits.length) out.push({ from: p.id, ref, kind: 'waits_on', cite, ...outsideInfo(ref, ctx) });
        }
      }
    }
  }
}

/** One edge per from/to/kind; every distinct piece of evidence kept. */
export function dedupeEdges(edges) {
  const by = new Map();
  for (const e of edges) {
    const k = e.from + '\u0000' + e.to + '\u0000' + (e.kind ?? '');
    const ev = e.evidence ?? [{ label: e.label, cite: e.cite }];
    const hit = by.get(k);
    if (!hit) { by.set(k, { ...e, evidence: [...ev] }); continue; }
    for (const x of ev) if (!hit.evidence.some((y) => y.cite === x.cite && y.label === x.label)) hit.evidence.push(x);
  }
  return [...by.values()];
}

function dedupeLinks(list) {
  const seen = new Set();
  return list.filter((l) => { const k = [l.from, l.ref, l.kind, l.reason].join('\u0000'); if (seen.has(k)) return false; seen.add(k); return true; });
}

/** What the unit's own record says: `{feature}` it names (a task counts as its feature), or `{unlinked}`, the reason it was filed without one. */
function saidByUnit(record, ctx) {
  const named = record?.feature ?? record?.roadmapId ?? null;
  return { feature: named && (ctx.links?.records?.[named]?.feature ?? named), unlinked: record?.unlinked ?? null };
}

/** One unit's relation to the roadmap: every feature a source names for it, each with that source. */
function workLinkOf(unit, ctx) {
  const place = unitPlace(unit, ctx);
  const record = ctx.unitRecords?.get(unit);
  const own = saidByUnit(record, ctx);
  const features = (place.ambiguous ?? [place.feature]).filter(Boolean).map((feature) => ({ feature, source: 'roadmap' }));
  if (own.feature) features.push({ feature: own.feature, source: 'unit record' });
  const different = new Set(features.map((f) => f.feature)).size;
  const row = (state, why = null) => ({ unit, state, features, ...(why && { why }) });
  if (different > 1) return row('disputed', 'the sources name different features');
  if (different && own.unlinked) return row('disputed', 'filed without a feature on purpose, but one is recorded: ' + own.unlinked);
  if (different) return row('linked');
  if (own.unlinked) return row('unlinked', own.unlinked);
  if (record?.error) return row('unknown', 'the record of the unit could not be read');
  return row('unknown', ctx.links ? 'no source names a feature' : 'the roadmap could not be read');
}

/** The relation of every unit in the model to the roadmap: linked, disputed, unlinked on purpose, or unknown. */
export function workLinksOf(efforts, ctx) {
  const units = new Set(efforts.flatMap((e) => e.pieces.map((p) => p.today?.unit)).filter(Boolean));
  return [...units].sort().map((unit) => workLinkOf(unit, ctx));
}

/**
 * Cross-effort links. `ctx` = {roadmap, links, featureDeps, stamps, unitIds}. Adds `waits` to pieces in place.
 * Returns {edges, links}: edges deduplicated, unresolved references named once each.
 */
export function linkEfforts(efforts, ctx) {
  const ix = indexModel(efforts, ctx.links);
  const edges = []; const out = [];
  featureEdges(efforts, ix, ctx, edges, out);
  stampLinks(efforts, ix, ctx, edges, out);
  return { edges: dedupeEdges(edges), links: dedupeLinks(out) };
}
