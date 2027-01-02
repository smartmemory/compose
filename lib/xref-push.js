/**
 * xref-push.js — COMP-ROADMAP-XREF-PUSH v1 (PUSH reconciliation).
 *
 * The write-side counterpart to xref-sync.js (PULL). Pull rewrites the LOCAL
 * citation's `expect=` to match EXTERNAL reality; Push does the inverse — it
 * writes the EXTERNAL tracker (a GitHub/Forgejo issue's open/closed state) to match the
 * locally-declared `expect=` intent. Because this mutates a system outside the
 * repo it is dry-run by default, opt-in per ref (`push: true` on the link), and
 * degrades (never writes, never guesses) on any resolution or write failure —
 * exactly mirroring xref-sync's degrade posture.
 *
 * Operates on the structured `links[].kind === 'external'` carrier and NEVER
 * mutates feature.json: explicit `expect` remains unchanged, while links marked
 * `derive_expect` read the owning feature's current status at push time (the
 * roadmap record where one exists, see feature-status-rules.js).
 * Resolution and the external write are both injectable for testability.
 */

import { readdirSync, existsSync } from 'fs';
import { join } from 'path';
import { resolveFeaturesPath } from './project-paths.js';
import { resolveSiblingRoot } from './xref-local.js';
import { featureStatusToExternalExpect } from './status-projection.js';
import { pushedStatus } from './feature-status-rules.js';
import { enrolledFeatures } from './roadmap-reader/enrolled-feature.js';
import { readDocument } from './key-files.js';

const GITHUB_STATES = new Set(['open', 'closed']);

/** Is `s` a writable GitHub issue state? */
export function isGithubState(s) {
  return GITHUB_STATES.has(s);
}

/**
 * Pure mirror of reconcileExpect (xref-sync.js): should the external be written
 * to match `ref.expect`, given its current `liveState`?
 *
 * @param {{expect: string|null}} ref
 * @param {string|null} liveState  resolved current external state, or null if unresolved
 * @returns {{action: 'none'|'write', from?: string, to?: string}}
 */
export function planPush(ref, liveState) {
  if (!ref.expect) return { action: 'none' };          // no declared intent
  if (liveState == null) return { action: 'none' };    // unresolved → leave alone
  if (ref.expect === liveState) return { action: 'none' }; // idempotent
  return { action: 'write', from: liveState, to: ref.expect };
}

/**
 * Build a GitHubApi for `link`, or return a degrade reason. `transport`/`auth`
 * are injectable (mirrors feature-validator's githubTransport/githubAuth) so the
 * real resolve/write degrade paths are testable without network.
 * @returns {{gh}|{skipped: true, reason: string}}
 */
async function makeClient(link, { transport = null, auth } = {}) {
  let GitHubApi;
  try { ({ GitHubApi } = await import('./tracker/github-api.js')); }
  catch (e) { return { skipped: true, reason: `github client unavailable: ${e.message}` }; }
  const a = auth ?? { token: process.env.GITHUB_TOKEN || process.env.GH_TOKEN };
  try {
    return { gh: new GitHubApi({ repo: link.repo, auth: a }, transport) };
  } catch (e) {
    return { skipped: true, reason: (e && e.message) || 'no GitHub auth' };
  }
}

/** Build a ForgejoApi for `link`, or return a degrade reason. */
async function makeForgejoClient(link, { transport = null, auth } = {}) {
  let ForgejoApi;
  try { ({ ForgejoApi } = await import('./tracker/forgejo-api.js')); }
  catch (e) { return { skipped: true, reason: `forgejo client unavailable: ${e.message}` }; }
  const a = auth ?? { token: process.env.COMPOSE_FORGEJO_TOKEN };
  try {
    return { forgejo: new ForgejoApi({ repo: link.repo, auth: a }, transport) };
  } catch (e) {
    return { skipped: true, reason: (e && e.message) || 'no Forgejo auth' };
  }
}

/**
 * Resolve a github link to its current state. Mirrors xref-sync's defaultResolve
 * degrade semantics AND additionally rejects pull-request-backed refs (a state
 * PATCH would close/reopen a PR — GitHub's Issues API treats PRs as issues).
 * Returns { state } on success, or { skipped, reason } on any degrade.
 */
