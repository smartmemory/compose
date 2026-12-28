import React from 'react';
import { shownOf, statusWord } from './model.js';
import { summaryTitle } from './shortlist.js';

/** The records chosen in projects that are not the open one, as [project, record] pairs in the address (F-13). */
export function readKept(text) {
  try {
    const pairs = JSON.parse(text || '[]');
    return Array.isArray(pairs) ? pairs.filter((p) => Array.isArray(p) && p.length === 2 && p.every((v) => typeof v === 'string' && v)) : [];
  } catch { return []; }
}
const write = (pairs) => (pairs.length ? JSON.stringify(pairs) : '');

/** Going to another project leaves the record chosen here open, and finds the one chosen there before. */
export function keepChosen(route, root, changes) {
  const here = route.branch || root, there = changes.branch || root;
  if (!('branch' in changes) || 'kept' in changes || here === there) return changes;
  const kept = readKept(route.kept).filter(([workspace]) => workspace !== here);
  if (route.record) kept.push([here, route.record]);
  const before = kept.find(([workspace]) => workspace === there);
  return { ...changes, record: changes.record || before?.[1] || '', kept: write(kept.filter((pair) => pair !== before)) };
}

export function ChosenRecords({ route, index, open, go }) {
  const kept = readKept(route.kept);
  if (!kept.length) return null;
  return (
    <section className="rc-chosen" aria-label="Also open">
      {kept.map(([workspace, id]) => {
        const owner = index.get(workspace);
        const row = [...(owner?.rows ?? []), ...(owner?.unclassified ?? []), ...(owner?.references ?? [])].find((r) => r.id === id);
        return (
          <div className="rr-line rr-between" key={workspace + ' / ' + id}>
            <span><b>{workspace} / {id}</b> · {row ? statusWord(shownOf(row)) + ' · ' + summaryTitle(row.title) : 'no matching record now'}</span>
            <span className="rr-line">
              {row && <button onClick={() => open(workspace, id)}>Go to {id}</button>}
              <button aria-label={'Close ' + workspace + ' / ' + id}
                onClick={() => go({ kept: write(kept.filter(([w, r]) => w !== workspace || r !== id)) })}>Close</button>
            </span>
          </div>
        );
      })}
    </section>
  );
}
