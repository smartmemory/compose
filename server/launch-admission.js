/**
 * launch-admission.js: may this filed unit be started now, and if not, why not.
 *
 * One rule for the list of work, the preview and the start itself, so that the list never offers what the preview refuses.
 * What the rule needs is read once per admission, however many units are asked about.
 */
import { existsSync } from 'node:fs';
import { membershipRevision, ownership, sourceRevision } from '../lib/roadmap-reader/membership.js';
import { planIdentity } from '../lib/roadmap-reader/plan-projection.js';
import { waveLimit } from './launch-wave-limit.js';
import { capture } from '../lib/roadmap-reader/snapshot.js';
import { projectRoadmap } from '../lib/roadmap-reader/relationships.js';
import { writableProjects } from '../lib/roadmap-service.js';
import { nothingStarted, readActivity } from '../lib/roadmap-activity.js';
import { openLocalWork } from '../lib/work-control-host.js';
import { changedFiles, deliveryHold, entryHold, executionLinks, fileHold, laneBusy, launchReview, occupiedKeys, ofAnotherProject, provenRows, resourceHold, runningFeatures } from '../lib/roadmap-dispatch.js';
import { launchReceipts } from '../lib/roadmap-launch-receipts.js';
import { resolveFleetReaders, readStratum } from './fleet-routes.js';

/** Why something is refused, in words for a person. A fault of the system itself has a code and no such words. */
export const refusalWords = (error) => (error.code ? 'Launch check unavailable' : String(error.message).slice(0, 300));

/** Read once, when it is first asked for. A failed read fails again for everybody. */
function once(read) {
  let answer;
  return () => {
    if (!answer) {
      try { const value = read(); answer = () => value; } catch (error) { answer = () => { throw error; }; }
    }
    return answer();
  };
}

/** Another start on the same lane still has no answer: name it and say what is known. */
const laneWait = (attempts, { unit }) => `Waits for the last start of ${unit}. ${attempts.of(unit).why}`;

/** The history of started jobs, with the units whose last word nobody has verified. */
function readHistory(root, data, links, receipts, settled) {
  const ended = new Set(receipts.filter((r) => settled.has(r.request)).map((r) => r.unit));
  const unverified = new Set();
  const activity = readActivity(root, data, Date.now(), (unit, kind) => {
    if (!ended.has(unit) && ['running', 'requested', 'queued'].includes(kind)) unverified.add(unit);
  });
  const rows = provenRows(activity.rows, receipts, settled);
  const unknown = activity.replayError ||
    (activity.coverage === 'unknown' && !(activity.status === 'unavailable' && nothingStarted(root, settled)));
  return { rows, unverified, unknown, invalid: activity.invalid, occupancy: occupiedKeys(data, links, rows) };
}

/** Everything the rule reads. Each part is read once. */
function readings(root, ctx, entries, settled) {
  const data = once(() => projectRoadmap(capture(root).data));
  const links = once(() => {
    const work = openLocalWork(root, { system: true });
    return executionLinks(data(), work ? { roadmapProject: work.roadmapProject, records: work.monitoring().records } : {}, entries);
  });
  const receipts = once(() => launchReceipts(root));
  return {
    root, data, links, receipts,
    waveLimit: once(() => waveLimit(ctx)),
    fleet: once(() => readStratum(resolveFleetReaders(ctx.env), ctx.env)),
    rules: once(() => ownership(root)),
    writable: once(() => writableProjects(root, data())),
    records: once(() => new Map([...data().features, ...data().references].map((f) => [f.id, f]))),
    history: once(() => readHistory(root, data(), links(), receipts(), settled)),
  };
}

/** The roadmap item a unit belongs to, or a refusal that names what is missing. */
function itemOf(read, entry, wanted) {
  const choices = read.links().byWork.get(entry.id);
  const feature = wanted ?? (choices?.size === 1 ? [...choices][0] : null);
  const row = read.data().features.find((r) => r.id === feature);
  if (row && read.writable().includes(row.project)) return row;
  const named = [entry.roadmapId, ...(entry.features ?? [])].filter(Boolean);
  if (!row && !wanted && choices?.has('@unresolved'))
    throw Error(`The roadmap of this project has no single item ${named.join(' or ')}, so nobody can tell whether ${entry.id} may start.`);
  throw Error('No authorized project for this feature');
}

function checkPrerequisites(read, row) {
  const rules = read.rules();
  rules.assert(row.id);
  if (row.depends_on.some((id) => rules.reason(id)))
    throw Error('Verify prerequisites in their owning workspaces before launching');
  const waits = row.depends_on.flatMap((id) => {
    const dep = read.records().get(id);
    if (!dep || dep.ambiguous || dep.invalidRecord) return [id + ' (its record cannot be read, so nobody can tell whether it is finished)'];
    return ['COMPLETE', 'DONE', 'LANDED', 'SHIPPED'].includes(dep.status) ? [] : [id + ' (not finished yet)'];
  });
  if (waits.length) throw Error('Waits for ' + waits.join(', '));
}