export async function defaultResolve(link, opts = {}) {
  if (!link.repo || link.issue == null) return { skipped: true, reason: 'incomplete github ref' };
  const c = await makeClient(link, opts);
  if (c.skipped) return c;
  try {
    const r = await c.gh.getIssueResult(link.issue);
    if (r.status === 404) return { skipped: true, reason: `target ${link.repo}#${link.issue} missing (404)` };
    if (r.status < 200 || r.status >= 300) return { skipped: true, reason: `HTTP ${r.status}` };
    if (r.body && r.body.pull_request) {
      return { skipped: true, reason: `${link.repo}#${link.issue} is a pull request, not an issue` };
    }
    const state = r.body && r.body.state;
    if (!isGithubState(state)) return { skipped: true, reason: 'no parseable issue state' };
    // Normalize labels to a string[] of names — GitHub returns label OBJECTS
    // ({name}); a labels-only link needs the names to compute the additive union.
    const labels = (r.body && r.body.labels ? r.body.labels : []).map((l) => (l && l.name != null ? l.name : l));
    return { state, labels };
  } catch (e) {
    return { skipped: true, reason: e && e.rateLimit ? 'rate limit' : (e && e.message) || 'resolution error' };
  }
}

/**
 * Resolve a Forgejo issue to its current state and labels. Pull-request-backed
 * issue records are rejected before any write can be planned.
 */
export async function defaultForgejoResolve(link, opts = {}) {
  if (!link.repo || link.issue == null) return { skipped: true, reason: 'incomplete forgejo ref' };
  const c = await makeForgejoClient(link, opts);
  if (c.skipped) return c;
  try {
    const r = await c.forgejo.getIssueResult(link.issue);
    if (r.status === 404) return { skipped: true, reason: `target ${link.repo}#${link.issue} missing (404)` };
    if (r.status < 200 || r.status >= 300) return { skipped: true, reason: `HTTP ${r.status}` };
    if (r.body && r.body.pull_request) {
      return { skipped: true, reason: `${link.repo}#${link.issue} is a pull request, not an issue` };
    }
    const state = r.body && r.body.state;
    if (!isGithubState(state)) return { skipped: true, reason: 'no parseable issue state' };
    const labels = (r.body && r.body.labels ? r.body.labels : []).map((l) => (l && l.name != null ? l.name : l));
    return { state, labels };
  } catch (e) {
    return { skipped: true, reason: e && e.rateLimit ? 'rate limit' : (e && e.message) || 'resolution error' };
  }
}

/**
 * Apply a `patch` (`{state?, labels?}`) to a github issue. Uses updateIssueResult
 * (status-returning) so a non-2xx response degrades to a skip rather than a false
 * success. A github PATCH replaces the whole label set, so `patch.labels` MUST be
 * the full intended set (the additive union), never just the missing subset.
 * Returns { ok: true } or { skipped, reason }.
 */
export async function defaultWrite(link, patch, opts = {}) {
  if (!link.repo || link.issue == null) return { skipped: true, reason: 'incomplete github ref' };
  const c = await makeClient(link, opts);
  if (c.skipped) return c;
  try {
    const r = await c.gh.updateIssueResult(link.issue, patch);
    if (r.status < 200 || r.status >= 300) return { skipped: true, reason: `write HTTP ${r.status}` };
    return { ok: true };
  } catch (e) {
    return { skipped: true, reason: e && e.rateLimit ? 'rate limit' : (e && e.message) || 'write error' };
  }
}

/**
 * Apply Forgejo state/label plans through independent endpoints. Every planned
 * aspect is attempted even if another aspect fails. Successful 2xx writes stay
 * visible in the returned outcome and are never collapsed into a skipped row.
 */
