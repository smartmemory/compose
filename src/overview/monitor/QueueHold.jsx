// The index intentionally excludes free-form notes. Read the selected record
// only after inspection, with the active workspace and a fresh identity check.
import React, { useState } from 'react';
import { ArrowRight, MessageCircleQuestion } from 'lucide-react';
import { requestKey } from '../../../lib/decision-place.js';
import { stripTag } from '../../../lib/owner-queue-class.js';
import { checkUnitId } from '../../../lib/unit-record.js';
import { useWorkspaceRead } from '../../components/roadmap/reader/useReader.js';
import { readHold } from './recordContext.js';
import { stamp } from './projectActivity.js';

export function QueueHold({ row, workspace }) {
  const [revision, retry] = useState(0);
  const id = row.unit.id;
  const path = checkUnitId(id).ok ? '/api/units/' + encodeURIComponent(id) + '/record' : null;
  const result = useWorkspaceRead(workspace, path, revision);
  if (!path) return <p>Hold details are unavailable for this record.</p>;
  if (!result.key) return <p role="status">Reading the hold…</p>;
  return <HoldNote row={row} record={result.data} retry={() => retry(n => n + 1)} />;
}

export function HoldNote({ row, record, retry }) {
  const note = readHold(row, record);
  if (!note) return <p role="status">Could not confirm this hold against the queue record.{' '}
    {retry && <button type="button" onClick={retry}>Check again</button>}</p>;
  const label = note.source === 'land outcomes' ? 'Landing note' :
    note.source === 'stamp owner_waits' ? 'Owner wait' : 'Queue note';
  return <div className="mon-hold">
    <small>{label}{note.at != null && ' · ' + stamp(note.at)}
      {note.partial && ' · Partial queue coverage'}</small>
    <p>{note.note || 'The record gives no reason for this hold.'}</p>
  </div>;
}

export function RecordQuestions({ context, data, decide }) {
  const { linked, step, uncertain } = context;
  if (!decide || data.workElsewhere) return null;
  const incomplete = !data.asks || data.asksUnread || data.effortsUnread;
  return <div className="mon-questions">
    {linked.map(q => <button type="button" key={requestKey(q)} onClick={() => decide(q, step)}>
      <MessageCircleQuestion />{stripTag(q.title || q.id)} <ArrowRight />
    </button>)}
    {incomplete ? <small>Open questions could not be fully checked.</small> :
      uncertain ? <small>Check Decisions to identify the task for the remaining questions.</small> :
      !linked.length && <small>No open question is linked to this queue record.</small>}
  </div>;
}
