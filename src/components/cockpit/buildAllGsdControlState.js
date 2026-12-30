/**
 * buildAllGsdControlState.js — COMP-PARITY-8.
 *
 * Pure dispatch-shaping logic for <BuildAllGsdControl>. Kept JSX-free so it is
 * testable under `node --test` (which cannot parse JSX) and mirrors the repo
 * convention used by opsStripLogic.js.
 *
 * The component owns the React state + the confirm dialog + the startBuild call;
 * this module just answers two questions:
 *   - what payload does each action send to startBuild?
 *   - is a GSD submit currently allowed (non-empty feature code)?
 *
 * No React imports; fully testable in Node.js.
 */

import { GATE_STEP_LABELS } from '../vision/constants.js';

/** How a status reads in the list. The ordinary one (planned) is not repeated on every line. */
const STATE_WORDS = { IN_PROGRESS: 'already started', PARTIAL: 'partly done', PROPOSED: 'only proposed' };

/** What stands behind a feature in the list, or an empty string for an ordinary planned one. */
export function buildAllRemark({ status }) {
  return status === 'PLANNED' ? '' : STATE_WORDS[status] ?? String(status ?? '').toLowerCase().replaceAll('_', ' ');
}

const gateNames = (ids) => ids.map((id) => GATE_STEP_LABELS[id] ?? id.replace(/_gate$/, '').replaceAll('_', ' ')).join(', ');

/** What the approvals inside the builds will do, from the project's own pipeline and rules (lib/build-approvals.js). */
function approvalWords(approvals, many) {
  if (!approvals) return 'Which approvals these builds wait for could not be read. Be ready to be asked.';
  const { asked, given, judged } = approvals;
  if (!asked.length && !judged.length) {
    return given.length ? 'Approvals inside these builds are given automatically. Nobody is asked.' : 'These builds have no approvals.';
  }
  return [
    asked.length && (many
      ? `Each build waits for you at these approvals: ${gateNames(asked)}. The next one starts when it has ended.`
      : `The build waits for you at these approvals: ${gateNames(asked)}.`),
    judged.length && `Decided from the result, and you are asked when it is not clear: ${gateNames(judged)}.`,
    given.length && `Given automatically by the settings: ${gateNames(given)}.`,
  ].filter(Boolean).join(' ');
}

/**
 * The words around the list in the "Build all" question. Roadmap-wide and expensive, so the action is gated behind a
 * confirm (COMP-PARITY-8 design).
 */
export function buildAllConfirm({ order, approvals }) {
  const many = order.length !== 1;
  return {
    title: `Build ${many ? `these ${order.length} features` : 'this feature'}?`,
    intro: many ? 'They are built one after another, in this order. It can take long and is expensive.' : 'It can take long and is expensive.',
    approvals: approvalWords(approvals, many),
  };
}

/** Said instead of a question when the roadmap has nothing to build. */
export function nothingToBuild({ leftOut }) {
  const faults = leftOut.filter(row => row.fault);
  if (faults.length) {
    const issues = [...new Set(faults.map(row => row.why))];
    return 'Nothing to build now. ' + issues.join(' ');
  }
  const waiting = leftOut.filter((row) => row.waitsFor);
  if (waiting.length > 0) {
    const more = waiting.length > 3 ? ` ${waiting.length - 3} more wait too.` : '';
    return `Nothing to build now. ${waiting.slice(0, 3).map((row) => `${row.code} ${row.why}.`).join(' ')}${more}`;
  }
  return leftOut.length > 0
    ? `Nothing to build. All ${leftOut.length} features on the roadmap are done, blocked or set aside.`
    // The same words as NO_FEATURES in lib/build-all-plan.js, which a page cannot load.
    : 'Nothing to build. No feature was found on the roadmap. Give each one a row with its code in a table, or a section "### CODE-1 — Title".';
}

/** The same question before a GSD run: it names the one feature and says what starts. */
export function gsdConfirm({ featureCode, title }) {
  return {
    title: `Run GSD on ${featureCode}?`,
    body: `${title ? title + '. ' : ''}Agents work through all its tasks one after another. It can take long and is expensive.`,
  };
}

/**
 * Payload for the roadmap-wide batch build. No featureCode. `features` is the list the person was shown, so a feature
 * added to the roadmap in the meantime is not built along.
 *
 * @returns {{ mode: 'all', features: string[], revisions?: string[] }}
 */
export function buildAllPayload({ order }) {
  const revisions = order.map(row => row.sourceRevision);
  return { mode: 'all', features: order.map(row => row.code), ...(revisions.some(value => value !== undefined) && { revisions }) };
}

/**
 * Trims a raw feature-code input.
 *
 * @param {string} raw
 * @returns {string}
 */
export function normalizeFeatureCode(raw) {
  return (raw ?? '').trim();
}

/**
 * Whether a GSD submit is allowed for the given (raw) input — true only when the
 * trimmed feature code is non-empty.
 *
 * @param {string} raw
 * @returns {boolean}
 */
export function canSubmitGsd(raw) {
  return normalizeFeatureCode(raw).length > 0;
}

/**
 * Payload for a per-feature GSD dispatch. Returns null when the code is empty,
 * so callers can block the request and surface a validation error instead of
 * firing a code-less GSD build.
 *
 * @param {string} raw
 * @returns {{ featureCode: string, mode: 'gsd' } | null}
 */
export function gsdPayload(raw) {
  const featureCode = normalizeFeatureCode(raw);
  if (!featureCode) return null;
  return { featureCode, mode: 'gsd' };
}

/**
 * Narrow a preview in the service's order, never adding a feature. Only an open prerequisite in this
 * preview needs selecting. The server already checked completed and external dependencies, and checks again on start.
 * Rows from a legacy table are sequential by convention and do not declare hard links.
 */
export function batchSelection({ order, policy }, wanted) {
  const available = new Set(order.map(row => row.code));
  const ranks = new Map(), holds = new Map(), chosen = [];
  for (const row of order) {
    const missing = policy === 'declared'
      ? (row.prerequisites ?? []).filter(code => available.has(code) && !ranks.has(code)) : [];
    if (missing.length) holds.set(row.code, missing);
    else if (wanted.has(row.code)) ranks.set(row.code, chosen.push(row));
  }
  return { order: chosen, ranks, holds };
}

/** Searches leave the selection alone. Select matches uses all matching candidates before pagination. */
export function batchRows({ order, leftOut, policy }, review, { search, onlySelected }) {
  const term = search.trim().toLowerCase();
  const matches = row => !term || [row.code, row.title, row.why, ...(policy === 'declared' ? row.prerequisites ?? [] : [])]
    .some(value => value?.toLowerCase().includes(term));
  const ready = (onlySelected ? review.order : order).filter(matches);
  const held = onlySelected ? [] : leftOut.filter(matches);
  return { term, ready, held };
}

/** Count displaced choices once. For a chain, explain which missing prerequisite caused the cascade. */
export function droppedChoices({ holds }, wanted) {
  const dropped = [], missing = new Set();
  for (const [code, needs] of holds) {
    if (!wanted.has(code)) continue;
    dropped.push({ code, needs });
    for (const dependency of needs) if (!wanted.has(dependency)) missing.add(dependency);
  }
  return { dropped, missing: [...missing] };
}