export async function defaultForgejoWrite(link, statePlan, labelsPlan, opts = {}) {
  const outcome = { statePushed: false, labelsPushed: false, labelsAdded: [], errors: [] };
  if (!link.repo || link.issue == null) {
    outcome.errors.push('incomplete forgejo ref');
    return outcome;
  }

  const c = await makeForgejoClient(link, opts);
  if (c.skipped) {
    outcome.errors.push(c.reason);
    return outcome;
  }

  if (statePlan.action === 'write') {
    try {
      const r = await c.forgejo.updateStateResult(link.issue, { state: statePlan.to });
      if (r.status >= 200 && r.status < 300) outcome.statePushed = true;
      else outcome.errors.push(`state write HTTP ${r.status}`);
    } catch (e) {
      outcome.errors.push(`state write: ${e && e.rateLimit ? 'rate limit' : (e && e.message) || 'write error'}`);
    }
  }

  if (labelsPlan.action === 'add') {
    let allLabelsPushed = true;
    for (const label of labelsPlan.add) {
      try {
        const r = await c.forgejo.addLabelResult(link.issue, label);
        if (r.status >= 200 && r.status < 300) {
          outcome.labelsAdded.push(label);
        } else {
          allLabelsPushed = false;
          outcome.errors.push(`label "${label}" write HTTP ${r.status}`);
        }
      } catch (e) {
        allLabelsPushed = false;
        outcome.errors.push(`label "${label}" write: ${e && e.rateLimit ? 'rate limit' : (e && e.message) || 'write error'}`);
      }
    }
    outcome.labelsPushed = allLabelsPushed;
  }

  return outcome;
}

/**
 * Pure additive label plan: which of `expectLabels` are missing from
 * `currentNames`, and the full union to PATCH. Case-sensitive (GitHub label
 * names are case-sensitive); never removes a label not in `expectLabels`.
 *
 * @param {string[]} currentNames
 * @param {string[]} expectLabels
 * @returns {{action: 'none'} | {action: 'add', add: string[], to: string[]}}
 */
export function planLabels(currentNames, expectLabels) {
  if (!Array.isArray(expectLabels) || expectLabels.length === 0) return { action: 'none' };
  const have = new Set(currentNames);
  const missing = [...new Set(expectLabels)].filter((l) => !have.has(l));
  if (missing.length === 0) return { action: 'none' };
  return { action: 'add', add: missing, to: [...new Set([...currentNames, ...expectLabels])] };
}

/**
 * Default local-status writer: delegate to the SIBLING repo's own
 * setFeatureStatus so its transition policy + ROADMAP roundtrip apply. Never
 * force/derived (the sibling's TRANSITIONS table governs). Throws on rejection;
 * the caller degrade-skips.
 */
async function defaultSetStatus(siblingRoot, code, status) {
  const { setFeatureStatus } = await import('./feature-writer.js');
  return setFeatureStatus(siblingRoot, { code, status });
}

/**
 * Resolve a local link's sibling current status, via the shared containment
 * guard. Returns { state, root } or { skipped, reason }.
 */
function localResolve(link, cwd) {
  if (!link.to_code) return { skipped: true, reason: 'incomplete local ref (no to_code)' };
  const sib = resolveSiblingRoot(cwd, link.repo);
  if (sib.skipped) return sib;
  try {
    const fjPath = join(resolveFeaturesPath(sib.root), link.to_code, 'feature.json');
    if (!existsSync(fjPath)) return { skipped: true, reason: `local target ${link.repo}/${link.to_code} not found` };
    const fjSib = JSON.parse(readDocument(fjPath));
    const { status, unknown } = pushedStatus(sib.root, enrolledFeatures(sib.root), link.to_code, fjSib.status);
    if (unknown) return { skipped: true, reason: unknown };
    return { state: status, root: sib.root };
  } catch (e) { return { skipped: true, reason: `unreadable local target: ${e.message}` }; }
}

