import React, { useMemo, useRef, useState } from 'react';
import { StartCopy } from '../build/StartCopy.jsx';
import { Button } from '../ui/button.jsx';
import { DialogContent, DialogDescription, DialogTitle } from '../ui/dialog.jsx';
import { batchRows, batchSelection, buildAllConfirm, buildAllRemark, droppedChoices } from './buildAllGsdControlState.js';

const PAGE = 50;
const codes = rows => new Set(rows.map(row => row.code));

function Choices({ plan, review, toggle, filter, setFilter, rows }) {
  const { search, onlySelected } = filter;
  const [limit, more] = useState(PAGE);
  const { order, leftOut, policy } = plan;
  const { ranks, holds } = review;
  const { term, ready, held } = rows;
  const size = ready.length + held.length;
  return <>
    {order.length + leftOut.length > 8 &&
      <div className="sticky top-0 flex items-center gap-2 bg-card py-2 text-xs">
        <input type="search" value={search} aria-label="Find a feature, dependency or hold" placeholder="Find a feature"
          className="min-h-10 min-w-0 flex-1 rounded border border-border bg-background px-3 text-sm"
          onChange={e => { setFilter({ search: e.target.value, onlySelected }); more(PAGE); }} />
        <button type="button" aria-pressed={onlySelected}
          className="min-h-10 rounded border border-border px-2 aria-pressed:bg-primary aria-pressed:text-primary-foreground"
          onClick={() => { setFilter({ search: '', onlySelected: !onlySelected }); more(PAGE); }}>Selected only</button>
      </div>}
    <div data-testid="build-all-list">
      {onlySelected && !ranks.size && <p className="py-2 text-xs">Turn off Selected only to choose features.</p>}
      {term && <p role="status" className="py-2 text-xs text-muted-foreground">{size} {size === 1 ? 'match' : 'matches'}. Search keeps all selections. Select matches replaces them with matching features only.</p>}
      <ul aria-label="Features to build" className="divide-y divide-border">
        {ready.slice(0, limit).map(row => {
          const { code, title, prerequisites } = row;
          const why = holds.get(code);
          const rank = ranks.get(code);
          const remark = buildAllRemark(row);
          return <li key={code}>
            <label className={'flex min-h-11 items-start gap-3 py-2 ' + (why ? 'cursor-default' : 'cursor-pointer')}>
              <input type="checkbox" aria-label={'Include ' + code} aria-describedby={'batch-' + code}
                className="mt-0.5 h-4 w-4 shrink-0 accent-primary" disabled={!!why} checked={!!rank} onChange={() => toggle(code)} />
              <span id={'batch-' + code} className="min-w-0">
                {rank && <span className="text-muted-foreground tabular-nums">{rank}. </span>}
                <strong className="font-medium">{code}</strong>{title ? ' ' + title : ''}
                {remark && <span className="text-muted-foreground"> ({remark})</span>}
                {why ? <span className="block text-xs text-amber-700 dark:text-amber-300">Needs {why.join(', ')}</span>
                  : policy === 'declared' && !!prerequisites?.length &&
                    <span className="block text-xs text-muted-foreground">Depends on {prerequisites.join(', ')}</span>}
              </span>
            </label>
          </li>;
        })}
      </ul>
      {!!held.length && limit > ready.length && <div className="my-2 rounded-lg border border-border bg-muted/40 px-3 py-2 text-xs text-muted-foreground">
        <strong className="font-medium">Left out:</strong>
        <ul aria-label="Left out">{held.slice(0, limit - ready.length).map(row =>
          <li key={row.code} className="mt-1">{row.code}: {row.why}</li>)}</ul>
      </div>}
      {size > limit && <Button variant="outline" className="my-2 w-full" onClick={() => more(limit + PAGE)}>
        Show {Math.min(PAGE, size - limit)} more of {size}
      </Button>}
    </div>
  </>;
}

function Dropped({ review, wanted }) {
  const { dropped, missing } = droppedChoices(review, wanted);
  if (!dropped.length) return null;
  const count = dropped.length;
  const reason = missing.length > 2 ? missing.slice(0, 2).join(', ') + ' and ' + (missing.length - 2) + ' more' : missing.join(', ');
  return <details key={JSON.stringify(missing)} className="mt-2 max-h-28 overflow-y-auto text-xs text-amber-800 dark:text-amber-200">
    <summary className="cursor-pointer py-1"><span role="status">{count === 1 ? '1 item left out because it needs ' :
      count + ' items left out because they need '}{reason}.</span></summary>
    <ul aria-label="Features left out by this selection">
      {dropped.map(({ code, needs }) => <li key={code} className="py-1">{code} needs {needs.join(', ')}</li>)}
    </ul>
  </details>;
}

