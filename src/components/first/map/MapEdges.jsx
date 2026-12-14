/**
 * MapEdges.jsx — COMP-TAB-MAP-1 (M1): the lines between boxes. Every line comes from a payload edge, carries its label
 * beside it and shows its source on hover through the shared <SourceCite>. Lines sit under the cards; labels above.
 */
import SourceCite from '../shared/SourceCite.jsx';
import { edgeGeometry } from './mapLayout.js';

export default function MapEdges({ edges, boxes, obstacles, width, height, testid = 'map-edge' }) {
  const all = obstacles ?? [...boxes.values()]; // every box a line must not cross, ends included
  const drawn = edges.map((e) => ({ e, a: boxes.get(e.from), b: boxes.get(e.to) })).filter((x) => x.a && x.b).map((x) => ({ ...x, g: edgeGeometry(x.a, x.b, all) }));
  if (!drawn.length) return null;
  // two lines into the same box would put their labels on one spot: spread them sideways, alternately
  const seen = new Map();
  for (const x of drawn) {
    const k = seen.get(x.e.to) ?? 0; seen.set(x.e.to, k + 1);
    const at = x.g.label ?? x.g.mid;
    x.at = { x: at.x + (k % 2 ? 1 : -1) * Math.ceil(k / 2) * 96, y: at.y };
  }
  return (
    <>
      <svg aria-hidden="true" width={width} height={height} className="pointer-events-none absolute left-0 top-0 overflow-visible text-muted-foreground/50">
        <defs>
          <marker id="map-arrow" viewBox="0 0 8 8" refX="7" refY="4" markerWidth="7" markerHeight="7" orient="auto-start-reverse">
            <path d="M0,0 L8,4 L0,8 z" fill="currentColor" />
          </marker>
        </defs>
        {drawn.map(({ e, g }) => <path key={e.from + '>' + e.to} d={g.d} fill="none" stroke="currentColor" strokeWidth="1.5" markerEnd="url(#map-arrow)" />)}
      </svg>
      {drawn.map(({ e, at }) => (
        <div key={'l:' + e.from + '>' + e.to} data-testid={testid} data-from={e.from} data-to={e.to} data-label={e.label} data-cite={(e.cites ?? [e.cite]).join(' ')}
          className="absolute z-10 max-w-[120px] -translate-x-1/2 -translate-y-1/2 rounded bg-background px-1 text-center text-[11px] leading-tight text-muted-foreground"
          style={{ left: at.x, top: at.y }}>
          <SourceCite text={e.label} cites={e.cites ?? [e.cite]} />
        </div>
      ))}
    </>
  );
}
