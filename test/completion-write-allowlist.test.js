// tree-wide: reads every source file under lib, server and bin
/**
 * test/completion-write-allowlist.test.js — COMP-COMPLETION-GATE AC-19.
 *
 * Makes design §1.3 ("every path that can mint a COMPLETE feature") a PROPERTY
 * instead of a claim. A repo-wide scan of lib/, server/ and bin/ finds every
 * line that writes a COMPLETE / complete status or calls the policy-free
 * `persistFeatureRaw` primitive, and asserts each one is either the gate or an
 * entry on the allowlist below, justified in place.
 *
 * The invariant is ALLOWLIST-SHAPED, not absolute (design Decision 7):
 * `persistFeatureRaw` stays public and policy-free because it is the primitive
 * the gate writes through, so "no other module can write COMPLETE" cannot be
 * enforced in code. What CAN be enforced is that no NEW write appears without
 * someone adding it here with a reason — which is exactly the review step that
 * was missing when two independent sweeps found nine, then fourteen paths.
 *
 * Two-sided: every hit needs an entry, and every entry needs a hit (so the list
 * cannot rot into a pile of stale exemptions).
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative, resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const SCAN_DIRS = ['lib', 'server', 'bin'];

// A line is a completion write when it matches any of these. Comment lines are
// skipped (a description of a write is not a write).
const WRITE_PATTERNS = [
  /persistFeatureRaw\(/,
  /status:\s*['"]COMPLETE['"]/,
  /status:\s*['"]complete['"]/,
  /\.status\s*=\s*['"]complete['"]/,
  /\.status\s*=\s*['"]COMPLETE['"]/,
  /updateItemStatus\([^)]*['"]complete['"]/,
  /\bonBoard\([^)]*['"]complete['"]/, // the short form of updateItemStatus in build-completion.js
  /status:\s*entry\.status/, // migrate-roadmap's dynamic status (path 13)
  // Generic sinks that can carry a caller-supplied status (Codex r1 #7): the
  // raw feature.json writer and the PATCH pass-through into the store.
  /\bwriteFeature\(/,
  /(store\.updateItem|saveItem)\(req\.params\.id,\s*req\.body\)/,
];

/**
 * { file, match, why } — `match` is tested against the hit LINE. One entry may
 * cover several hits in the same file (e.g. iteration-loop status writes).
 */