/**
 * Push-write every eligible feature.json external link's target to match its
 * declared or derived `expect`. Eligibility: github/forgejo provider,
 * `push === true`, and a valid issue-state and/or label intent. Dry-run unless
 * `apply` is true. NEVER mutates feature.json.
 *
 * @param {string} cwd
 * @param {object} [opts]
 * @param {boolean} [opts.apply]       perform writes (default false = dry-run)
 * @param {string}  [opts.featuresDir]
 * @param {(link: object) => Promise<{state?: string, labels?: string[], skipped?: boolean, reason?: string}>} [opts.resolve]
 *   github resolve override (tests)
 * @param {(link: object, patch: object) => Promise<{ok?: boolean, skipped?: boolean, reason?: string}>} [opts.write]
 *   github write override (tests); patch is `{state?, labels?}`
 * @param {object} [opts.githubTransport]  injectable transport for the default github resolve/write (tests)
 * @param {object} [opts.githubAuth]       injectable auth for the default github resolve/write (tests)
 * @param {(link: object) => Promise<{state?: string, labels?: string[], skipped?: boolean, reason?: string}>} [opts.forgejoResolve]
 * @param {(link: object, statePlan: object, labelsPlan: object) => Promise<{statePushed: boolean, labelsPushed: boolean, labelsAdded: string[], errors: string[]}>} [opts.forgejoWrite]
 * @param {object} [opts.forgejoTransport] injectable transport for the default forgejo resolve/write (tests)
 * @param {object} [opts.forgejoAuth]      injectable auth for the default forgejo resolve/write (tests)
 * @param {(siblingRoot: string, code: string, status: string) => Promise<any>} [opts.setStatus]
 *   local-status writer override (tests); default delegates to the sibling's setFeatureStatus
 * @returns {Promise<{pushed: Array, skipped: Array, unchanged: number, scanned: number}>}
 */
export async function pushExternalRefs(cwd, opts = {}) {
  const featuresDir = opts.featuresDir ?? resolveFeaturesPath(cwd);
  const clientOpts = { transport: opts.githubTransport ?? null, auth: opts.githubAuth };
  const ghResolve = opts.resolve ?? ((link) => defaultResolve(link, clientOpts));
  const ghWrite = opts.write ?? ((link, patch) => defaultWrite(link, patch, clientOpts));
  const forgejoClientOpts = { transport: opts.forgejoTransport ?? null, auth: opts.forgejoAuth };
  const forgejoResolve = opts.forgejoResolve ?? ((link) => defaultForgejoResolve(link, forgejoClientOpts));
  const forgejoWrite = opts.forgejoWrite
    ?? ((link, statePlan, labelsPlan) => defaultForgejoWrite(link, statePlan, labelsPlan, forgejoClientOpts));
  const setStatus = opts.setStatus ?? defaultSetStatus;
  const apply = opts.apply === true;
  const dir = featuresDir;

  const pushed = [];
  const skipped = [];
  let unchanged = 0;
  let scanned = 0;
  const enrolled = enrolledFeatures(cwd);
  const skip = (fj, link, reason) => skipped.push({ code: fj.code, provider: link.provider, target: targetLabel(link), reason });

  if (!existsSync(dir)) return { pushed, skipped, unchanged, scanned };

  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (!entry.isDirectory()) continue;
    const fjPath = join(dir, entry.name, 'feature.json');
    if (!existsSync(fjPath)) continue;
    let fj;
    try { fj = JSON.parse(readDocument(fjPath)); } catch { continue; }
    if (!Array.isArray(fj.links)) continue;

    for (const link of fj.links) {
      if (!link || link.kind !== 'external' || link.push !== true) continue;
      if (link.provider === 'github' || link.provider === 'forgejo') {
        const derivesExpect = link.derive_expect === true;
        const own = derivesExpect ? pushedStatus(cwd, enrolled, fj.code ?? entry.name, fj.status) : null;
        if (own?.unknown) { skip(fj, link, own.unknown); continue; }
        const expect = own ? featureStatusToExternalExpect(own.status) : link.expect;
        // PARKED/unknown derived state freezes the state aspect but does not
        // suppress an independently declared label intent.
        const effectiveLink = expect === link.expect ? link : { ...link, expect };
        // Eligible if it declares ANY intent (state and/or labels).
        if (expect == null && link.expect_labels == null) continue;
        scanned++;
        // Malformed-state skip fires ONLY when a state intent is present —
        // a labels-only link is still eligible.
        if (expect != null && !isGithubState(expect)) {
          skip(fj, link, `malformed expect "${expect}" (want open|closed)`);
          continue;
        }
        const resolve = link.provider === 'github' ? ghResolve : forgejoResolve;
        const r = await resolve(link);
        if (r.skipped) { skip(fj, link, r.reason); continue; }

        const statePlan = expect != null ? planPush(effectiveLink, r.state ?? null) : { action: 'none' };
        const labelsPlan = link.expect_labels != null ? planLabels(r.labels ?? [], link.expect_labels) : { action: 'none' };
        if (statePlan.action !== 'write' && labelsPlan.action !== 'add') { unchanged++; continue; }

        if (link.provider === 'github') {
          const patch = {};
          if (statePlan.action === 'write') patch.state = statePlan.to;
          if (labelsPlan.action === 'add') patch.labels = labelsPlan.to; // FULL union, not the subset

          if (apply) {
            const w = await ghWrite(link, patch);
            if (w.skipped) { skip(fj, link, w.reason); continue; }
          }
          pushed.push(githubRow(fj, link, statePlan, labelsPlan));
        } else {
          const outcome = apply
            ? await forgejoWrite(link, statePlan, labelsPlan)
            : { statePushed: false, labelsPushed: false, labelsAdded: [], errors: [] };
          pushed.push(forgejoRow(fj, link, statePlan, labelsPlan, outcome, apply));
        }
      } else if (link.provider === 'local') {
        if (link.expect == null) continue; // local has only the state aspect
        scanned++;
        const r = localResolve(link, cwd);
        if (r.skipped) { skip(fj, link, r.reason); continue; }

        const verdict = planPush(link, r.state ?? null);
        if (verdict.action !== 'write') { unchanged++; continue; }

        if (apply) {
          try { await setStatus(r.root, link.to_code, link.expect); }
          catch (e) { skip(fj, link, (e && e.message) || 'sibling write rejected'); continue; }
        }
        pushed.push({
          code: fj.code, provider: 'local', target: targetLabel(link),
          from: verdict.from, to: verdict.to,
          state: { from: verdict.from, to: verdict.to },
          summary: `status ${verdict.from} → ${verdict.to}`,
        });
      }
      // other providers (url/reserved): not pushable, silently ignored.
    }
  }

  return { pushed, skipped, unchanged, scanned };
}

