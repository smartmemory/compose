import React from 'react';

/**
 * LaneMeasures — quality, rework and gate time of two lanes over the same dates (COMP-ROOM-LEARNING, LEARNING-21).
 * Every figure comes from `lib/lane-measures.js` through the evidence route. The sample and what is missing stand beside
 * each one. The two lanes are never ranked, and a value nobody recorded is said, never drawn as 0.
 */

const format = new Intl.NumberFormat('en-US',{maximumFractionDigits:1});
export const count = (n, one) => n + ' ' + one + (n === 1 ? '' : 's');
const missing = ({none, unreadable}) => [none && none + ' not recorded', unreadable && unreadable + ' unreadable'];
const joined = parts => parts.filter(Boolean).join(' · ');

function firstReview(m, floor) {
  const some = m.clean + ' of ' + m.known;
  return m.share === null
    ? [some, joined(['too few for a share, ' + floor + ' needed', ...missing(m)])]
    : [Math.round(m.share * 100) + ' % (' + some + ')', joined(missing(m))];
}

export const amount = (unit, total) => (m, floor) => m.typical === null
  ? [total(m.total) + ' over ' + count(m.known, 'item'), joined(['too few for a typical value, ' + floor + ' needed', ...missing(m)])]
  : ['typical ' + format.format(m.typical) + unit + ', from ' + format.format(m.least) + ' to ' + format.format(m.most),
    joined([count(m.known, 'item'), ...missing(m)])];

const MEASURES = [
  ['firstReview', 'Right at the first review', firstReview],
  ['fixRounds', 'Fix rounds per item', amount('', n => count(n, 'round'))],
  ['gate', 'Gate time per item', amount(' min', n => format.format(n) + ' min')],
];

export function reading(measure, m, floor) {
  if (m.known) return measure(m, floor);
  return m.none + m.unreadable ? ['unknown', joined(missing(m))] : ['no observation', ''];
}

function models({models:named, modelMissing}) {
  const parts = Object.entries(named).sort((a,b) => b[1]-a[1]).map(([name,n]) => name + ' ' + n);
  return joined([...parts, modelMissing && 'not recorded ' + modelMissing]) || 'no observation';
}

export default function LaneMeasures({ rows }) {
  if (!rows.every(row => row.window.measures)) return null;
  return <div className="space-y-2" data-testid="lane-measures">
    <h4 className="font-medium">Quality, rework and gate time</h4>
    <div className="grid gap-x-5 gap-y-3" style={{gridTemplateColumns:'repeat(auto-fit,minmax(min(100%,290px),1fr))'}}>
      {MEASURES.map(([id,title,measure]) => <div key={id} role="group" aria-label={title} className="space-y-1">
        <div className="text-muted-foreground">{title}</div>
        {rows.map(({lane,window:{measures}}) => {
          const [value, note] = reading(measure, measures[id], measures.minKnown);
          return <div key={lane} className="flex flex-wrap gap-x-2">
            <span className="min-w-[5rem]">{lane}</span>
            <strong className="tabular-nums">{value}</strong>
            {note && <span className="text-muted-foreground">{note}</span>}
          </div>;
        })}
      </div>)}
      <div role="group" aria-label="Model of the author" className="space-y-1">
        <div className="text-muted-foreground">Model of the author</div>
        {rows.map(({lane,window:{measures}}) => <div key={lane} className="flex flex-wrap gap-x-2">
          <span className="min-w-[5rem]">{lane}</span><span>{models(measures)}</span>
        </div>)}
      </div>
    </div>
    <p className="text-muted-foreground">Counted over every item of this kind landed in these dates, also those without a readable time split.
      Items of one kind can still differ in size. A difference here is not an effect of the lane.</p>
  </div>;
}

/** The kinds of work the launcher knows, in plain words. `unknown` is an item nobody recorded a kind for. */
export const KIND = { author:'New work', 'fix-round':'Fixing', review:'Review', diagnose:'Finding a cause', land:'Landing',
  doc:'Documents', spike:'Trial', other:'Other work', unknown:'Unknown' };
const REVIEW = { clean:'clean', not_clean:'sent back' };
const MISSING = { none:'not recorded', unreadable:'unreadable' };

/** What one work item added to the figures above. */
export function ItemMeasures({ measures }) {
  if (!measures) return null;
  const said = (m, text) => m.missing ? MISSING[m.missing] : text(m.value);
  return <div className="flex flex-wrap gap-x-3 text-muted-foreground">
    <span>{'Kind of work: ' + (KIND[measures.kind] ?? 'unknown')}</span>
    <span>{'First review: ' + said(measures.firstReview, v => REVIEW[v])}</span>
    <span>{'Fix rounds: ' + said(measures.fixRounds, String)}</span>
    <span>{'Gate: ' + said(measures.gate, n => format.format(n) + ' min')}</span>
  </div>;
}
