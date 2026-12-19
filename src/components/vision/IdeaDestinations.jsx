import React, { useMemo, useState } from 'react';
import { useRead } from '../roadmap/reader/useReader.js';
import { ideaOutcomes } from './ideaOutcomes.js';
import { ideaState } from './ideaMetrics.js';
import { ideaHref } from './ideaLinks.js';

function Reading({ ideas, roadmap }) {
  const { data, error } = useRead(roadmap.workspace, '');
  const rows = useMemo(() => data && ideaOutcomes(ideas, roadmap, data), [ideas, roadmap, data]);
  const [review, setReview] = useState(false);
  const [limit, setLimit] = useState(6);
  if (error) return <p role="alert">{error}</p>;
  if (!data) return <p role="status">Checking roadmap…</p>;
  if (!rows) return <p role="alert">The workspace changed. Refresh Ideas before checking again.</p>;
  const pending = rows.filter(row => row.reason);
  const visible = review ? pending : rows;
  return (
    <div className="space-y-2">
      <p role="status">Linked both ways · {rows.length - pending.length} of {rows.length} · Needs review · {pending.length}</p>
      <p className="text-muted-foreground">
        {roadmap.workspace} · Roadmap as of <time dateTime={data.at}>{new Date(data.at).toLocaleString('en-US')}</time>
      </p>
      {pending.length > 0 && (
        <label className="flex items-center gap-2">
          <input type="checkbox" checked={review} onChange={e => { setReview(e.target.checked); setLimit(6); }} />
          Only show promotions needing review
        </label>
      )}
      <ul className="divide-y divide-border">
        {visible.slice(0, limit).map(({ idea, target, reason, href, status }) => (
          <li key={idea.id} className="flex flex-wrap gap-x-3 gap-y-1 py-2">
            <a className="underline min-w-0 flex-[1_1_16rem]" href={ideaHref(roadmap.workspace, idea.id)}>
              {idea.id} · {idea.title}
            </a>
            <span className="min-w-0 flex-[1_1_14rem]">
              {href ? <a className="underline" href={href}>{target} · {status}</a> : target}
              {target && ' · '}{reason || 'Linked both ways'}
            </span>
          </li>
        ))}
      </ul>
      {visible.length > limit && (
        <button className="underline" onClick={() => setLimit(limit + 20)}>
          Show more promotions ({visible.length - limit} remaining)
        </button>
      )}
    </div>
  );
}

export default function IdeaDestinations({ ideas, roadmap }) {
  // A background refresh can change the cohort or restore a missing receipt.
  // Require a new check before matching changed records to a past reading.
  const key = useMemo(() => JSON.stringify([roadmap?.workspace, roadmap?.portfolio,
    ideas.filter(i => ideaState(i) === 'Promoted').map(i => [i.id, i.revision, i.promotedTo, i.promotedProject]),
  ]), [ideas, roadmap]);
  return <Check key={key} ideas={ideas} roadmap={roadmap} />;
}

function Check({ ideas, roadmap }) {
  const [attempt, setAttempt] = useState(0);
  if (!roadmap?.workspace) return <p>Refresh Ideas to identify the owning workspace.</p>;
  return (
    <section className="space-y-2 pt-2 border-t border-border" aria-label="Promotion destinations">
      <button className="underline" onClick={() => setAttempt(n => n + 1)}>
        {attempt ? 'Check again' : 'Check roadmap links'}
      </button>
      {attempt > 0 && <Reading key={attempt} ideas={ideas} roadmap={roadmap} />}
    </section>
  );
}
