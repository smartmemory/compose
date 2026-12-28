// lib/smartmemory-decision-guards.js — COMP-RECORDS-SM-DRAIN-1 fix r2
//
// 1. What this is
//   The ONE place Compose writes down which fields SmartMemory guards on a decision item, so
//   the records mirror (lib/records-sm-mirror.js) checks what it sends before it sends it, and
//   the shared test stub (test/helpers/smartmemory-stub.js) refuses exactly what the service
//   refuses. Three mismatches of this class reached the live service (fix r0 superseded_by on
//   add -> 500, r1b metadata `state` on PATCH -> 409); each was a field list kept in two heads.
//
// 2. The guards, as read on 2026-12-13 (sources by path:line; re-read them when either moves)
//   PATCH /memory/{id} on a decision (smart-memory-service memory_service/api/routes/crud.py:1951-1954
//     calls smart-memory-common service_common/security/decision_history.py:188-228
//     refuse_decision_lifecycle_edit): an ALLOW-list. The convenience body's metadata is merged
//     over the stored metadata (crud.py:1937-1944), lifted to root, and every root key must be
//     in CALLER_EDITABLE_DECISION_FIELDS (decision_history.py:58-70) or equal the stored value
//     exactly; anything else is 409 decision_history_protected (reason=lifecycle_field). A
//     write_mode other than merge is refused (reason=replace).
//   POST /memory/add (core smartmemory/memory/pipeline/stages/crud.py:194 ->
//     smartmemory/decisions/lifecycle_notes.py:297-333 refuse_caller_replaced, links=True):
//     root or metadata `status` "superseded", a truthy `superseded` flag, or any non-empty
//     LINK_FIELDS value (lifecycle_notes.py:122-182) -> ReplacedStateRefused (a 500 on add).
//   Links: a protected link type to or from a decision through the generic link routes is 409
//     (decision_history.py:43-55, 130-148); the mirror links only through POST
//     /memory/{old}/supersede-link.

/** decision_history.CALLER_EDITABLE_DECISION_FIELDS (decision_history.py:58-70). */
export const CALLER_EDITABLE_DECISION_FIELDS = Object.freeze([
  'content', 'rationale', 'tags', 'rejected_alternatives', 'constraints', 'decided_by', 'recommended_by', 'updated_at',
]);

/** lifecycle_notes.LINK_FIELDS (lifecycle_notes.py:122-182). */
export const LINK_FIELDS = Object.freeze([
  'superseded_by', 'superseded_at', 'superseded_reason', 'restored_from_replacement', 'restored_from',
  'legacy_version_marks', 'legacy_version_marks_run', 'depends_on_ids', 'depends_on_suggested_ids', 'depends_on_dismissed_ids',
]);

/** lifecycle_notes.REPLACED_STATUS / REPLACED_FLAG (lifecycle_notes.py:286-287). */
export const REPLACED_STATUS = 'superseded';
export const REPLACED_FLAG = 'superseded';

/** decision_history.PROTECTED_DECISION_LINKS (decision_history.py:43-55). */
export const PROTECTED_DECISION_LINKS = Object.freeze([
  'SUPERSEDES', 'SUPERSEDED_BY', 'ROLLOUT_NEXT', 'DERIVED_FROM', 'CONTRADICTS', 'PRODUCED', 'HAS_VERSION', 'SUPERSESSION_UNDONE',
]);

const truthy = (v) => (typeof v === 'string' ? ['true', '1', 'yes'].includes(v.trim().toLowerCase()) : Boolean(v));

/** Strict deep equality (decision_history._same): same type and value, recursively. */
export function sameValue(a, b) {
  if (a === b) return true;
  if (typeof a !== typeof b || a === null || b === null || typeof a !== 'object') return false;
  if (Array.isArray(a) !== Array.isArray(b)) return false;
  const ka = Object.keys(a);
  const kb = Object.keys(b);
  return ka.length === kb.length && ka.every((k) => Object.hasOwn(b, k) && sameValue(a[k], b[k]));
}

/** isDecision (decision_history.is_decision): memory_type "decision", any case and padding. */
export const isDecision = (row) => typeof row?.memory_type === 'string' && row.memory_type.trim().toLowerCase() === 'decision';

/**
 * The keys refuse_caller_replaced refuses on an add (root and metadata), sorted; [] = allowed.
 * `stored` is the existing row when the add names one (flat), else none.
 */
export function addViolations(body, stored = {}) {
  const claims = new Set();
  for (const carrier of [body, body?.metadata]) {
    if (!carrier || typeof carrier !== 'object') continue;
    if (carrier.status === REPLACED_STATUS && stored.status !== REPLACED_STATUS) claims.add('status');
    if (REPLACED_FLAG in carrier && truthy(carrier[REPLACED_FLAG]) && !truthy(stored[REPLACED_FLAG])) claims.add(REPLACED_FLAG);
    for (const key of LINK_FIELDS) {
      const v = carrier[key];
      if (v !== undefined && v !== null && v !== '' && v !== stored[key]) claims.add(key);
    }
  }
  return [...claims].sort();
}

/** The stored row as one root map (decision_history._stored_root): metadata keys under root keys. */
function storedRoot(row) {
  const { metadata, ...root } = row ?? {};
  if (metadata && typeof metadata === 'object') for (const [k, v] of Object.entries(metadata)) if (!(k in root)) root[k] = v;
  return root;
}

/**
 * What PATCH /memory/{id} refuses on a decision row, as { reason, name } or null (allowed).
 * `patch` is the convenience body the client sends: { content?, metadata?, write_mode? }.
 * Non-decision rows are never refused here.
 */
export function patchViolation(stored, patch) {
  if (!isDecision(stored)) return null;
  const mode = String(patch?.write_mode ?? 'merge').trim().toLowerCase();
  if (mode !== 'merge') return { reason: 'replace', name: '-' };
  const props = {};
  if (patch?.content !== undefined) props.content = patch.content;
  if (patch?.metadata !== undefined) Object.assign(props, { ...(stored.metadata ?? {}), ...patch.metadata }); // crud.py merge, then lift
  const root = storedRoot(stored);
  for (const [key, value] of Object.entries(props)) {
    if (CALLER_EDITABLE_DECISION_FIELDS.includes(key)) continue;
    if (Object.hasOwn(root, key) && sameValue(root[key], value)) continue;
    return { reason: 'lifecycle_field', name: key };
  }
  return null;
}