const ALLOWLIST = [
  { file: 'lib/roadmap-reader/initiative.js',
    match: /^code, title: entry\.title, source: entry\.record\?\.source, kind: entry\.kind, status: entry\.status,$/,
    why: 'COMP-ROADMAP-COMPOSE projects a retained initiative reading into the Portfolio response. No status is persisted.' },
  // ── THE GATE (the authorized COMPLETE writer, design Decision 8) ───────────
  { file: 'lib/completion-gate.js', match: /status: 'COMPLETE'/, why: '§2.3a step 2 — the ONE authorized COMPLETE status write, after the guard applied' },
  { file: 'lib/completion-gate.js', match: /provider\.persistFeatureRaw\(featureCode, updated\)/, why: '§2.3a step 2 — the raw write the gate performs' },

  // ── the write primitive and its non-COMPLETE callers ───────────────────────
  { file: 'lib/tracker/local-provider.js', match: /async persistFeatureRaw\(/, why: 'the primitive itself (Decision 7: stays public, contract "callers must have passed the gate")' },
  { file: 'lib/tracker/provider.js', match: /async persistFeatureRaw\(_code, _obj\)/, why: 'abstract provider interface — not implemented' },
  { file: 'lib/tracker/github-provider.js', match: /async persistFeatureRaw\(/, why: 'provider interface implementation; COMPLETE parity for remote trackers is COMP-COMPLETION-GATE-REMOTE' },
  { file: 'lib/feature-writer.js', match: /provider\.persistFeatureRaw\(args\.code, updated\)/, why: 'setFeatureStatus — COMPLETE is refused above this line unconditionally (AC-9)' },
  { file: 'lib/completion-writer.js', match: /provider\.persistFeatureRaw\(feature_code, \{/, why: 'writes the completions array only, never status (§2.3a step 1; the completing path delegates to the gate)' },
  { file: 'lib/build.js', match: /persistFeatureRaw\(featureCode, \{ \.\.\.feature, status: 'PLANNED' \}\)/, why: 'build start/abort rollbacks to PLANNED — not a completion' },
  { file: 'lib/build.js', match: /persistFeatureRaw\(featureCode, \{ \.\.\._feat, status: 'IN_PROGRESS' \}\)/, why: 'build start → IN_PROGRESS — not a completion' },

  // ── vision-item completion: the seam and the non-governed callers ─────────
  { file: 'lib/vision-writer.js', match: /item\.status = 'complete'/, why: '_directCompleteItem — the §2.3b seam in direct mode, after the predicate passed' },
  { file: 'server/completion-projection.js', match: /status: 'complete'/, why: 'applyVerifiedProjection — the §2.3b seam in-process, after the predicate passed' },
  { file: 'server/vision-routes.js', match: /store\.updateItem\(req\.params\.id, \{ status: 'complete' \}\)/, why: '/lifecycle/complete for tracksFeatureJson:false modes (fix/plan) — COMP-COMPLETION-GATE-MODES' },
  { file: 'lib/completion-gate.js', match: /store\.updateItem\(item\.id, \{ status: 'complete' \}\)/, why: 'completionGate({intent:\'backfill\'}) §5.10 step 6.4 for tracksFeatureJson:false modes (fix/plan) — the twin of the /lifecycle/complete write above, inside the gate. updateLifecycle does not touch item.status, so without it a backfilled fix/plan item finalizes still reading its old status (COMP-LIFECYCLE-BACKFILL R2B-9)' },
  { file: 'lib/build-completion.js', match: /^await visionWriter\.updateItemStatus\(itemId, 'complete', \{ endOf: code \}\);$/, why: 'KNOWN GAP, COMP-COMPLETION-GATE-MODES: bug and plan items have no feature.json and are completed WITHOUT the gate when their run ends well, even with no commit. As in 0.7.3, only moved here from lib/build.js. A managed build item is refused in updateItemStatus (AC-16)' },
  { file: 'lib/build-completion.js', match: /^await onBoard\(visionWriter, itemId, roadmapNote \? 'review' : 'complete', code\);$/, why: 'an enrolled roadmap owns its status: settle() returns above this line unless completionGate({intent: evidence-only}) passed, and it says complete only when the roadmap itself reads COMPLETE, else review. updateItemStatus still refuses a managed build item (AC-16)' },
  { file: 'lib/new.js', match: /updateItemStatus\(itemId, 'complete', \{ endOf: projectName \}\)/, why: 'the `compose new` kickoff item — build mode but no feature.json; documented, not changed (design §1.3)' },
  { file: 'server/feature-scan.js', match: /feature\.status = 'complete'/, why: 'scanner infers completion from report.md for unmanaged folders — becomes the document-derived tier at seed' },
  { file: 'server/feature-scan.js', match: /status: 'complete',/, why: 'seedCompletionTier — startup projection on canonical status alone, stamped canonical-status-only / document-derived (§2.3b round 5)' },
  { file: 'server/feature-scan.js', match: /updates\.status = 'complete'/, why: 'seed re-sync of a drifted item, same tiering' },

  // ── generic sinks (Codex r1 #7): the raw feature.json writer + the PATCH pass-through
  { file: 'lib/feature-json.js', match: /^export function writeFeature\(/, why: 'the raw feature.json file primitive itself (below persistFeatureRaw; Decision 7 applies one level down)' },
  { file: 'lib/feature-json.js', match: /^writeFeature\(cwd, feature, featuresDir\);/, why: 'updateFeature() — generic Object.assign sink; callers must not pass status (setFeatureStatus/gate own it)' },
  { file: 'lib/tracker/local-provider.js', match: /writeFeature\(this\.cwd, \{ \.\.\.obj, code \}, this\.featuresDir\);/, why: 'createFeature (status validated upstream by addRoadmapEntry — COMPLETE refused at creation, AC-15) and persistFeatureRaw (Decision 7)' },
  { file: 'lib/tracker/local-provider.js', match: /writeFeature\(this\.cwd, \{ \.\.\.obj, code \}, this\.featuresDir, opts\);/, why: 'putFeature — rejects any status delta by contract' },
  { file: 'lib/migrate-roadmap.js', match: /^writeFeature\(cwd, feature, featuresDir\);/, why: 'the AC-17 migration exemption write (logged above it)' },
  { file: 'lib/state-migrations.js', match: /writeFeature\(cwd, feature, featuresDir, \{ validate: false, readRaw: true \}\);/, why: 'schema migrations (pure/total migrateFeature) — shape, not status' },
  { file: 'lib/xref-sync.js', match: /writeFeature\(cwd, \{ \.\.\.now, links: fj\.links \}, featuresDir\);/, why: 'xref-sync rewrites link.expect only' },
  { file: 'lib/fluid/ideabox-ops.js', match: /^writeFeature\(ctx\.cwd, \{/, why: 'idea promotion creates a PLANNED feature' },
  { file: 'bin/compose.js', match: /^writeFeature\(cwd, feature, featuresDir\)$/, why: '`compose feature` creates PLANNED or preserves the status of the existing record under its lock. The caller cannot supply a status.' },
  { file: 'bin/compose.js', match: /^writeFeature\(trCwd, \{/, why: 'triage persists a PLANNED feature' },
  { file: 'server/vision-routes.js', match: /const item = await saveItem\(req\.params\.id, req\.body\);/, why: 'PATCH pass-through — guarded above it by the AC-10 refusal for managed build items' },

  { file: 'lib/roadmap-narrative-write.js', match: /^writeFeature\(root \?\? dirname\(e\.featuresDir\), feature, e\.featuresDir\);$/, why: 'SM-ROADMAP-RECORDS-1 file: creates an open entry (COMPLETE refused in checkEntry)' },
  { file: 'lib/roadmap-narrative-write.js', match: /^writeFeature\(dirname\(featuresDir\), \{ \.\.\.feature, status: to \}, featuresDir\);$/, why: 'SM-ROADMAP-RECORDS-1 set-status on a narrative-owned roadmap: the roadmap Status line is the source of truth (ROADMAP-MIGRATE-1 D1) and the record mirrors the line flipped with it; a COMPLETE flip is named and logged per write like the AC-17 migration exemption' },


  // ── migration exemption (path 13, AC-17) ───────────────────────────────────
  { file: 'lib/migrate-roadmap.js', match: /status: entry\.status/, why: 'roadmap migrate transcribes historical COMPLETE rows; named + logged per write, both branches' },

  // ── not feature completions at all (different state machines) ─────────────
  { file: 'lib/build.js', match: /^changeBuildRecord\(dataDir, buildIdentity, record => \(\{ \.\.\.record, status: 'complete', completedAt: new Date\(\)\.toISOString\(\),$/, why: 'the record of the run (active-build.json), written after the merge and after completeWork gave its answer. A refused item gets completionHeld beside it, not a status' },
  { file: 'lib/build-work/finish.js', match: /^checkpoint\(work, work\.phase, \{ status: 'complete', ready: \{/, why: 'the receipt of the private copy: the steps of the run ended well. Written before the merge, and no item is named' },
  { file: 'lib/build-work/held.js', match: /^\.\.\.\(work\.ready && \{ status: 'complete' \}\) \}\);$/, why: 'the same receipt when the merge did not happen: the run ended well (ready), its work is kept' },
  { file: 'lib/build-work/actions.js', match: /^if \(!work\.delivery\) await finishWork\(work, \{ status: 'complete' \}\);$/, why: 'a later merge that was refused: finishWork keeps the copy with the status of its run on the receipt. closeMerged is not reached' },
  { file: 'lib/build-work/actions.js', match: /^await finishWork\(work, \{ status: 'complete' \}\);$/, why: 'after a later merge: finishWork removes the copy. The item was decided above it, in closeMerged' },
  { file: 'lib/build-work/complete.js', match: /^changeBuildRecord\(dataDir, \{ featureCode, flowId, buildId \}, record => \(\{ \.\.\.record, status: 'complete', completedAt: at,/, why: 'recordLateMerge, the record of the run: closeMerged returns before it unless the receipt has a delivery, which only a verified merge writes' },
  { file: 'lib/build-work/complete.js', match: /^appendBuildHistory\(dataDir, \{ \.\.\.row, status: 'complete', completedAt: at, failureReason: null, mergedLater: delivery\.commit,$/, why: 'recordLateMerge, one more row in the build history for the same merge' },
  { file: 'lib/gsd.js', match: /^writeGsdState\(project, code, \{ \.\.\.state, status: 'complete', phase: 'done', reason: undefined, deliveredCommit: delivery\.commit,/, why: 'the state of a guided run, called only by closeMerged after a verified merge. The item stays open (leaveItemOpen)' },
  { file: 'lib/gsd-supervisor.js', match: /status: 'complete'/, why: 'GSD supervisor verdict object — a return value, not a write' },
  { file: 'lib/judgment-writer.js', match: /status: 'complete'/, why: 'judgment attestation return value' },
  { file: 'server/design-session.js', match: /session\.status = 'complete'/, why: 'design-session state, not feature status' },
  { file: 'server/vision-routes.js', match: /iter\.status = 'complete'/, why: 'iteration-loop state, not item status' },
];

function walk(dir, out = []) {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (name === 'node_modules' || name.startsWith('.')) continue;
    if (statSync(p).isDirectory()) walk(p, out);
    else if (p.endsWith('.js') || p.endsWith('.mjs')) out.push(p);
  }
  return out;
}

function isComment(line) {
  const t = line.trim();
  return t.startsWith('//') || t.startsWith('*') || t.startsWith('/*');
}

function scan() {
  const hits = [];
  for (const dir of SCAN_DIRS) {
    for (const file of walk(join(ROOT, dir))) {
      const rel = relative(ROOT, file);
      readFileSync(file, 'utf8').split('\n').forEach((line, i) => {
        if (isComment(line)) return;
        if (WRITE_PATTERNS.some((re) => re.test(line))) hits.push({ file: rel, line: i + 1, text: line.trim() });
      });
    }
  }
  return hits;
}

test('AC-19: every COMPLETE/complete status write is the gate or an allowlisted, justified callsite', () => {
  const hits = scan();
  assert.ok(hits.length > 0, 'the scan must find the gate at minimum');

  const unlisted = hits.filter((h) => !ALLOWLIST.some((a) => a.file === h.file && a.match.test(h.text)));
  assert.deepEqual(
    unlisted.map((h) => `${h.file}:${h.line}  ${h.text}`),
    [],
    'NEW completion write(s) with no allowlist entry. Either route through the gate or add an entry here WITH a reason.',
  );
});

test('COMP-LIFECYCLE-BACKFILL: the HTTP-delegating MCP tool adds no COMPLETE writer', () => {
  const source = readFileSync(join(ROOT, 'server', 'compose-mcp-tools.js'), 'utf8');
  const start = source.indexOf('export async function toolBackfillCompletion');
  assert.notEqual(start, -1, 'backfill_completion must be implemented as an MCP tool');
  const body = source.slice(start, source.indexOf('\n}', start) + 2);
  assert.match(body, /_postLifecycle\(id, 'backfill', body\)/);
  assert.doesNotMatch(body, /_overrideOk|assertTerminalStatusAuthorized/);
});

test('AC-19: no stale allowlist entries — every entry still matches a live callsite', () => {
  const hits = scan();
  const stale = ALLOWLIST.filter((a) => !hits.some((h) => h.file === a.file && a.match.test(h.text)));
  assert.deepEqual(stale.map((a) => `${a.file} ${a.match}`), [], 'remove entries whose callsite is gone');
});

test('AC-19: the allowlist contains exactly one COMPLETE status write on feature.json, and it is the gate', () => {
  const hits = scan().filter((h) => /status: 'COMPLETE'/.test(h.text));
  assert.deepEqual(hits.map((h) => h.file), ['lib/completion-gate.js']);
});