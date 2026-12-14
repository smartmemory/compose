/** StorylinesTab.jsx — COMP-EFFORTS-UNFOLD-1 stub: names the efforts through the shared <Unfold>; its tab unit fills the layout. */
import EffortList from '../shared/EffortList.jsx';
import WaitingOnYou from '../shared/WaitingOnYou.jsx';

export default function StorylinesTab({ data }) {
  return (
    <div className="space-y-4" data-testid="tab-storylines">
      <WaitingOnYou waiting={data.waiting} />
      <EffortList efforts={data.efforts} />
    </div>
  );
}
