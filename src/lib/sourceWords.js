/**
 * sourceWords — a source that could not be read, in one plain sentence (COMP-ROOM-ROADMAP, report-x open point 4).
 *
 * The readers behind the Fleet (Cadence's board server, sm_status) report failures as raw text: a program name, a file path, an
 * error code. Every screen that shows them goes through here, so a person reads which source is missing and the raw text is in the
 * browser console. The number of failures and "there was one" are never lost: one raw text gives one sentence, equal ones once.
 */
const NAMES = [
  [/^owner_queue|^queue$|^owner$/i, "The owner's queue"],
  [/^queues\b/i, 'The list of work'],
  [/^cadence snapshot/i, "Cadence's last decision"],
  [/^cadence page/i, 'The Cadence status'],
  [/^cadence\b/i, 'Cadence'],
  [/^(diary|events\/)/i, 'The diary'],
  [/^history/i, 'The history'],
  [/^usage_watch|^seats?\b/i, 'The usage of the seats'],
  [/^(ps:|jobs: process sample)/i, 'The list of running programs'],
  [/^jobs\b/i, 'The list of jobs'],
  [/^sessions?\b/i, 'The list of sessions'],
  [/^(units\/|stat )/i, 'The papers of one unit'],
  [/^batch\/|^\S+ report:/i, 'The list of reviews'],
  [/^(LaunchAgents|launchctl|plist|log )/i, 'The list of background services'],
  [/^launch_gate/i, 'The launch check'],
  [/^disk/i, 'The disk reading'],
  [/^(spend|ceiling)/i, 'The spending'],
  [/^ledger/i, 'The ledger'],
  [/^sm_status/i, 'The status of the fleet'],
];

/** What went wrong, without the reader's own text. */
export function faultVerb(raw) {
  const s = String(raw ?? '');
  if (/ENOENT|no such file|can't open file|not found|\bmissing\b|^unknown unit\b/i.test(s)) return 'was not found';
  if (/timed? ?out|ETIMEDOUT|SIGTERM/i.test(s)) return 'took too long to answer';
  if (/partial|\bline \d+ unreadable|skipped/i.test(s)) return 'could only be read in part';
  return 'could not be read';
}

/** A source that is not there: a read that is tried again cannot find it either, so no screen promises that. */
export const isMissing = (raw) => faultVerb(raw) === 'was not found';

/** The short words beside a label; `retrying` when the screen reads it again by itself. The raw text goes to the browser console. */
export function notReadWords(raw, retrying = false) {
  whyWords(raw);
  return isMissing(raw) ? 'not found' : retrying ? 'not read, retrying' : 'not read';
}

const told = new Set();
function keepRaw(raw) {
  if (told.has(raw)) return;
  if (told.size > 200) told.clear();
  told.add(raw);
  console.warn('[source]', raw);
}

/** One raw failure as a sentence. `source` names the source when the text itself does not (a panel's own id). */
export function sourceWords(raw, source) {
  const text = String(raw ?? '').trim();
  if (text) keepRaw(source ? `${source}: ${text}` : text);
  const bare = text.replace(/^(WARNING|belt:)\s+/gi, '').replace(/^(WARNING|belt:)\s+/gi, '');
  const lane = /^([\w.-]+) lane(?: file unreadable|: queues\/)/.exec(bare);
  if (lane) {
    return /exists, so/.test(bare)
      ? `The work of ${lane[1]} is written in two files. Only one of them is read.`
      : `The work of ${lane[1]} could not be read. The other lanes are shown.`;
  }
  const inner = bare.replace(/^sm_status (?=\w+:)/i, '');
  const name = NAMES.find(([re]) => re.test(source ?? inner))?.[1] ?? 'One source';
  return `${name} ${faultVerb(bare)}.`;
}

/** A reader's own text: a path, an error code or class, a status number, JSON, or anything that is no whole sentence. */
const RAW = /\/[\w.-]+\/|\bE[A-Z]{4,}\b|\b\w*Error\b|\bHTTP\b|\b(?:route|status) \d{3}\b|[{}]|\.(?:json|jsonl|js|mjs|py|md|ya?ml)\b/;

/**
 * The words after "Could not load ...": a sentence written for a person stays, a reader's own text is only in the browser console.
 */
export function whyWords(raw) {
  const text = String(raw ?? '').trim();
  if (!text) return '';
  if (/^[A-Z][^]*[.!?]$/.test(text) && !RAW.test(text)) return text;
  keepRaw(text);
  return '';
}

/** "Could not load sessions." and the sentence that follows it: the reason when it is written for a person, else what the person can do. */
export const notLoadedWords = (head, raw, todo = '') => `${head} ${whyWords(raw) || todo}`.trim();

/** "The list of chains was not found." from a raw text; `what` is one thing, so the verb fits. A sentence for a person follows it. */
export function lostWords(what, raw) {
  const why = whyWords(raw);
  return why ? `${what} could not be read. ${why}` : `${what} ${faultVerb(raw)}.`;
}

/** One line of the unit index about its lanes ("print: stamp file not found") as a sentence that names the lane. */
export function laneFaultWords(raw) {
  const text = String(raw ?? '').trim();
  const lane = /^([\w.-]+): /.exec(text)?.[1];
  return lostWords(lane ? `The work of ${lane}` : 'The list of work', text);
}

/** One fault the unit index names in its own answer: of one lane, of the list of work, or a sentence written for a person. */
export function indexFaultWords(raw) {
  const text = String(raw ?? '').trim();
  return whyWords(text) || (/^[\w.-]+: /.test(text) ? laneFaultWords(text) : sourceWords(text));
}

/** A list of raw failures as sentences, equal ones once. A list with an entry never comes back empty. */
export function sourceWordsAll(errors) {
  return [...new Set(errors.map((e) => sourceWords(e)))];
}
