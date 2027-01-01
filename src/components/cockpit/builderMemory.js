/**
 * builderMemory.js: what the "New pipeline" pane had open, kept while the pane is not on screen (COMP-V2-ACCEPTANCE-FIXES-1 N7).
 *
 * The pane unmounts whenever a run, another pane or another room is shown. Its workflow, the version it was read at and an edit
 * not saved yet live here in the meantime, one entry per project (module scope, the same pattern as PaneSwitcher's paneMemory).
 * It lasts as long as the page: a reload starts empty, so the browser asks first while an edit is not saved (A05-N4).
 *
 * Entry: { doc, name, source, clean, drafts, status, handledRun, operation }. `clean` is the text of the document as it was opened or last
 * saved, so `isEdited` can tell an unsaved edit. `drafts` keeps the edits that other workflows replaced.
 */
import { buildExport, emptySpec, parseImport } from '@smartmemory/stratum-ui/builder';
import { guardUnsaved } from '../../lib/unsavedGuard.js';

const kept = new Map();

/** The entry for `key` (the project's id); without one, a new entry that lasts as long as whoever asked for it. */
export function builderMemory(key) {
  if (key === undefined || key === null) return {};
  if (!kept.has(key)) kept.set(key, {});
  return kept.get(key);
}

export const docText = (doc) => JSON.stringify(doc ?? null);
/** What a pane nobody touched exports. */
export const freshDoc = () => buildExport(parseImport(emptySpec()));
export const isEdited = (doc, clean) => Boolean(doc) && docText(doc) !== (clean ?? docText(freshDoc()));

/** Entries of the panes on screen, with a function that reads what the pane holds now: its entry is only written when it leaves. */
const onScreen = new Map();
export function showsMemory(memory, read) {
  onScreen.set(memory, read);
  return () => onScreen.delete(memory);
}
// A new name typed over an opened workflow is an edit too: its file still carries the old one.
const isRenamed = (name, source) => Boolean(name && source?.name && name !== source.name);
const holdsUnsavedEdit = ({ doc, name, source, drafts, clean, invalid, unfinished }) =>
  Boolean(invalid || drafts?.some(draft => !draft.saved) || unfinished?.length) || isRenamed(name, source) || isEdited(doc, clean);
guardUnsaved(() => [...kept.values()].some((memory) => !onScreen.has(memory) && holdsUnsavedEdit(memory))
  || [...onScreen].some(([memory, read]) => holdsUnsavedEdit({ ...read(), clean: memory.clean })));
