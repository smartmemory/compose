/** The one line above the board that counts its ideas, or says that they could not be read. */
import React, { useMemo } from 'react';
import { ideaState, isDeferred, needsTriage } from './ideaMetrics.js';

function digestOf(ideas) {
  const active = ideas.filter((idea) => !isDeferred(idea));
  const first = active.filter((idea) => idea.priority === 'P0');
  const clusters = new Map();
  for (const { cluster } of first) if (cluster) clusters.set(cluster, (clusters.get(cluster) || 0) + 1);
  return {
    fresh: ideas.filter((idea) => ideaState(idea) === 'New').length,
    untriaged: ideas.filter(needsTriage).length,
    first: first.length,
    topCluster: [...clusters].sort((a, b) => b[1] - a[1])[0]?.[0] ?? null,
    onBoard: active.length,
  };
}

export default function IdeaboxDigest({ ideas, unread }) {
  const digest = useMemo(() => digestOf(ideas), [ideas]);
  const row = 'flex flex-wrap items-center gap-3 text-[10px] text-muted-foreground';
  if (unread) return <div className={row} data-testid="ideas-digest">{unread === 'loading' ? 'Reading the ideas.' : 'How many ideas there are is unknown.'}</div>;
  return (
    <div className={row} data-testid="ideas-digest">
      {digest.fresh > 0 && <span className="text-emerald-400">{digest.fresh} new</span>}
      <span>{digest.untriaged} untriaged</span>
      {digest.first > 0 && <span className="text-red-400">{digest.first} P0</span>}
      {digest.topCluster && <span>top cluster: <span className="text-foreground">{digest.topCluster}</span></span>}
      <span className="text-muted-foreground/40">{digest.onBoard} on board</span>
    </div>
  );
}