// Build a github result row. Keeps flat from/to (back-compat with -PUSH) for a
// state change, plus structured state/labels aspects and a display summary.
function githubRow(fj, link, statePlan, labelsPlan) {
  const row = { code: fj.code, provider: 'github', target: targetLabel(link) };
  const parts = [];
  if (statePlan.action === 'write') {
    row.from = statePlan.from;
    row.to = statePlan.to;
    row.state = { from: statePlan.from, to: statePlan.to };
    parts.push(`state ${statePlan.from} → ${statePlan.to}`);
  }
  if (labelsPlan.action === 'add') {
    row.labels = { added: labelsPlan.add };
    parts.push(`labels +${labelsPlan.add.join(',')}`);
  }
  row.summary = parts.join('; ');
  return row;
}

function forgejoRow(fj, link, statePlan, labelsPlan, outcome, apply) {
  const row = {
    code: fj.code,
    provider: 'forgejo',
    target: targetLabel(link),
    statePushed: outcome.statePushed === true,
    labelsPushed: outcome.labelsPushed === true,
    labelsAdded: Array.isArray(outcome.labelsAdded) ? outcome.labelsAdded : [],
    errors: Array.isArray(outcome.errors) ? outcome.errors : [],
  };
  const parts = [];
  if (statePlan.action === 'write') {
    row.from = statePlan.from;
    row.to = statePlan.to;
    row.state = { from: statePlan.from, to: statePlan.to };
    parts.push(`state ${statePlan.from} → ${statePlan.to}${apply && !row.statePushed ? ' (FAILED)' : ''}`);
  }
  if (labelsPlan.action === 'add') {
    row.labels = { added: apply ? row.labelsAdded : labelsPlan.add };
    if (apply) {
      const missing = labelsPlan.add.filter((label) => !row.labelsAdded.includes(label));
      const added = row.labelsAdded.length ? ` +${row.labelsAdded.join(',')}` : '';
      parts.push(`labels${added} (${row.labelsAdded.length}/${labelsPlan.add.length} written${missing.length ? `; not written: +${missing.join(',')}` : ''})`);
    } else {
      parts.push(`labels +${labelsPlan.add.join(',')}`);
    }
  }
  if (row.errors.length) parts.push(`FAILED: ${row.errors.join('; ')}`);
  row.summary = parts.join('; ');
  return row;
}

function targetLabel(link) {
  if (link.provider === 'local') return `${link.repo}/${link.to_code}`;
  return `${link.repo}#${link.issue}`;
}
