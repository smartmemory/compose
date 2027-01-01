import React from 'react';
import { ChevronRight, CircleCheck, CirclePause } from 'lucide-react';
import { count } from './model.js';
import { personalReading } from './monitor/personal.js';
import { AlertCount } from './Alerts.jsx';
import { HeldStepCount } from './HeldSteps.jsx';
import { approvalsCount } from './Approvals.jsx';
import { followUpCount, otherCount, hasSeparateWork, unreadWords } from '../components/cockpit/notify/notifyLogic.js';
import './project-attention.css';

/** "No decisions waiting" is said only when every place they are recorded was read. */
export function decisionsText({ decisions, asksUnread, asksAbsent, asks, workElsewhere }, approvals = { rows: [], unread: [] }) {
  const n = decisions?.length;
  const open = approvals?.rows.length ?? 0;
  const elsewhere = approvals?.other?.length ?? 0;
  const reviews = approvals?.followUps?.length ?? 0;
  const unread = approvals ? unreadWords([...approvals.unread, ...approvals.followUpsUnread ?? []]) : 'still reading approvals';
  // A08-F4: open approvals and reviews are said here too, and one that could not be read is named.
  const more = [open ? approvalsCount(open) : '', reviews ? followUpCount(reviews) : '', elsewhere ? otherCount(elsewhere) : '', unread].filter(Boolean);
  const other = workElsewhere ? asks?.filter(row => row.src === 'owner-queue').length : 0;
  if (other) more.push(other + (other === 1 ? ' question' : ' questions') + ' in another project');
  const say = (first) => [first, ...more].join(', ');
  if (n == null) return say('Decisions could not be read');
  if (asksUnread) return say(n + ' awaiting your decision, others could not be read');
  if (n) return say(n + ' awaiting your decision');
  if (open || reviews || elsewhere || other) return more.join(', ');
  return say(asksAbsent ? 'No decisions recorded yet' : unread ? 'No questions waiting' : 'No decisions waiting');
}

// COMP-OVERVIEW-1 (plan section 4): decisions, open alerts, held efforts and held steps are four separate numbers.
export function Attention({ data, filter, show, workspaceId, go, alerts = null, approvals, error }) {
  const personal = personalReading(data, approvals, error);
  const known = !personal.partial && !personal.checking;
  const separate = hasSeparateWork(approvals);
  const clear = known && !personal.count && !separate && !data.asksAbsent && data.decisions != null && !data.workElsewhere;
  const summary = decisionsText(data, approvals);
  const message = error ? personal.count || separate ? 'Last known · ' + summary : 'Check decisions again' : summary;
  const held = count(data.efforts, 'held');
  return (
    <div className="attention" role="group" aria-label="Project attention">
      {known && !personal.count && separate && <span className="owner-quiet">No personal requests</span>}
      <button type="button" className="owner-request" data-testid="monitor-personal" onClick={() => go('review')}>
        <CircleCheck size={18} className={clear ? 'done' : 'next'} />
        <span>
          {personal.count > 0 && <strong>Needs you {personal.count}{!known && ' · Partial'}</strong>}
          <span className={personal.count > 0 ? 'request-sources' : undefined}>{message}</span>
        </span>
        <ChevronRight />
      </button>
      {!data.workElsewhere && <>
        {held ? <button type="button" onClick={() => filter('held')}>
          <CirclePause className="held" />
          {held + ' held ' + (held === 1 ? 'effort' : 'efforts')}
          <ChevronRight />
        </button> : <span className="number">{data.heldUnread ? 'Held efforts unknown' : '0 held efforts'}</span>}
        <HeldStepCount {...{ data, show, workspaceId }} />
      </>}
      <AlertCount alerts={alerts} />
    </div>
  );
}
