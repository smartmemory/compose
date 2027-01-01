// Graph tools draw the tracker, the Map and the Graph draw the roadmap. This says which prerequisites the two do not share.
import React, { useMemo } from 'react';
import { useVisionStore } from '../../vision/useVisionStore.js';
import { compareLinks } from './trackerLinks.js';

export function GraphLinks({ workspace, roadmap }) {
  const { items, connections, snapshotWorkspace } = useVisionStore();
  const rows = roadmap.data?.features;
  const ready = rows && snapshotWorkspace === workspace;
  const links = useMemo(() => ready ? compareLinks(rows, items, connections) : null, [ready, rows, items, connections]);
  return <section className="grid gap-1 px-4 pb-2 text-sm" aria-label="Links compared with the roadmap">
    <p>{said(roadmap, links)}</p>
    {links && <>
      <Differences title="Only in the roadmap" links={links.roadmap} />
      <Differences title="Only in the tracker" links={links.tracker} />
    </>}
  </section>;
}

const WHY = ' The tracker takes its links from documents and from what people draw here. Planning uses the links of the roadmap.';

function said({ none, error }, links) {
  if (none) return 'This project has no roadmap to compare these links with.';
  if (error) return 'The roadmap could not be read, so these links may differ from the Map.' + WHY;
  if (!links) return 'Comparing these links with the roadmap…';
  const { both, roadmap, tracker } = links;
  const total = both.length + roadmap.length;
  if (!total && !tracker.length) return 'Neither the roadmap nor the tracker has a prerequisite.';
  if (!roadmap.length && !tracker.length) return 'Every prerequisite on the Map is in this tracker too: ' + total + '.';
  return 'This is not the same drawing as the Map. Prerequisites in the roadmap: ' + total + ', also in this tracker: ' + both.length +
    ', only in this tracker: ' + tracker.length + '.' + WHY;
}

const SHOWN = 50;
function Differences({ title, links }) {
  if (!links.length) return null;
  return <details>
    <summary className="cursor-pointer">{title} ({links.length})</summary>
    <ul className="max-h-40 overflow-auto pl-4">
      {links.slice(0, SHOWN).map(([from, to]) => <li key={to + ' ' + from} className="break-words">{to} waits for {from}</li>)}
      {links.length > SHOWN && <li>{links.length - SHOWN} more</li>}
    </ul>
  </details>;
}
