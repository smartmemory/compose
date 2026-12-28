// COMP-V2-ACCEPTANCE-FIXES-1 (A08-F4): the approvals and reviews that wait on the owner, on the pages that say whether
// anything waits. The rows are the alert chip's own (notifyLogic.js `waitingApprovals`); they are decided in its tray.
import React from 'react';
import { ArrowRight } from 'lucide-react';
import { openAlertsTray } from '../components/cockpit/notify/NotifyChip.jsx';
import { unreadWords } from '../components/cockpit/notify/notifyLogic.js';

export const approvalsCount = (n) => n + (n === 1 ? ' approval or review waiting' : ' approvals and reviews waiting');
const capital = (text) => text.replace(/^./, (c) => c.toUpperCase());

/** The Decisions page's list. `approvals` null = still reading; undefined = this host has no such source. */
export function Approvals({ approvals }) {
  if (approvals === undefined) return null;
  if (approvals === null) return <p className="muted" role="status">Reading approvals…</p>;
  const { rows, unread } = approvals;
  return (
    <>
      {!!unread.length && (
        <p className="caution" role="alert" data-testid="overview-approvals-unread">
          {capital(unreadWords(unread))}. There may be some waiting for you.
        </p>
      )}
      {!!rows.length && (
        <div data-testid="overview-approvals">
          <h3>{approvalsCount(rows.length)}</h3>
          <ul>{rows.map((r) => <li key={r.key}>{r.title}</li>)}</ul>
          <button className="ghost" onClick={openAlertsTray}>Open them in alerts <ArrowRight /></button>
        </div>
      )}
    </>
  );
}

/** The one-line form for a plain project's home: shown only when something waits. */
export function ApprovalsLink({ approvals }) {
  if (!approvals?.rows.length) return null;
  return <button className="ghost" onClick={openAlertsTray} data-testid="overview-approvals-link">{approvalsCount(approvals.rows.length)} <ArrowRight /></button>;
}
