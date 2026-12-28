// Two committed plans side by side: the same scope at the same places, what differs marked, and the same facts as rows.
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { ArrowRight } from 'lucide-react';
import { useRead } from './useReader.js';
import { stamp } from './model.js';
import { compare, describe, summarize, timeline, overlapNote } from './historyModel.js';
import { drawPair, joinPlans, pickPlans, scopePlans } from './planPair.js';
import { groupChoices, inChosenGroup } from './historySources.js';
import { HistoryFilters } from './HistoryFilters.jsx';
import { NetworkCanvas } from './NetworkCanvas.jsx';
import './network.css';

const PAGES_BACK = 10;
const count = (n, one, many = one + 's') => n + ' ' + (n === 1 ? one : many);
const plain = (row) => (row ? Object.keys(row).filter((k) => k !== 'id') : []);

/** Read older plans while the asked one is not here yet, a bounded way back. */
function useReach(need, { more, loading, error }, key) {
  const read = useRef({ key: null, pages: 0 });
  if (read.current.key !== key) read.current = { key, pages: 0 };
  const reach = need && !!more && !error && read.current.pages < PAGES_BACK;
  useEffect(() => {
    if (!reach || loading) return;
    read.current.pages++;
    more();
  }, [reach, loading, more]);
  return reach || (need && loading);
}

export function PlanComparison({ workspace, data, route, go, index, report, source, projects, renderTimeline }) {
  const { revisions } = report.data;
  const pick = useMemo(() => pickPlans(revisions, route), [revisions, route.old, route.recent, route.since, route.until]);
  const reading = useReach(!!pick.reach, report, [route.old, route.recent, route.since, route.until].join(' '));
  const [old, recent] = [revisions[pick.earlier], revisions[pick.later]];
  const answer = useRead(workspace, pick.problem ? null
    : '/history/plans?cut=' + data.cut + '&old=' + old.sha + '&recent=' + recent.sha
      + (source.own ? '' : '&project=' + encodeURIComponent(source.workspace)));
  const joined = useMemo(() => (answer.data?.readable ? joinPlans(answer.data) : null), [answer.data]);
  const folded = useMemo(() => (pick.problem ? null : compare(revisions, pick.earlier, pick.later)), [revisions, pick]);
  const belongs = ({ id, before, after }) => {
    if (route.feature && id !== route.feature) return false;
    // The ids are those of the compared project itself (comparisonOf).
    return !route.group || inChosenGroup({ ...source, own: true }, route.group, { id, before, after });
  };
  const changes = joined ? answer.data.changes.map(summarize) : folded?.rows;
  const rows = changes?.filter(belongs);
  const omitted = joined ? answer.data.omitted : null;
  const ids = [...new Set([route.feature, ...(joined ? joined.items.keys() : [...(changes ?? []).map((c) => c.id), ...index.byId.keys()])]
    .filter(Boolean))].sort();
  const why = pick.problem ? (reading ? 'reading' : pick.problem)
    : answer.error ? 'failed' : !answer.data ? 'waiting' : !answer.data.readable ? answer.data.reason : null;
  const choose = (key) => (e) => go({ [key]: e.target.value, [key === 'old' ? 'since' : 'until']: '' }, true);
  return (
    <>
      <HistoryFilters {...{ route, ids, projects }} groups={groupChoices([{ ...source, own: true }])} set={(change) => go(change, true)}
        status={rows ? count(rows.length, 'item differs', 'items differ') : ''}>
        {revisions.length > 1 && [['old', 'Earlier plan', old], ['recent', 'Later plan', recent]].map(([key, name, chosen]) => (
          <label key={key}>
            {name}
            <select value={chosen?.sha ?? ''} onChange={choose(key)}>
              <option value="" disabled>Choose a plan</option>
              {revisions.map((r) => <option value={r.sha} key={r.sha}>{stamp(r.ts)} · {r.reason || 'No subject recorded'}</option>)}
            </select>
          </label>
        ))}
        <label>
          Show
          <select value={route.plan || ''} onChange={(e) => go({ plan: e.target.value }, true)}>
            <option value="">What differs and the work next to it</option>
            <option value="whole">All work in this selection</option>
          </select>
        </label>
      </HistoryFilters>
      <p className="rr-key">
        From a day compares with the plan as it stood before that day. Through a day counts to the end of that day.
      </p>
      {why && <Reason {...{ why, revisions, report, route, go, error: answer.error }} />}
      {!pick.problem && <Sources {...{ old, recent }} />}
      {joined && <Pair key={old.sha + recent.sha} {...{ joined, belongs, changes, route, go, index, old, recent, source }} />}
      {!!omitted?.length && (
        <p className="rr-warn">Not compared, because one of the plans names them twice or cannot be read there: {omitted.join(', ')}</p>
      )}
      {rows ? <Rows {...{ rows, joined, old, recent }} history={report.data} /> : why !== 'waiting' && why !== 'reading' && renderTimeline()}
    </>
  );
}

