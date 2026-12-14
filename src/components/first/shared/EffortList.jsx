/** EffortList.jsx — COMP-EFFORTS-UNFOLD-1: the efforts as unfoldable rows; the tab stubs list their names through this. */
import Unfold from './Unfold.jsx';

export default function EffortList({ efforts = [] }) {
  if (efforts.length === 0) return <p className="text-[13px] text-muted-foreground">No efforts are listed by the sources right now.</p>;
  return <div className="divide-y divide-border/40">{efforts.map((e) => <Unfold key={e.id} effort={e} />)}</div>;
}
