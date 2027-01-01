// Which text a result may be credited to. Pure, and shared by the saved samples, the trials and the page.
//
// Stratum reports the first offer of each text to a run's step and judges it by the last thing that step did. When the
// guidance changed in between, that last result may belong to a retry that had another text or none. Then it is unknown.
// Not detectable: a text that was only taken out, because Stratum does not store when that happened.

const key = row => JSON.stringify([row.clusterId,row.runId,row.stepId]);
const CLOSES = new Set(['retire','dismiss']);

/** Returns a function that gives the outcome one offer of this reading can prove. */
export function creditOf({offers,revisions = [],decisions = []}) {
  const steps = new Map();
  for (const row of offers) steps.set(key(row),[...steps.get(key(row)) ?? [],row]);
  const texts = new Map(revisions.map(r => [r.revisionId,r]));
  return row => {
    const between = at => Date.parse(at) > Date.parse(row.offeredAt) && Date.parse(at) < Date.parse(row.at);
    const others = steps.get(key(row)).filter(o => o.revisionId !== row.revisionId);
    const changed = others.some(o => between(o.offeredAt) ||
      // An earlier text that was put back: its second offer is not reported, only that it was applied again.
      // A Stratum that does not say when it applied a text cannot rule that out.
      (Date.parse(o.offeredAt) < Date.parse(row.offeredAt) &&
        (texts.get(o.revisionId)?.applied?.some(a => between(a.at)) ?? true)));
    const withdrawn = decisions.some(d => d.clusterId === row.clusterId && CLOSES.has(d.kind) && between(d.at));
    return changed || withdrawn ? 'unknown' : row.outcome;
  };
}

/** The same reading with only provable outcomes, `uncredited` on the rows that lost theirs, and Stratum's counts in line. */
export function creditedReading(reading) {
  const credit = creditOf(reading);
  const offers = reading.offers.map(row => {
    const outcome = credit(row);
    return outcome === row.outcome ? row : {...row,outcome,uncredited:true};
  });
  const moved = reading.offers.filter((row,i) => row.outcome !== offers[i].outcome);
  if (!moved.length || !reading.groups) return {...reading,offers};
  return {...reading,offers,groups:reading.groups.map(group => {
    const offered = {...group.offered};
    for (const row of moved) {
      const at = Date.parse(row.offeredAt);
      if (row.revisionId !== group.revisionId || at < Date.parse(group.from) ||
          (group.to !== null && at >= Date.parse(group.to))) continue;
      offered[row.outcome === 'held' ? 'held' : 'cameBack']--;
      offered.unknown++;
    }
    const few = side => side.held + side.cameBack < group.minKnown;
    return {...group,offered,tooFew:few(offered) || few(group.without)};
  })};
}
