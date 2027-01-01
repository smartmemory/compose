// Inspect the exact run and step pairs behind each count, without leaving the comparison.
import React from 'react';
import { Dialog, DialogContent, DialogDescription, DialogTitle, DialogTrigger } from '../../ui/dialog.jsx';
import { stamp } from '../../../lib/lessonView.js';
import LessonRun from './LessonRun.jsx';
import './revisionOutcomes.css';

const labels = { held: 'Succeeded', 'not-holding': 'Failure recurred', unknown: 'Unknown' };
const sides = { offered: 'Guidance offered', without: 'No offer' };
const when = row => row.offeredAt ?? row.at;
const date = ms => new Date(ms).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' });

function Inspect({ period, side, total, children }) {
  const title = 'Text ' + period.text.number + ' · ' + sides[side];
  const rows = [...period[side]].sort((a, b) => Date.parse(when(b)) - Date.parse(when(a)));
  return <Dialog>
    <DialogTrigger className="ro-cell" aria-label={title + ' · ' + total + ' · Inspect results'}>
      {children}
    </DialogTrigger>
    <DialogContent className="max-h-[85dvh] w-[min(34rem,94vw)] overflow-y-auto p-5 text-sm [overflow-wrap:anywhere]">
      <DialogTitle className="pr-5">{title}</DialogTitle>
      <DialogDescription>{period.group.flow} · {total}. Each result covers one step in one run.</DialogDescription>
      <ol aria-label="Results in this comparison">
        {rows.map(row => <li key={JSON.stringify([row.runId, row.stepId])} className="space-y-1 border-t py-3 text-xs">
          <strong>{labels[row.outcome]}</strong> · {row.stepId}
          <p>{side === 'offered' ? 'Offered' : 'Started'} {stamp(when(row))}
            {side === 'offered' && (row.reportedUse ? ' · Use reported' : ' · Use unknown')}</p>
          <code className="text-muted-foreground">{row.runId}</code>{' '}
          <LessonRun runId={row.runId} stepId={row.stepId} />
        </li>)}
      </ol>
    </DialogContent>
  </Dialog>;
}

function Result({ period, side }) {
  const { runs, cameBack, unknown, held } = period.group[side];
  if (!runs) return <span className="p-2 text-muted-foreground">No runs</span>;
  const total = cameBack + ' of ' + runs + ' recurred' + (unknown ? ', ' + unknown + ' unknown' : '');
  return <Inspect {...{ period, side, total }}>
    <span className="ro-value"><b>{cameBack} of {runs}</b>{unknown > 0 && <span>{unknown} unknown</span>}</span>
    <span className="ro-track" aria-hidden="true">
      <span className="ro-repeated" style={{ flexGrow: cameBack }} />
      <span className="ro-passed" style={{ flexGrow: held }} />
      <span className="ro-unknown" style={{ flexGrow: unknown }} />
    </span>
  </Inspect>;
}

export default function RevisionOutcomes({ pair, incomplete }) {
  if (!pair) return null;
  if (pair.unavailable) return <p role="note">The two latest texts lack matching results for the same workflow and steps.
    Inspect each text separately.</p>;
  const periods = [pair.first, pair.last];
  return <section className="ro" aria-label="Repeat failures by revision">
    <div className="ro-head">
      <h5>Repeat failures</h5>
      <span>{pair.last.group.flow} · {pair.last.group.steps.join(', ')}</span>
      <span className="ro-key">
        <span><i className="ro-repeated" />Recurred</span>
        <span><i className="ro-passed" />Succeeded</span>
        <span><i className="ro-unknown" />Unknown</span>
      </span>
    </div>
    <div className="ro-plot">
      <span className="text-muted-foreground">First offer</span>
      {periods.map(p => <div key={p.text.revisionId} className="ro-label">
        <strong>Text {p.text.number}</strong> <span>{date(p.start)}</span>
      </div>)}
      {Object.entries(sides).map(([key, label]) => <React.Fragment key={key}>
        <strong>{label}</strong>
        {periods.map(p => <Result key={p.text.revisionId} period={p} side={key} />)}
      </React.Fragment>)}
    </div>
    <p className="ro-hint">Select a count to inspect the runs. Each step counts once per run, including unknown results.</p>
    <div className="ro-limit">
      {pair.unchanged && <strong>Same guidance in both texts. </strong>}
      {pair.used === 0 ? 'No use was reported in these runs.' : 'Use was reported for ' + pair.used + ' of ' + pair.offers + ' offers.'}
      {' '}{pair.tooFew && 'Too few known results to compare. '}
      {incomplete && 'Coverage is incomplete. '}
      Other differences between runs could explain the results.
    </div>
  </section>;
}