/** One explicit decision, even when the phone header that opened it closes. */
export default function BuildAllReview({ plan, start, finish }) {
  const cancel = useRef(null);
  const [wanted, setWanted] = useState(() => codes(plan.order));
  const [filter, setFilter] = useState({ search: '', onlySelected: false });
  const review = useMemo(() => batchSelection(plan, wanted), [plan, wanted]);
  const rows = useMemo(() => batchRows(plan, review, filter), [plan, review, filter]);
  const targets = rows.term ? rows.ready : plan.order;
  const selected = targets.length === wanted.size && targets.every(row => wanted.has(row.code));
  const count = review.order.length, total = plan.order.length;
  const words = buildAllConfirm({ ...plan, order: review.order });
  const toggle = code => {
    // Once a choice leaves the list, enabling its prerequisite never silently adds it back.
    const next = codes(review.order);
    if (!next.delete(code)) next.add(code);
    setWanted(next);
  };
  const declared = plan.policy === 'declared';
  return <DialogContent data-testid="batch-review" onOpenAutoFocus={e => { e.preventDefault(); cancel.current?.focus(); }}
    className="flex max-h-[90dvh] w-[min(42rem,94vw)] max-w-none flex-col overflow-hidden border-border text-sm text-foreground [overflow-wrap:anywhere]">
    <div className="border-b border-border px-4 py-3 sm:px-5">
      <DialogTitle className="pr-8">{count ? words.title : 'Choose features to build'}</DialogTitle>
      <DialogDescription className="mt-1 text-xs">
        {declared ? 'Prerequisites first. Independent features can continue if another fails.'
          : plan.policy === 'legacy-order' ? 'Builds follow table order. If one fails, later builds stop.' : 'Features run in the order shown.'}
        {' '}Each build runs separately and can incur costs.
      </DialogDescription>
      <div className="flex items-center justify-between gap-2 text-xs">
        <span role="status" className="tabular-nums">{count} of {total} selected</span>
        <div className="flex gap-3">
          <button type="button" className="min-h-10 underline disabled:opacity-50" disabled={!targets.length || selected}
            onClick={() => setWanted(codes(targets))}>{rows.term ? 'Select matches' : 'Select all'}</button>
          <button type="button" className="min-h-10 underline disabled:opacity-50" disabled={!wanted.size}
            onClick={() => setWanted(new Set())}>Clear selection</button>
        </div>
      </div>
      <div className="flex h-1 overflow-hidden rounded-full bg-muted" aria-hidden="true">
        <span className="bg-primary" style={{width: (100 * count / total) + '%'}} />
        <span className="bg-amber-500" style={{width: (100 * review.holds.size / total) + '%'}} />
      </div>
      <Dropped review={review} wanted={wanted} />
    </div>
    <div tabIndex={0} role="group" aria-label="Review the selection" className="min-h-0 scroll-pt-14 overflow-y-auto px-4 sm:px-5">
      <Choices {...{ plan, review, toggle, filter, setFilter, rows }} />
      <div className="mb-3 mt-2 space-y-2 border-t border-border pt-3 text-xs">
        {declared && <p className="text-muted-foreground">A feature section, an empty dependency list or an advisory link turns off table order. Only required links block a start.</p>}
        <p data-testid="build-all-approvals">{words.approvals}</p>
        {start.state === 'ready' && start.drafts?.count > 0 && <p>Uncommitted changes stay in this project. The copies start from the last commit.</p>}
        <details open={start.state !== 'ready'}>
          <summary className="cursor-pointer py-2 font-medium">
            {start.state === 'ready' ? 'Private builds from ' + start.branch + ' · ' + start.base.slice(0, 7) : 'What each build uses'}
          </summary>
          <StartCopy start={start} each={count !== 1} code={count === 1 ? review.order[0].code : null} />
        </details>
      </div>
    </div>
    <div className="flex shrink-0 justify-end gap-2 border-t border-border px-4 py-3 sm:px-5">
      <Button ref={cancel} variant="outline" className="min-h-11" data-testid="dialog-cancel" onClick={() => finish(null)}>Cancel</Button>
      <Button disabled={!count} className="min-h-11" data-testid="dialog-confirm" onClick={() => finish(review.order)}>
        Build {count} {count === 1 ? 'feature' : 'features'}
      </Button>
    </div>
  </DialogContent>;
}