const asked = (route) => route.since || 'the chosen day';
/** In plain words why there is no picture. What was recorded stays below. */
function Reason({ why, revisions, report, route, go, error }) {
  const text = {
    waiting: 'Reading both plans…',
    reading: 'Reading older plans for the dates you chose…',
    few: 'Two plans saved in Git are needed to draw a comparison. ' + (revisions.length
      ? 'Only one was found for this roadmap.' : 'None was found that holds this roadmap whole.'),
    reversed: 'The later plan must follow the earlier one. Choose the dates or the plans the other way round.',
    same: 'No other plan was saved in Git between these two points, so both sides would be the same plan.',
    'no-later': 'No plan was saved in Git by the end of the later day' + (report.more ? ', as far as was read.' : '.'),
    'no-earlier': 'No plan from before ' + asked(route) + ' was found in Git' + (report.more ? ', as far as was read.' : '.'),
    absent: 'The plan you chose was not found in the Git history of this roadmap' + (report.more ? ', as far as was read.' : '.'),
    source: 'These two plans were kept in different forms, one as text and one as separate records. Drawing them together would show differences nobody made.',
    unread: 'One of these two plans cannot be read whole, so no picture is drawn.',
    failed: 'The two plans could not be read. ' + (error ?? ''),
  }[why];
  const busy = why === 'waiting' || why === 'reading';
  return (
    <div className="rr-panel rr-pad plan-reason" role="status">
      <strong>{busy ? text : 'No picture for this choice'}</strong>
      {!busy && <p>{text} The recorded changes stay below.</p>}
      {why === 'no-earlier' && (
        <button onClick={() => go({ since: '', old: revisions.at(-1).sha }, true)}>Compare with the oldest plan found, {stamp(revisions.at(-1).ts)}</button>
      )}
    </div>
  );
}

function Sources({ old, recent }) {
  return (
    <div className="plan-sources">
      {[['Earlier plan', old], ['Later plan', recent]].map(([name, r]) => (
        <div key={name}>
          <small>{name}</small>
          <strong><time dateTime={r.ts}>{stamp(r.ts)}</time></strong>
          <span>{r.actor || 'Author unknown'} · {r.reason || 'Reason not recorded'}</span>
          <small>Source: {r.kind === 'records' ? 'committed feature records' : 'committed roadmap text'} · Git {r.sha.slice(0, 9)}</small>
        </div>
      ))}
    </div>
  );
}

const kinds = [['added', 'Added'], ['changed', 'Changed'], ['removed', 'Removed']];

