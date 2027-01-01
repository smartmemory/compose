// The same records, project binding and resolution controls as the alert drawer.
// Clearing an alert never removes a pending decision.
import React from 'react';
import { ArrowRight } from 'lucide-react';
import { useWorkspace } from '../contexts/WorkspaceContext.jsx';
import { useNavigation } from '../lib/navigation.jsx';
import GateControls from '../components/cockpit/notify/GateControls.jsx';
import ApprovalReceipts from './ApprovalReceipts.jsx';
import { approvalEntries, approvalFocus } from './ProjectApprovals.jsx';
import { gateKeyOf, composeGateRef } from '../components/cockpit/notify/gatePublishers.js';
import { openRow, openAlertsTray } from '../components/cockpit/notify/NotifyChip.jsx';
import { followUpCount, otherCount, unreadWords } from '../components/cockpit/notify/notifyLogic.js';

export const approvalsCount = n => n + (n === 1 ? ' approval waiting' : ' approvals waiting');
const capital = (text) => text.replace(/^./, (c) => c.toUpperCase());

/** The card loads what changed after it is shown, and grows. It stays in view until the person does anything or focus leaves it. */
function keepInView(card) {
  const show = () => card.scrollIntoView?.({ block: 'nearest', behavior: 'instant' });
  show();
  if (typeof ResizeObserver === 'undefined') return () => {};
  const acts = ['wheel', 'touchmove', 'pointerdown', 'keydown'];
  const grown = new ResizeObserver(() => (document.activeElement === card ? show() : stop()));
  const stop = () => { grown.disconnect(); acts.forEach(act => window.removeEventListener(act, stop, true)); };
  acts.forEach(act => window.addEventListener(act, stop, true));
  grown.observe(card);
  return stop;
}

function useSelectedReview(approvals, target, workspaceId) {
  const selected = React.useRef(null);
  const visited = React.useRef(null);
  const following = React.useRef(null);
  const [missing, setMissing] = React.useState(null);
  const entries = approvalEntries(approvals?.rows ?? []);
  const pick = target && target !== missing
    ? entries.find(({ unique, row }) => unique && approvalFocus(workspaceId, row) === target)?.row : null;
  React.useEffect(() => {
    if (!target || !approvals || visited.current === target) return;
    visited.current = target;
    if (!pick) setMissing(target);
    // A late response must never interrupt a comment on another request.
    const card = selected.current;
    if (!card || card.closest('[hidden]') || document.activeElement !== document.body) return;
    card.focus({ preventScroll: true });
    following.current?.();
    following.current = keepInView(card);
  }, [approvals, target, pick]);
  React.useEffect(() => () => following.current?.(), []);
  const ordered = pick ? entries.filter(x => x.row === pick).concat(entries.filter(x => x.row !== pick)) : entries;
  return { entries: ordered, pick, selected, missing: !!target && missing === target };
}

/** The Decisions page's list. `approvals` null = still reading; undefined = this host has no such source. */
export function Approvals({ approvals, onNavigate, workspaceId, browse, target }) {
  const [receipts, setReceipts] = React.useState([]);
  const visible = receipts.filter(r => r.workspace === workspaceId);
  const report = entry => setReceipts(old => [entry, ...old.filter(r => r.id !== entry.id)]);
  const dismiss = entry => setReceipts(old => old.filter(r => r !== entry));
  const { refresh } = useWorkspace();
  const { entries, pick, selected, missing } = useSelectedReview(approvals, target, workspaceId);
  if (approvals === undefined) return null;
  if (approvals === null) return <p className="muted" role="status">Reading approvals…</p>;
  const { rows, unread, other = [], followUps = [], followUpsUnread = [] } = approvals;
  const unplaced = approvals.unplaced ?? [];
  const elsewhere = other.filter(r => r.placement === 'elsewhere').length;
  return (
    <>
      {missing &&
        <p className="caution" role="status">That approval is no longer an exact match. Check the current requests below.</p>}
      <ApprovalReceipts receipts={visible} browse={browse} dismiss={dismiss} />
      {!!unread.length && (
        <p className="caution" role="alert" data-testid="overview-approvals-unread">
          {capital(unreadWords(unread))}. There may be some waiting for you.
          {!!unplaced.length && <button type="button" className="ghost" onClick={refresh}>Check project again</button>}
        </p>
      )}
      {!!followUpsUnread.length && <p className="caution" role="status">{capital(unreadWords(followUpsUnread))}.</p>}
      {!!(rows.length || other.length || followUps.length || unplaced.length) && (
        <div className="decision-list" data-testid="overview-approvals">
          {!!rows.length && <h2>{approvalsCount(rows.length)}</h2>}
          {entries.map(({ key, row }) => <Approval key={key} selected={row === pick ? selected : null} {...{ row, onNavigate, workspaceId, report, receipts: visible }} />)}
          {!!unplaced.length && <section>
            <h2>Waiting for project information</h2>
            {unplaced.map(row => <Approval key={row.key} row={row} onNavigate={onNavigate} />)}
          </section>}
          {!!followUps.length && <details className="decision-group cadence-follow-ups">
            <summary>{followUpCount(followUps.length)} <span>Overdue reviews of landed work</span></summary>
            {followUps.map(row => <Approval key={row.key} {...{ row, onNavigate, workspaceId, report, receipts: visible }} />)}
          </details>}
          {!!other.length && <details className="decision-group other-approvals">
            <summary>{otherCount(other.length)} <span>{[elsewhere > 0 && elsewhere + ' elsewhere',
              other.length > elsewhere && (other.length - elsewhere) + ' unverified'].filter(Boolean).join(' · ')}</span></summary>
            <p className="muted">These runs still need an answer. Their folder or build record does not confirm a link to this project, so they are outside your count.</p>
            {other.map(row => <Approval key={row.key} {...{ row, onNavigate, workspaceId, report, receipts: visible }} />)}
          </details>}
          <button className="ghost" onClick={() => openAlertsTray({ includeEarlier: true })}>Open in alerts <ArrowRight /></button>
        </div>
      )}
    </>
  );
}

