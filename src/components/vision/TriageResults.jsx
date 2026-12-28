import React from 'react';
import { ideaHref } from './ideaLinks.js';
import { Button } from '@/components/ui/button.jsx';

const outcome = {
  P0: 'P0', P1: 'P1', P2: 'P2', skip: 'Skipped', kill: 'Killed', promote: 'Promoted', review: 'Needs review',
};

export default function TriageResults({ state, records, finish, complete }) {
  const { entries, results, workspace } = state;
  const counts = new Map();
  for (const result of results) counts.set(result, (counts.get(result) ?? 0) + 1);
  const triaged = results.length - (counts.get('skip') ?? 0) - (counts.get('review') ?? 0);
  return (
    <section className="space-y-3 text-xs" aria-label="Triage decisions">
      <h3 className="text-sm font-semibold">{complete ? 'Triage complete' : 'Review so far'}</h3>
      <p>Triaged {triaged} of {entries.length} ideas</p>
      <div className="flex flex-wrap gap-2">
        {[...counts].map(([result, n]) => <span key={result} className="rounded bg-muted px-2 py-1">
          {outcome[result]} · {n}
        </span>)}
      </div>
      <ol className="max-h-[36dvh] overflow-auto divide-y divide-border">
        {results.map((result, index) => {
          const { id } = entries[index];
          const idea = records.get(id);
          return <li key={id} className="flex gap-3 justify-between py-2">
            <a href={ideaHref(workspace, id)} className="underline min-w-0">
              {id} · {idea?.title || 'Unavailable'}
            </a>
            <span className="shrink-0">{outcome[result]}</span>
          </li>;
        })}
      </ol>
      {complete && <Button size="sm" onClick={finish}>Done</Button>}
    </section>
  );
}
