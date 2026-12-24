/**
 * build-feature-store.js: where a build reads its feature and keeps what it learned about it.
 *
 * In an ordinary project that is the tracker, unchanged. A roadmap that is enrolled (or kept by a portfolio) refuses writes to
 * the old feature records, and it should. There a build reads the feature through the roadmap's own reader, keeps its own
 * notes (size, lane, profile) in the project's build data, writes no old record, and says which status it could not set.
 */
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { resolveFeaturesPath } from './project-paths.js';
import { legacyAccess, ROADMAP_AUTHORITY } from './roadmap-reader/legacy-access.js';
import { capture } from './roadmap-reader/snapshot.js';

const FOLDER = 'build-notes';
/** What a build works out for itself. Everything else belongs to the roadmap. */
const NOTES = ['complexity', 'triageTier', 'lane', 'estimateSource', 'triageConfidence', 'profile', 'triageRationale',
  'triageTimestamp', 'escalationCount'];

// 1. Which project is it

/** True when the roadmap of `cwd` takes changes only through its own preview and apply. Any other fault is thrown. */
export function roadmapOwnsRecords(cwd) {
  try {
    legacyAccess([cwd, resolveFeaturesPath(cwd)]);
    return false;
  } catch (error) {
    if (error.code === ROADMAP_AUTHORITY) return true;
    // An unreadable setup is for the ordinary way to report, with its own words.
    return false;
  }
}

/** The words for a status the build could not set, or null when the roadmap already says it. */
export function statusNotStored(code, says, wanted) {
  if (says === wanted) return null;
  return `The roadmap still says ${says ?? 'nothing'} for ${code}. A build cannot change this roadmap. `
    + `Set ${code} to ${wanted} there.`;
}

// 2. The notes of the build

const notesFile = (cwd, code) => join(cwd, '.compose', 'data', FOLDER, encodeURIComponent(code) + '.json');

function readNotes(cwd, code) {
  let text;
  try { text = readFileSync(notesFile(cwd, code), 'utf8'); } catch (error) {
    if (error.code === 'ENOENT') return {};
    throw error;
  }
  try {
    const value = JSON.parse(text);
    return Object.fromEntries(NOTES.filter((key) => value?.[key] !== undefined).map((key) => [key, value[key]]));
  } catch {
    console.warn(`[build] WARNING: the build's notes on ${code} could not be read. Its size is worked out again.`);
    return {};
  }
}

function writeNotes(cwd, code, feature) {
  const file = notesFile(cwd, code);
  const folder = join(cwd, '.compose', 'data', FOLDER);
  mkdirSync(folder, { recursive: true });
  // Like the start claims: the folder must not make the project look changed.
  if (!existsSync(join(folder, '.gitignore'))) writeFileSync(join(folder, '.gitignore'), '*\n');
  const kept = Object.fromEntries(NOTES.filter((key) => feature[key] !== undefined).map((key) => [key, feature[key]]));
  writeFileSync(`${file}.${process.pid}.tmp`, JSON.stringify(kept, null, 2) + '\n');
  renameSync(`${file}.${process.pid}.tmp`, file);
}

// 3. The store

/** The row of `code` on the roadmap, under its own id or one it had before the roadmap was enrolled. */
function roadmapRow(cwd, code) {
  if (!existsSync(join(cwd, '.compose', 'roadmap-portfolio.json'))) return null;
  const rows = capture(cwd).data.features.filter((row) =>
    row.code === code || row.id === code || row.legacyId === code || row.aliases?.includes(code));
  if (rows.length > 1) throw new Error(`${code} is more than one item on this roadmap. Name it with its project.`);
  return rows[0] ?? null;
}

/** The tracker's methods a build uses, over a roadmap that owns its records. `tracker` answers everything else. */
function ownedStore(tracker, cwd) {
  const getFeature = async (code) => {
    const row = roadmapRow(cwd, code);
    // A product folder of a portfolio kept elsewhere still has its readable record.
    const record = row ? { code, status: row.status, description: row.title } : await tracker.getFeature(code);
    return record ? { ...record, ...readNotes(cwd, code) } : null;
  };
  const keep = async (code, feature, { status = true } = {}) => {
    const now = await getFeature(code);
    if (NOTES.some((key) => JSON.stringify(feature[key]) !== JSON.stringify(now?.[key]))) writeNotes(cwd, code, feature);
    const said = status && feature.status ? statusNotStored(code, now?.status, feature.status) : null;
    if (said) console.warn(`[build] ${said}`);
    return { ...feature, ...now, ...readNotes(cwd, code) };
  };
  const own = {
    roadmapOwned: true,
    getFeature,
    putFeature: keep,
    // Only a code the roadmap does not have gets here. It is built, and its absence is said.
    createFeature: async (code, feature) => {
      console.warn(`[build] ${code} is not on this roadmap, and a build cannot add it. It is built without a roadmap item.`);
      return keep(code, feature, { status: false });
    },
    persistFeatureRaw: async (code, feature) => { await keep(code, feature); },
  };
  return new Proxy(tracker, {
    get(target, name) {
      if (Object.hasOwn(own, name)) return own[name];
      const value = target[name];
      return typeof value === 'function' ? value.bind(target) : value;
    },
  });
}

/** The store of the project at `cwd`. Only the local tracker writes the old records, so only it is replaced. */
export async function buildFeatureStore(cwd) {
  const { providerFor } = await import('./tracker/factory.js');
  const tracker = await providerFor(cwd);
  return tracker.name() === 'local' && roadmapOwnsRecords(cwd) ? ownedStore(tracker, cwd) : tracker;
}
