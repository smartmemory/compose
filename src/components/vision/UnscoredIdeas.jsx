import React, { useState } from 'react';

const PAGE_SIZE = 12;

// Keep every unscored idea reachable even when the current group has hundreds.
export default function UnscoredIdeas({ ideas, active, disabled, onScore }) {
  const [requested, setRequested] = useState(0);
  if (!ideas.length) return null;
  const last = Math.ceil(ideas.length / PAGE_SIZE) - 1;
  const page = Math.min(requested, last);
  const start = page * PAGE_SIZE;
  const rows = ideas.slice(start, start + PAGE_SIZE);

  return (
    <section aria-label="Unscored ideas" className="space-y-2 text-xs">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <strong aria-live="polite">Unscored · {start + 1}–{start + rows.length} of {ideas.length}</strong>
        {last > 0 && (
          <nav aria-label="Unscored pages" className="flex flex-wrap gap-1">
            {[['First', 0], ['Previous', page - 1], ['Next', page + 1], ['Last', last]].map(([label, index]) => (
              <button key={label} className="rounded border px-2 py-1.5 disabled:opacity-50"
                disabled={index < 0 || index > last || index === page}
                onClick={() => setRequested(index)}>{label}</button>
            ))}
          </nav>
        )}
      </div>
      <div className="grid gap-1.5 [grid-template-columns:repeat(auto-fit,minmax(min(100%,20rem),1fr))]">
        {rows.map(idea => (
          <button key={idea.id} disabled={disabled} aria-pressed={active === idea.id}
            aria-label={`Score ${idea.id} · ${idea.title}`} onClick={() => onScore(idea)}
            className="min-w-0 rounded border p-2 text-left hover:bg-muted/60 aria-pressed:border-primary">
            <span className="flex flex-wrap items-center gap-x-2 text-[11px] text-muted-foreground">
              <span className="font-mono">{idea.id}</span>
              <span className="min-w-0 truncate">{idea.cluster || 'Ungrouped'}</span>
              <span className="ml-auto text-foreground">Score</span>
            </span>
            <span className="block mt-1 [overflow-wrap:anywhere]">{idea.title}</span>
          </button>
        ))}
      </div>
    </section>
  );
}
