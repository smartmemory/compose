// Read the three sources independently. A partial answer still has useful holds, but cannot establish clearance.
import { useMemo } from 'react';
import { useInitiativePaths } from '../../../overview/useInitiativePaths.js';
import { useWorkspaceRead } from './useReader.js';
import { openDecisions } from './decisionPaths.js';

const record = (value) => value && typeof value === 'object' && !Array.isArray(value);
const identified = (row) => typeof row?.id === 'string' && row.id.length > 0;
// A gate can precede its tracker item. Keep it for the unplaced count without losing other approvals.
const approval = (row) => identified(row) && typeof row.status === 'string'
  && (row.itemId == null || typeof row.itemId === 'string');
const owner = (row) => typeof row?.kind === 'string' && typeof row.blocks === 'boolean';

// Do not treat a malformed row or a skipped question as a complete, empty list.
function readSources(vision, questions, initiative) {
  const partial = new Set();
  const rows = (source, values, valid) => {
    if (!Array.isArray(values)) {
      partial.add(source);
      return [];
    }
    const kept = values.filter(valid);
    if (kept.length !== values.length) partial.add(source);
    return kept;
  };
  if (vision?.stale || vision?.part) partial.add('vision');
  if (questions?.unreadable || questions?.warnings?.length) partial.add('questions');

  // An absent configuration normally has complete:false. A failed lookup of the shared configuration also has warnings.
  const unconfigured = initiative?.state === 'unconfigured' && !initiative.warnings?.length;
  if (!unconfigured && (!['ready', 'empty'].includes(initiative?.state) || initiative.complete === false))
    partial.add('initiative');
  const entries = initiative?.entries;
  if (!record(entries)) partial.add('initiative');
  const people = Object.entries(record(entries) ? entries : {}).map(([code, entry]) =>
    [code, { people: rows('initiative', entry?.people, owner) }]);

  return {
    partial,
    vision: { items: rows('vision', vision?.items, identified), gates: rows('vision', vision?.gates, approval) },
    questions: { gates: rows('questions', questions?.gates, identified) },
    initiative: { entries: Object.fromEntries(people) },
  };
}

export function useOpenDecisions({ workspace, index, project }) {
  const vision = useWorkspaceRead(workspace, '/api/vision/items');
  const questions = useWorkspaceRead(workspace, '/api/fleet/owner-gates');
  const initiative = useInitiativePaths(workspace);
  const sources = useMemo(() => readSources(vision.data, questions.data, initiative.data),
    [vision.data, questions.data, initiative.data]);
  const found = useMemo(() => openDecisions(index, project, sources), [index, project, sources]);
  const pending = (answer) => !answer.error && (answer.loading || !('data' in answer));
  const unread = (source, answer) => answer.error || (!pending(answer) && sources.partial.has(source));
  return {
    ...found,
    loading: [vision, questions, initiative].some(pending),
    unread: [
      unread('vision', vision) && 'approvals',
      unread('questions', questions) && 'questions to the owner',
      unread('initiative', initiative) && 'owner entries of initiatives',
    ].filter(Boolean),
  };
}