function checkItem(read, entry, wanted, settled, briefFilesOf) {
  const row = itemOf(read, entry, wanted);
  checkPrerequisites(read, row);
  const data = read.data(), links = read.links();
  const { rows, unverified, unknown, invalid, occupancy } = read.history();
  const files = changedFiles(row, [entry.id], briefFilesOf);
  const sharedFile = (starts) => fileHold(data, row, runningFeatures(rows, starts, settled), files, briefFilesOf);
  const hold = deliveryHold(row, links, rows) || resourceHold(row.id, occupancy) || sharedFile(read.receipts());
  if (hold) throw Error(hold);
  if (unknown)
    throw Error('The history of started jobs cannot be read, so nobody can tell what already runs. ' +
      'Check that Compose can open the project folder, then try again.');
  const open = [entry.id, ...(links.byFeature.get(row.id) ?? [])].some((unit) => unverified.has(unit));
  if (open || invalid) throw Error('An unverified attempt needs review');
  const review = () => ({
    ...launchReview(data, row, occupancy.active, files),
    subject: planIdentity(data.workspace, row.id, row.project),
    sourceRevision: sourceRevision(data, read.root, membershipRevision(read.rules().member)),
    requirements: row.build_requirements ?? [],
  });
  return { row, sharedFile, review };
}

/** Room on this computer: a free slot, and nothing at work on the lane. */
async function checkRoom(read, entry) {
  const fleet = await read.fleet();
  if (!Number.isInteger(fleet.max) || fleet.count !== fleet.jobs.length || fleet.count >= fleet.max)
    throw Error('No confirmed free fleet slot');
  const busy = fleet.jobs.find((j) => j.session === entry.lane || j.label === entry.label);
  if (busy) throw Error(laneBusy(entry.lane, busy.label));
  return { used: fleet.count, max: fleet.max };
}

function checkStandalone(root, entry) {
  if (entry.roadmapId || entry.features?.length || ownership(root).member ||
      existsSync(root + '/.compose/compose.json') || existsSync(root + '/.compose/roadmap-portfolio.json'))
    throw Error('A bound roadmap is required');
  if (entry.workKind === 'author' && entry.hold?.decision !== 'pass')
    throw Error(entry.hold?.line || 'Cadence clearance unavailable');
  return { workspace: 'standalone', revision: null, feature: entry.id };
}

/**
 * The rule for the work of one reading of the lists.
 * @returns {{ admit: Function, narrow: Function }}
 */
export function admission(root, ctx, entries, attempts) {
  const { settled } = attempts;
  const read = readings(root, ctx, entries, settled);

  /** What a start of this unit is bound to. Throws the reason when it cannot start. `room: false` leaves out who takes the places now. */
  async function admit(entry, body, { room = true } = {}) {
    if (!entry.launchable) throw Error(entry.why || 'Unit unavailable');
    const unanswered = attempts.waiting.find((r) => r.unit !== entry.id && r.lane === entry.lane);
    if (unanswered) throw Error(laneWait(attempts, unanswered));
    let binding;
    if (body.standalone) binding = checkStandalone(root, entry);
    else {
      const limits = room ? await checkRoom(read, entry) : undefined;
      if (entry.kind === 'wave') {
        const wave = await read.waveLimit();
        if (!Number.isSafeInteger(wave.running)) throw Error('Wave claim count unavailable. Check the running steps.');
        if (wave.running >= wave.max) throw Error('Wave limit reached. Wait for a running step to finish.');
        if (limits) limits.wave = wave;
      }
      const data = read.data();
      if (data.workspace !== body.workspace || (body.revision !== undefined && data.revision !== body.revision))
        throw Error('Roadmap changed. Reload before starting.');
      const { row, sharedFile, review } = checkItem(read, entry, body.feature, settled, ctx.briefFiles);
      const hold = entryHold(entry, row.id, read.links());
      if (hold) throw Error(hold);
      binding = { workspace: data.workspace, revision: data.revision, feature: row.id, member: read.rules().member, review, sharedFile,
        requirements: row.build_requirements, limits };
    }
    const sibling = attempts.waiting.find((r) => r.unit !== entry.id && r.feature === binding.feature);
    if (sibling) throw Error(laneWait(attempts, sibling));
    return binding;
  }

  /** The entries of this project, each launchable only when `admit` lets it start. Without a readable roadmap nothing is left out. */
  async function narrow(body, options) {
    let own = entries;
    if (!body.standalone) {
      try {
        const foreign = ofAnotherProject(read.data(), read.links());
        own = entries.filter((entry) => !foreign(entry));
      } catch (error) {
        console.warn(`[launch] WARNING: the roadmap cannot be read (${error.message}), so the list may show work of other projects`);
      }
    }
    const refused = new Map();
    for (const entry of own) if (entry.launchable) {
      try { await admit(entry, body, options); } catch (error) { refused.set(entry, refusalWords(error)); }
    }
    for (const [entry, why] of refused) Object.assign(entry, { launchable: false, why });
    return own.sort((a, b) => Number(b.launchable) - Number(a.launchable) || a.id.localeCompare(b.id));
  }
  return { admit, narrow, waveLimit: read.waveLimit };
}