function Pair({ joined, belongs, changes, route, go, index, old, recent, source }) {
  const [picked, setPicked] = useState('');
  const sync = useRef(null);
  sync.current ??= new Set();
  const layered = route.drawing === 'layered';
  const scope = useMemo(() => scopePlans(joined, belongs, route.plan === 'whole'),
    [joined, route.feature, route.group, route.plan]);
  const pair = useMemo(() => drawPair(scope, layered), [scope, layered]);
  // Both sides open on the differing item with the most links. The pair moves together, so one start serves both.
  const start = useMemo(() => {
    const links = (id) => scope.links.filter((l) => l.from === id || l.to === id).length;
    const drawn = new Set(scope.items.map((i) => i.id));
    return changes.map((c) => c.id).filter((id) => drawn.has(id))
      .reduce((a, b) => (a && links(a) >= links(b) ? a : b), '');
  }, [scope, changes]);
  const item = scope.items.find((i) => i.id === picked);
  const detail = item && changes.find((r) => r.id === picked);
  if (!scope.items.length)
    return <p className="rr-panel rr-pad" role="status">Nothing in this selection differs between the two plans. Choose “All work in this selection” to see it in both.</p>;
  const missing = joined.missing.size;
  return (
    <>
      <div className="plan-pair">
        {[['earlier', 'Earlier', old], ['later', 'Later', recent]].map(([side, name, r]) => (
          <section key={side} className="rr-panel plan-map" aria-label={name + ' plan'}>
            <NetworkCanvas key={layered} plot={pair[side]} heading={name + ' · ' + stamp(r.ts)} label={name + ' plan'} sync={sync.current}
              groups={false} selected={picked} zoomToSelection={false} start={route.plan === 'whole' ? undefined : start} layered={layered}
              choose={(id) => setPicked(id === picked ? '' : id)}
              toggleLayout={pair.large ? () => go({ drawing: layered ? '' : 'layered' }, true) : null} />
          </section>
        ))}
      </div>
      <div className="rr-line net-legend plan-legend">
        <span className="plan-key"><i data-mark="added" />Added <i data-mark="changed" />Changed <i data-mark="removed" />Removed <i data-mark="absent" />Not in that plan</span>
        <span className="plan-key"><i data-link="gained" />New link <i data-link="lost" />Link that ended</span>
        {scope.leftOut > 0 && <span>{count(scope.leftOut, 'item')} without a difference not drawn</span>}
        {missing > 0 && <span>{count(missing, 'prerequisite')} named that neither plan holds</span>}
      </div>
      {item && (
        <section className="rr-panel rr-pad plan-picked" aria-label="Chosen item">
          <h3>{picked} · {(item.after ?? item.before).title}</h3>
          <p>{detail ? detail.title : 'No difference between the two plans.'}</p>
          <div className="rr-line">
            {route.feature !== picked && <button onClick={() => go({ feature: picked })}>Only this feature</button>}
            {source.own && index.byId.has(picked) && (
              <button onClick={() => go({ item: picked, tab: 'list', target: '' })}>Open it in the roadmap <ArrowRight /></button>
            )}
          </div>
        </section>
      )}
    </>
  );
}

function Rows({ rows, joined, old, recent, history }) {
  const steps = useMemo(() => {
    const [from, to] = [old, recent].map((r) => Date.parse(r.ts));
    // A change made in Compose is in the plan of the commit that saved it, also when that came later.
    return timeline(history).filter((e) => {
      const at = Date.parse((e.saved ?? e).ts);
      return at > from && at <= to;
    });
  }, [history, old, recent]);
  const chosen = new Set(rows.map((r) => r.id));
  const links = joined?.links.filter((l) => l.state !== 'same' && chosen.has(l.to)) ?? [];
  return (
    <>
      <div className="rr-panel rr-pad">
        <h3>Changes in this selection</h3>
        <div className="rr-line rr-summary">
          {kinds.map(([kind, name]) => {
            const group = rows.filter((r) => (!r.before ? 'added' : r.after ? 'changed' : 'removed') === kind);
            return (
              <div key={kind}>
                <strong>{group.length} {name.toLowerCase()}</strong>
                <span className="rr-dots" aria-hidden="true">{group.slice(0, 60).map((r) => <i key={r.id} />)}</span>
              </div>
            );
          })}
        </div>
        {!!links.length && (
          <ul className="plan-links" aria-label="Links that differ">
            {links.map((l) => (
              <li key={l.from + ' ' + l.to} data-link={l.state}>
                {l.state === 'gained' ? 'New link' : 'Link that ended'} · {l.to} {l.state === 'gained' ? 'needs' : 'needed'} {l.from}
              </li>
            ))}
          </ul>
        )}
        <p className="rr-key">Only what was saved in Git is compared. Changes not saved there are in neither plan. A new place in the plan never makes a link.</p>
      </div>
      {rows.map((row) => {
        const fields = (side) => row.fields.filter((f) => plain(side).includes(f));
        const known = steps.filter((e) => e.id === row.id);
        return (
          <section key={row.id} className="rr-panel rr-pad rr-compare" aria-label={row.id}>
            <h3>{row.id} · {row.title}</h3>
            <small>{(row.after ?? row.before).title}</small>
            <div className="rr-delta">
              <div><small>Earlier</small>{row.before ? describe(row.before, fields(row.before)) : 'Not in this plan'}</div>
              <div><small>Later</small>{row.after ? describe(row.after, fields(row.after)) : 'Not in this plan'}</div>
            </div>
            <details>
              <summary>Who changed it and why, as recorded</summary>
              {known.length ? known.map((e) => (
                <p key={e.key}>{stamp(e.ts)} · {e.actor || 'Author unknown'} · {e.reason || 'Reason not recorded'}<br /><small>{e.title} · {e.source}</small>{e.overlap && <><br /><small>{overlapNote(e)}</small></>}</p>
              )) : <p>No single step was recorded between these two plans. Author and reason unknown.</p>}
            </details>
          </section>
        );
      })}
    </>
  );
}