function Approval({ row, onNavigate, workspaceId, report, receipts, selected }) {
  const nav = useNavigation();
  const compose = row.kind === 'compose-gate';
  const ref = compose && (row.gateRef ?? composeGateRef(gateKeyOf(row.key)?.scope, row.gateId));
  const named = compose && !!row.detail;
  const here = !row.placement && ref && ref.workspaceId === workspaceId;
  const open = () => openRow(row, { nav, onNavigate });
  return (
    <article ref={selected} tabIndex={selected ? -1 : undefined} data-selected={selected ? true : undefined} className="decision-gate">
      <h3>{named ? row.detail : row.title}</h3>
      {named ? <small className="muted">{row.title}</small> : row.detail && <span>{row.detail}</span>}
      {selected && <small className="muted">{compose ? 'Request ' + row.gateId : 'Run ' + row.runId}</small>}
      {row.kind === 'review' && <small>Group {row.key.slice('review:'.length)}</small>}
      {workspaceId && row.approvalProject?.placement === 'here' && row.approvalProject.kind === 'build' && !row.placement && <small>Private build for this project</small>}
      {row.placement && <small>{row.placement === 'elsewhere' ? (compose ? 'Different workspace' : 'Different folder') : 'Project unverified'}
        {row.runId && <> · Run {row.runId}</>}</small>}
      {here && <div className="ov-plain">
        <GateControls gateId={ref.gateId} scope={ref.workspaceId} confirmApproval onResult={report}
          unconfirmed={receipts?.some(r => r.id === ref.gateId && r.uncertain)} />
      </div>}
      {compose && !here && workspaceId && <span className="muted">Open the gate’s project to make this decision.</span>}
      {(onNavigate || nav) && <button className="ghost" type="button" onClick={open}>
        {compose ? 'Open work' : row.kind === 'stratum-gate' ? 'Review in Stratum' : 'Review in Cadence'} <ArrowRight />
      </button>}
      {row.records?.length > 0 && <div className="review-records">
        {row.records.map((record, index) => {
          // The unit cell can contain free text. Open only a complete dated ID in the recorded lane.
          const unit = /^([a-zA-Z0-9][a-zA-Z0-9._-]*)@(\d{4}-\d{2}-\d{2})$/.exec(record);
          if (!unit || !row.lane || !nav?.openRoom) return <span key={index}>{record}</span>;
          return <button className="ghost" type="button" key={index}
            onClick={() => nav.openRoom('cadence', { kind: 'unit', id: unit[1], lane: row.lane })}>
            {unit[1]} · {unit[2]} <ArrowRight />
          </button>;
        })}
      </div>}
    </article>
  );
}

/** The one-line form for a plain project's home: shown only when something waits. */
export function ApprovalsLink({ approvals }) {
  if (!approvals) return null;
  const { rows, unread, other = [], followUps = [], followUpsUnread = [] } = approvals;
  const summary = [rows.length ? approvalsCount(rows.length) : '', followUps.length ? followUpCount(followUps.length) : '',
    other.length ? otherCount(other.length) : '', unreadWords([...unread, ...followUpsUnread])].filter(Boolean).join(', ');
  return summary ? <button className="ghost" onClick={() => openAlertsTray({ includeEarlier: true })} data-testid="overview-approvals-link">
    {summary} <ArrowRight />
  </button> : null;
}
