/**
 * design-version.js: which version of a design a message is about (COMP-V2-GAPS-WAVE-2, B-DS2). Pure, for server and page.
 *
 * A design moves on when a decision is made or taken back, so its version is counted from the decisions that are stored with
 * it: 1 for a new design, one more for each decision and one more for each decision taken back. Nothing else is stored, and
 * the server and the page count the same.
 */
import { versionWords } from './work-version-words.js';

export function designVersion(decisions) {
  const list = Array.isArray(decisions) ? decisions : [];
  return 1 + list.length + list.filter((decision) => decision?.superseded).length;
}

/** Who wrote a message. Nothing recorded reads "author unknown", never a guess from the role. */
export function authorWords(author) {
  if (!author?.kind) return 'author unknown';
  if (author.kind === 'agent') return author.name ? `${author.name} (agent)` : 'an agent, name unknown';
  return author.name || 'a person, name unknown';
}

/** "design version 3", or "design version unknown" for an old message. */
export const aboutWords = (about) => (Number.isInteger(about?.design) ? `design version ${about.design}` : 'design version unknown');

/** Everything recorded about a message in one line: the item, the design's version and the project's version then. */
export function aboutInFull(message) {
  if (!message?.about) return 'Nobody recorded which version of the design this is about.';
  return `About ${message.item || 'the product'}, ${aboutWords(message.about)}, project ${versionWords(message.about.work)}`;
}

const dayOf = (iso) => { const d = new Date(iso); return [d.getFullYear(), d.getMonth() + 1, d.getDate()].map((n) => String(n).padStart(2, '0')).join('-'); };

/** Which design a completed one is, and the version it was completed at. Null while it is open. */
export function completedWords(session) {
  if (session?.status !== 'complete') return null;
  const name = session.featureCode ? `Design of ${session.featureCode}` : 'Design of the product';
  const { completedAt, completedFrom } = session;
  const at = completedFrom ? `${aboutWords(completedFrom)}, project ${versionWords(completedFrom.work)}` : 'version not recorded';
  return `${name}, complete${completedAt ? ` since ${dayOf(completedAt)}` : ''}, ${at}`;
}

/** The text of a completed design as its file holds it: below its title, or above everything without one, it says what it is. */
export function namedDocument(text, session) {
  const line = `*${completedWords(session)}.*`;
  const [, title, rest] = /^\s*(# [^\n]*)\n?([\s\S]*)$/.exec(text) ?? [];
  return title ? `${title}\n\n${line}\n\n${rest.replace(/^\s*\n/, '')}` : `${line}\n\n${text}`;
}

/**
 * The line `namedDocument` writes. It says which version of a design this is, not what the feature is, so whoever reads the first
 * text of a document as its description or title leaves it out. Known by its form: documents written before have it too.
 */
export const isDesignNameLine = (line) => /^\*Design of (?:the product|\S+), complete(?: since \d{4}-\d\d-\d\d)?, (?:design version (?:\d+|unknown), project .*|version not recorded)\.\*$/.test(line.trim());

/** What a design was started from: the feature's record and the project as they were then. */
export function startedWords(session) {
  if (!session?.startedFrom) return 'started from an unknown version';
  const { record, work } = session.startedFrom;
  const item = session.featureCode ? `the record of ${session.featureCode}, ${record ? `version ${record.slice(0, 6)}` : 'version unknown'}, and ` : '';
  return `started from ${item}project ${versionWords(work)}`;
}
