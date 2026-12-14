/** EffortVisual.jsx — COMP-EFFORTS-UNFOLD-1 (N2): chain, pips, steps or full, always with the same fact in words beside it. */
import { visCounts, visWords } from './unfoldLayers.js';

const DOT = { done: 'bg-emerald-500', running: 'bg-sky-500', moving: 'bg-sky-500', ready: 'bg-amber-400', held: 'bg-red-500', you: 'bg-amber-500' };
const dot = (st) => DOT[st] ?? 'bg-muted-foreground/30';

export default function EffortVisual({ vis }) {
  const words = visWords(vis);
  const c = visCounts(vis);
  let pic = null;
  if (vis?.kind === 'chain' || vis?.kind === 'full') {
    pic = (vis.nodes ?? []).map((n, i) => (
      <span key={n.id ?? i} data-state={n.state} title={(n.id ?? '') + ' ' + n.state} className="inline-flex items-center">
        {i > 0 && <span className="h-px w-2 bg-muted-foreground/40" />}
        <span className={'h-2 w-2 rounded-full ' + dot(n.state)} />
      </span>
    ));
  } else if ((vis?.kind === 'pips' || vis?.kind === 'steps') && c.total != null) {
    pic = Array.from({ length: c.total }, (_, i) => {
      const st = i < (c.done ?? 0) ? 'done' : i < (c.done ?? 0) + (c.running ?? 0) ? 'running' : i < (c.done ?? 0) + (c.running ?? 0) + (c.ready ?? 0) ? 'ready' : 'todo';
      return <span key={i} data-state={st} className={vis.kind === 'steps' ? 'h-1.5 w-3 rounded-sm ' + dot(st) : 'h-2 w-2 rounded-full ' + dot(st)} />;
    });
  }
  return (
    <span className="inline-flex items-center gap-2" data-testid="effort-visual" data-kind={vis?.kind ?? 'none'}>
      {pic && <span className="inline-flex items-center gap-0.5" aria-hidden="true">{pic}</span>}
      <span className="text-[11px] text-muted-foreground">{words}</span>
    </span>
  );
}
