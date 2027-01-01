/**
 * homeSectionsState.js — pure derivation of the Home sections (COMP-AUDIT-18).
 *
 * Everything comes from data the cockpit store already holds. Callers pass the
 * UNFILTERED items and gates (not the phase-filtered ones), so a sidebar phase
 * filter can never hide a pending gate from "Needs you".
 */
import { isGatePending, isTerminalBuildStatus } from '../../lib/pipeline-steps.js';
import { computeAttentionQueue, ATTENTION_PRIORITY } from './attentionQueueState.js';
import { gateItemFinder } from '../roadmap/reader/decisionPaths.js';

export const HOME_RECENT_LIMIT = 5;
const ERROR_LIMIT = 3;
const DONE_STATUSES = ['complete', 'done'];

function isFeature(item) {
  return item?.type === 'feature';
}

function time(iso) {
  const t = iso ? new Date(iso).getTime() : NaN;
  return Number.isNaN(t) ? 0 : t;
}

/** Every build whose program is gone and that can go on, the latest first. A build that just moved to the first place counts once. */
export function interruptedBuilds(activeBuild, otherBuilds) {
  const cut = [activeBuild, ...(otherBuilds ?? [])].filter((build) => build?.status === 'interrupted');
  return cut.filter((build, i) => cut.findIndex((other) => other.featureCode === build.featureCode && other.flowId === build.flowId) === i);
}

/**
 * @returns {{
 *   needsYou: { gates: {gate: object, item: object|null}[], queue: object[], errors: object[] },
 *   running: { build: object|null, waiting: boolean, agents: object[] },
 *   interrupted: object[],
 *   inProgress: object[],
 *   recentlyChanged: object[],
 *   recentBuilds: object[],
 * }}
 */
export function deriveHomeSections({ items = [], gates = [], agentErrors = [], activeBuild = null, otherBuilds = [], spawnedAgents = [], buildHistory = [] } = {}) {
  const itemOf = gateItemFinder(items);

  // "Pending" is the gate badge's rule: status === 'pending'.
  const pendingGates = gates
    .filter(g => g.status === 'pending')
    .map(gate => ({ gate, item: itemOf(gate) }));

  // Blocked items and open decisions; pending gates are listed as their own rows.
  const queue = computeAttentionQueue(items, gates)
    .filter(e => e.priority === ATTENTION_PRIORITY.BLOCKED || e.priority === ATTENTION_PRIORITY.DECISION);

  const errors = agentErrors.slice(-ERROR_LIMIT).reverse();

  const inProgress = items.filter(i => isFeature(i) && i.status === 'in_progress' && !i.notHere);

  // `updatedAt` is last-edit time, not completion time: the section says "last changed".
  const recentlyChanged = items
    .filter(i => isFeature(i) && DONE_STATUSES.includes(i.status))
    .sort((a, b) => time(b.updatedAt) - time(a.updatedAt))
    .slice(0, HOME_RECENT_LIMIT);

  const build = activeBuild && !isTerminalBuildStatus(activeBuild.status) ? activeBuild : null;

  // The build reading matches by item id, so each approval carries the id of the item it was placed on.
  const placed = pendingGates.map(({ gate, item }) => ({ ...gate, itemId: item?.id ?? null }));

  return {
    needsYou: { gates: pendingGates, queue, errors },
    running: { build, waiting: isGatePending(build, placed, items), agents: spawnedAgents.filter(a => a.status === 'running') },
    // Their programs are gone (Compose was closed), and they can go on.
    interrupted: interruptedBuilds(activeBuild, otherBuilds),
    inProgress,
    recentlyChanged,
    recentBuilds: buildHistory.slice(0, HOME_RECENT_LIMIT),
  };
}

export function needsYouCount(needsYou) {
  return needsYou.gates.length + needsYou.queue.length + needsYou.errors.length;
}
