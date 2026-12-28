/**
 * feature-fault-words.js: what a person reads when a new feature could not be saved, or was saved without its roadmap row.
 * The writer's own message stays in the answer as `detail` and in the log.
 */
import { ROADMAP_AUTHORITY } from './roadmap-reader/legacy-access.js';
import { maskSecrets } from './mask-secrets.js';

const HAND_CHANGED = 'Rows of ROADMAP.md were changed by hand and differ from the saved features';
const names = (list) => (list?.length ? ` (${list.join(', ')})` : '');

const lineOf = (err) => (err.lines?.[0]?.lineNo ? ` near line ${err.lines[0].lineNo}` : '');
const textWords = (err) => `Text${lineOf(err)} in ROADMAP.md would be lost. Check the headings, code blocks and section marks there`;
const TEXT_CODES = ['ROADMAP_PROSE_LOSS', 'ROADMAP_UNBALANCED_MARKER'];
/** What a person reads when a write of ROADMAP.md would lose their text, or null. */
export const textFaultWords = (err) => (TEXT_CODES.includes(err?.code) ? textWords(err) : null);

/** A gate can refuse the status write after saving the evidence. Keep the
 * location of protected text, never the excerpt from the person's file. */
export function completionRefusalWords({ refusedAt, error, reasons, result }) {
  const lead = result
    ? 'The evidence was saved, but the feature was not marked complete.'
    : 'The feature was not marked complete.';
  if (error?.code === 'ROADMAP_PROSE_LOSS') {
    return `${lead} Updating ROADMAP.md would discard your text${lineOf(error)}. Preserve that text before retrying the status update.`;
  }
  const text = textFaultWords(error);
  if (text) return `${lead} ${text} before retrying.`;
  if (error?.code === 'ROADMAP_RECORD_UNREADABLE') {
    return `${lead} Repair the unreadable feature record${names(error.codes)} before regenerating ROADMAP.md.`;
  }
  const problem = recordWriteWords(error);
  if (problem) return `${lead} ${problem}`;
  if (refusedAt === 'write') return `${lead} Check the project records and the current feature status before retrying.`;
  const details = (reasons ?? []).filter(reason => typeof reason === 'string').map(reason => (
    reason === 'commit_sha is required for evidence-bound completion'
      ? 'This project requires a commit for completion.'
      : reason
  ));
  const why = maskSecrets(details.join(' ')).replace(/[\u0000-\u001f\u007f]+/g, ' ').trim();
  return `${lead} ${why ? why.slice(0, 500) : 'Check the completion requirements for this project.'}`;
}

/** Share actionable write errors between item editing and the command line.
 * Do not pass filesystem details or absolute paths through to the page. */
export function recordWriteWords(err) {
  if (err?.code === 'ROADMAP_MEMBERSHIP') return err.message;
  if (['ENOSPC', 'EDQUOT'].includes(err?.code)) return 'There is no space left in the project folder. Free some space and try again.';
  if (['EACCES', 'EPERM', 'EROFS'].includes(err?.code)) return 'Compose cannot write to this project folder. Check its write permissions and try again.';
  if (err?.code === 'DIR_LOCK_TIMEOUT') return 'Another writer is still using this project. Try again in a moment.';
  return null;
}

const CREATE = {
  ...Object.fromEntries(TEXT_CODES.map((code) => [code, (err) => `Nothing was created. ${textWords(err)}, then try again.`])),
  FEATURE_EXISTS: () => 'This code is already used in this project. Choose another code, or open the feature that has it.',
  ROADMAP_PARTIAL_WRITE: () => 'The feature is saved, but ROADMAP.md could not be updated. Check that the file can be changed, then create the feature again with the same text to finish.',
  ROADMAP_ROW_DRIFT: (err) => `Nothing was created. ${HAND_CHANGED}${names(err.drift?.map((d) => d.code))}. Make the two agree, then try again.`,
  ROADMAP_RECORD_UNREADABLE: (err) => `Nothing was created. A saved feature cannot be read${names(err.codes)}, and its roadmap row would be lost. Repair its record or move it away, then try again.`,
  ROADMAP_HAND_WRITTEN: () => 'The roadmap of this project is written by hand, so a feature cannot be created here. Add it to ROADMAP.md.',
  [ROADMAP_AUTHORITY]: () => 'This project keeps its items in a shared roadmap, so a feature cannot be created here. Add it in Roadmap.',
  ROUNDTRIP_NOT_FIXED_POINT: () => 'Nothing was created. Compose cannot rewrite ROADMAP.md without changing other text in it. Check its headings and tables, then try again.',
};
export const createFaultWords = (err) =>
  CREATE[err?.code]?.(err) ?? 'The feature could not be created. Check that the project folder can be changed, then try again.';

export const DESIGN_MISSING = 'The first design document could not be written. Check that the project folder can be changed. The feature itself is saved, and its build writes the design.';

/** The item is saved and has no row in ROADMAP.md yet. `err` is why. */
export function rowMissingWords(err) {
  const lead = 'The item is saved, but it is not in ROADMAP.md yet. ';
  if (err.code === 'ROADMAP_ROW_DRIFT')
    return `${lead}${HAND_CHANGED}${names(err.drift?.map((d) => d.code))}. Make the two agree. The next new feature then brings this item with it.`;
  if (err.code === 'ROADMAP_RECORD_UNREADABLE')
    return `${lead}A saved feature cannot be read${names(err.codes)}. Repair its record. The next new feature then brings this item with it.`;
  if (textFaultWords(err)) return `${lead}${textWords(err)}. The next new feature then brings this item with it.`;
  return lead + 'Check that the file can be changed. The next new feature then brings this item with it.';
}
