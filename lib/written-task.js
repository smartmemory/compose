/**
 * The task of a build as its document says it: the first line somebody wrote as text.
 *
 * Left out: comments (also over several lines), front matter, headings, rules and empty list marks, and lines that only
 * give a label (`**Status:** PLANNED`, `**Owner**: x`, plain `Status: PLANNED`). Stratum leaves out the same comments and
 * status lines when it names a run (stratum ui/server/project.mjs, STATUS_LINE). The line that names a completed design is left out too.
 */
import { isDesignNameLine } from './design-version.js';

/** A whole line that only gives a state. The plain form takes one word, so a sentence stays ("Status: the pill is wrong"). */
const STATUS_LINE = /^(?:[>*-]\s+)?(?:\*\*status(?::\*\*|\*\*\s*:).*|status\s*:\s*[\w-]+)$/i;
/** Any other label in bold at the start of a line. */
const LABEL_LINE = /^(?:[>*-]\s+)?\*\*[^*]{1,60}(?::\*\*|\*\*\s*:)/;
/** Labels that stand before the task itself: only the label goes, its text stays. */
const TASK_LABEL = /^(?:[>*-]\s+)?\*\*(?:problem|goal|summary|symptom|task|description|bug)(?::\*\*|\*\*\s*:)\s*/i;
const HEADING = /^#{1,6}(?:\s+|$)/;
/** Titles our own templates write for somebody to fill in (server/artifact-templates/design.md, `compose fix`). */
const TEMPLATE_TITLE = /<feature name>|<symptom in one sentence>/i;

const linesOf = (content) => String(content ?? '')
  .replace(/^\uFEFF?---[ \t]*\r?\n[\s\S]*?\r?\n---[ \t]*(?=\r?\n|$)/, '')
  .replace(/<!--[\s\S]*?(?:-->|$)/g, '\n')
  .split('\n').map((line) => line.trim());

const hasWords = (line) => /[\p{L}\p{N}]/u.test(line.replace(/^(?:[>*+-]|\d+[.)])(?:\s+|$)/, ''));

/** The first real text of a document, or null. */
export function firstRealText(content) {
  for (const line of linesOf(content)) {
    if (HEADING.test(line) || STATUS_LINE.test(line) || isDesignNameLine(line)) continue;
    const text = line.replace(TASK_LABEL, '');
    if (!LABEL_LINE.test(text) && hasWords(text)) return text;
  }
  return null;
}

/** The title a document gives its item, without the item's code in front, or null. */
export function documentTitle(content, code) {
  const heading = linesOf(content).find((line) => HEADING.test(line) && hasWords(line.replace(HEADING, '')));
  if (!heading || TEMPLATE_TITLE.test(heading)) return null;
  const text = heading.replace(HEADING, '');
  const title = text.startsWith(code) ? text.slice(code.length).replace(/^\s*(?::|-|\u2013|\u2014)?\s*/, '') : text;
  return title || null;
}
