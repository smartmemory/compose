// Results survive the pending row leaving the inbox. The durable copy stays in History.
import React, { useEffect, useRef } from 'react';
import { CircleCheck, CircleHelp, History, X } from 'lucide-react';

const time = new Intl.DateTimeFormat(undefined, { hour: 'numeric', minute: '2-digit' });

export default function ApprovalReceipts({ receipts, browse, dismiss }) {
  const latest = useRef(null);
  const first = receipts[0];
  useEffect(() => {
    if (!first || latest.current?.closest('[hidden]')) return;
    // A delayed reply can arrive during a comment on a different approval.
    const active = document.activeElement;
    if (active?.matches('input, textarea, [role="textbox"], [role="searchbox"]') || active?.isContentEditable) return;
    latest.current?.focus();
  }, [first]);
  return receipts.map(entry => {
    const { workspace, id, label, title, version, when, note, uncertain } = entry;
    const open = () => browse({ mode: 'history', workspace, approval: id, version });
    return (
      <div key={id} className="approval-receipt" ref={entry === first ? latest : undefined}
        data-testid="approval-receipt" role="status" tabIndex={-1}>
        <div>{version ? <CircleCheck aria-hidden="true" /> : <CircleHelp aria-hidden="true" />}
          <strong>{label}</strong>
          {when && <time dateTime={when}>{time.format(new Date(when))}</time>}
          {version && <code title={version}>{version.slice(0, 12)}</code>}
        </div>
        <span>{title}</span>
        {note && <small>{note}</small>}
        <div>
          {version && browse && <button type="button" data-focus={'approval-' + id} onClick={open}>
            <History aria-hidden="true" /> View result
          </button>}
          {uncertain ? <button type="button" onClick={() => window.location.reload()}>Reload to check</button> :
            <button type="button" aria-label={'Dismiss receipt for ' + title} onClick={() => dismiss(entry)}>
              <X aria-hidden="true" />
            </button>}
        </div>
      </div>
    );
  });
}
