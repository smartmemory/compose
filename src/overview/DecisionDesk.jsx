// One inbox, the reviewed scope of decisions, and the history behind them.
// The editable controls stay mounted so looking up a reason preserves a draft.
import React from 'react';
import { History, ListChecks, MessageCircleQuestion } from 'lucide-react';
import { DecisionOrigin } from './TaskDecision.jsx';
import './decision-desk.css';

const Context = React.lazy(() => import('./DecisionHistory.jsx'));
const tabs = [
  ['pending', 'Needs you', MessageCircleQuestion],
  ['current', 'In effect', ListChecks],
  ['history', 'History', History],
];

export function DecisionDesk(props) {
  const { decision, review, browse, workspaceId, children } = props;
  const mode = review?.mode || 'pending';
  const wrong = (review?.workspace || review?.approval || review?.version) && review.workspace !== workspaceId;
  const choose = name => {
    if (name === mode && !wrong) return;
    const { repo, project } = !wrong && review || {};
    browse?.(name === 'pending' ? null : { mode: name, workspace: workspaceId, project, repo });
  };
  return (
    <section className="decision-desk" data-testid="overview-decisions">
      {decision && <DecisionOrigin {...props} />}
      {workspaceId && browse && <div className="decision-views" role="group" aria-label="Decisions">
        {tabs.map(([name, label, Icon]) => (
          <button key={name} type="button" aria-pressed={name === mode} onClick={() => choose(name)}>
            <Icon aria-hidden="true" />{label}
          </button>
        ))}
      </div>}
      <div hidden={mode !== 'pending'} className="decision-inbox">
        {children}
      </div>
      {mode !== 'pending' && (wrong ?
        <p className="caution" role="alert">This link belongs to another workspace. Reopen its project to see this decision.</p> :
        <React.Suspense fallback={<p role="status">Reading decisions…</p>}>
          <Context key={workspaceId} {...props} />
        </React.Suspense>)}
    </section>
  );
}
