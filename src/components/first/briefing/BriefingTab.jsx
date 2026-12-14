/** BriefingTab.jsx — COMP-EFFORTS-UNFOLD-1 stub: names the efforts through the shared <Unfold>; its tab unit fills the layout. */
import EffortList from '../shared/EffortList.jsx';
import SourceCite from '../shared/SourceCite.jsx';
import WaitingOnYou from '../shared/WaitingOnYou.jsx';

export default function BriefingTab({ data }) {
  return (
    <div className="space-y-4" data-testid="tab-briefing">
      <p className="text-[15px] text-foreground"><SourceCite text={data.opening?.text ?? ''} cites={data.opening?.cites ?? []} /></p>
      <WaitingOnYou waiting={data.waiting} />
      <EffortList efforts={data.efforts} />
    </div>
  );
}
