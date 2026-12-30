// The same records, project binding and resolution controls as the alert drawer.
// Clearing an alert never removes a pending decision.
import React from 'react';
import { ArrowRight } from 'lucide-react';
import { useNavigation } from '../lib/navigation.jsx';
import GateControls from '../components/cockpit/notify/GateControls.jsx';
import ApprovalReceipts from './ApprovalReceipts.jsx';
import { gateKeyOf, composeGateRef } from '../components/cockpit/notify/gatePublishers.js';
import { openRow, openAlertsTray } from '../components/cockpit/notify/NotifyChip.jsx';
import { unreadWords } from '../components/cockpit/notify/notifyLogic.js';

export const approvalsCount = (n) => n + (n === 1 ? ' approval or review waiting' : ' approvals and reviews waiting');
const capital = (text) => text.replace(/^./, (c) => c.toUpperCase());

/** The Decisions page's list. `approvals` null = still reading; undefined = this host has no such source. */
export function Approvals({ approvals, onNavigate, workspaceId, browse }) {
  const [receipts, setReceipts] = React.useState([]);
  const visible = receipts.filter(r => r.workspace === workspaceId);
  const report = entry => setReceipts(old => [entry, ...old.filter(r => r.id !== entry.id)]);
  const dismiss = entry => setReceipts(old => old.filter(r => r !== entry));
  if (approvals === undefined) return null;
  if (approvals === null) return <p className="muted" role="status">Reading approvals…</p>;
  const { rows, unread } = approvals;
  return (
    <>
      <ApprovalReceipts receipts={visible} browse={browse} dismiss={dismiss} />
      {!!unread.length && (
        <p className="caution" role="alert" data-testid="overview-approvals-unread">
          {capital(unreadWords(unread))}. There may be some waiting for you.
        </p>
      )}
      {!!rows.length && (
        <div className="decision-list" data-testid="overview-approvals">
          <h2>{approvalsCount(rows.length)}</h2>
          {rows.map(row => <Approval key={row.key} {...{ row, onNavigate, workspaceId, report, receipts: visible }} />)}
          <button className="ghost" onClick={openAlertsTray}>Open them in alerts <ArrowRight /></button>
        </div>
      )}
    </>
  );
}

function Approval({ row, onNavigate, workspaceId, report, receipts }) {
  const nav = useNavigation();
  const compose = row.kind === 'compose-gate';
  const ref = compose && (row.gateRef ?? composeGateRef(gateKeyOf(row.key)?.scope, row.gateId));
  const here = ref && ref.workspaceId === workspaceId;
  const open = () => openRow(row, { nav, onNavigate });
  return (
    <article className="decision-gate">
      <h3>{row.title}</h3>
      {row.detail && <span>{row.detail}</span>}
      {here && <div className="ov-plain">
        <GateControls gateId={ref.gateId} scope={ref.workspaceId} confirmApproval onResult={report}
          unconfirmed={receipts?.some(r => r.id === ref.gateId && r.uncertain)} />
      </div>}
      {compose && !here && <span className="muted">Open the gate’s project to make this decision.</span>}
      {(onNavigate || nav) && <button className="ghost" type="button" onClick={open}>
        {compose ? 'Open work' : row.kind === 'stratum-gate' ? 'Review in Stratum' : 'Review in Cadence'} <ArrowRight />
      </button>}
    </article>
  );
}

/** The one-line form for a plain project's home: shown only when something waits. */
export function ApprovalsLink({ approvals }) {
  if (!approvals?.rows.length) return null;
  return <button className="ghost" onClick={openAlertsTray} data-testid="overview-approvals-link">{approvalsCount(approvals.rows.length)} <ArrowRight /></button>;
}
