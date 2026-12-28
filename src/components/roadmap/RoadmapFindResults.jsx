/**
 * RoadmapFindResults.jsx — the Map find box's answer (COMP-USABILITY-S3-FIND-FROM-TOP): matches from every level of the
 * roadmap (GET /api/roadmap/map/find, lib/roadmapFind.js), grouped by their path, with the count. A click (or Enter on the
 * active match, from the box) calls `onChoose(match)`, which opens it through the Map's address. Nothing found says so in
 * plain words.
 */
import React from 'react';
import { cn } from '@/lib/utils.js';
import { statusWord } from '@/lib/statusWord.js';
import { LEVEL_WORD, pathLine } from '@/lib/roadmapFind.js';
import { notLoadedWords } from '@/lib/sourceWords.js';

/**
 * Matches grouped by their path line (a block's own match sits under "Top level"), groups in order of their best match.
 * `i` is the place in the order drawn on screen: the arrow keys and Enter walk that order (displayOrder), never the
 * server's, so the marked row is the one Enter opens.
 */
export function groupByPath(matches) {
  const groups = [];
  const byKey = new Map();
  for (const m of matches) {
    const key = pathLine(m) || 'Top level';
    if (!byKey.has(key)) { const g = { key, items: [] }; byKey.set(key, g); groups.push(g); }
    byKey.get(key).items.push({ m });
  }
  let i = 0;
  for (const g of groups) for (const it of g.items) it.i = i++;
  return groups;
}

/** The matches in the order they are drawn. */
export const displayOrder = (matches) => groupByPath(matches ?? []).flatMap((g) => g.items.map((it) => it.m));

export default function RoadmapFindResults({ find, active = 0, onChoose, onHover }) {
  if (find.status === 'idle') return null;
  const body = find.body;
  const support = [
    ['Archived prerequisites', body?.evidence?.archived],
    ['Excluded entries', body?.evidence?.excluded],
    ['Unmatched tasks', body?.evidence?.unmatched],
  ].filter(([, hits]) => hits?.total);
  const head = find.status === 'error' ? null
    : find.status === 'loading' || !body ? 'finding…'
      : body.total === 0 && support.length ? 'Only supporting records matched. Open Records to inspect the evidence.'
      : body.total === 0 ? `Nothing on the roadmap matches “${find.q}”. Units with no roadmap row are found with Cmd-K.`
        : `${body.total} ${body.total === 1 ? 'match' : 'matches'} on the roadmap${body.more ? ` (first ${body.matches.length} shown, ${body.more} more: type more of the id or title)` : ''}`;
  return (
    <div className="border-b border-border max-h-[45vh] overflow-auto text-[11px]" data-roadmap-find="">
      {find.status === 'error'
        ? <div className="px-3 py-1 text-rose-400" data-find-error="">{notLoadedWords('The roadmap could not be searched.', find.error)}</div>
        : <div className="px-3 py-1 text-muted-foreground" data-find-count={find.status === 'ok' ? body.total : ''}>{head}</div>}
      {support.map(([label, hits]) => (
        <section key={label} className="px-3 py-2 border-b border-border [overflow-wrap:anywhere]">
          <strong>{label} · {hits.total}</strong>
          {hits.matches.map((row, i) => (
            <p key={i}>{[row.id, row.title ?? row.reason, row.line && 'Line ' + row.line].filter(Boolean).join(' · ')}</p>
          ))}
          {hits.total > hits.matches.length && <p>Showing {hits.matches.length}. Refine your search to narrow the list.</p>}
        </section>
      ))}
      {body?.matches?.length > 0 && <div role="listbox" aria-label="roadmap matches">
      {body && groupByPath(body.matches).map((g) => (
        <div key={g.key} data-find-group={g.key}>
          <div className="px-3 pt-1 text-[10px] uppercase tracking-wide text-muted-foreground truncate" title={g.key}>{g.key}</div>
          {g.items.map(({ m, i }) => (
            <button key={m.level + '/' + m.id} type="button" role="option" aria-selected={i === active}
              data-find-match={`${m.level}:${m.id}`} onClick={() => onChoose(m)} onMouseEnter={() => onHover?.(i)}
              className={cn('w-full flex items-baseline gap-2 px-3 py-[3px] text-left hover:bg-accent/10', i === active && 'bg-sky-500/15')}>
              <span className="shrink-0 w-12 text-[10px] text-muted-foreground">{LEVEL_WORD[m.level] ?? m.level}</span>
              <span className="shrink-0 font-mono text-muted-foreground">{m.id}</span>
              <span className="min-w-0 flex-1 truncate" title={m.title ?? ''}>{m.title}</span>
              <span className="shrink-0 text-[10px] text-muted-foreground">{m.status ? statusWord(m.status).toLowerCase() : ''}</span>
            </button>
          ))}
        </div>
      ))}
      </div>}
    </div>
  );
}
