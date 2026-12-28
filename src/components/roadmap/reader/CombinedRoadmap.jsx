import React from 'react';
import { ideaHref } from '../../vision/ideaLinks.js';
import { Maximize2, X } from 'lucide-react';
import { shownOf, stamp, statusWord } from './model.js';
import { useRead } from './useReader.js';
import { WorkspaceTree, workspaceMatches, Requirement, Dependents } from './WorkspaceTree.jsx';
import { useShortlist } from './useShortlist.js';
import { Pick, Shortlist } from './Shortlist.jsx';
import { combinedIndex, summaryTitle, workKey } from './shortlist.js';
import { RoadmapComparison } from './RoadmapComparison.jsx';
import { initiativeFromSearch, searchWithInitiative } from '../../../../lib/view-keys.js';
import { InitiativeReview } from './InitiativeReview.jsx';
import { ChosenRecords, keepChosen } from './ChosenRecords.jsx';
import { PortfolioNetwork } from './PortfolioNetwork.jsx';
import { MOST_MAPS, addMap, readMaps, writeMaps } from './mapCards.js';
import './combined.css';

export function CombinedRoadmap(ctx) {
  const { workspace, data } = ctx;
  const from = ctx.route.fromInitiative;
  const pick = from && initiativeFromSearch(from);
  const reading = pick?.revision;
  const suffix = from ? '&reading=' + encodeURIComponent(reading || 'invalid') : '';
  const result = useRead(workspace, '/composition?cut=' + encodeURIComponent(data.cut) + suffix);
  const leave = () => ctx.go({ fromInitiative: '', reviewShortlist: '', branch: '', record: '', kept: '' });
  if (result.error) return <p role="status">Combined roadmap unavailable. {result.error}{' '}
    {pick && <a href={searchWithInitiative('?view=first', pick)}>Back to Dependencies</a>}{' '}
    {from && <button onClick={leave}>Close initiative review</button>}</p>;
  if (!result.data) return null;
  if (result.data.peers || !result.data.workspaces.length)
    return <RoadmapComparison {...ctx} reading={reading} local={reading && result.data} planningOnly={result.data.planningOnly} key={JSON.stringify([workspace, ctx.route.peers, from])} choices={result.data.peers ?? []}>
      {family => <Combination {...ctx} family={family} />}
    </RoadmapComparison>;
  return <Combination key={JSON.stringify([workspace, from])} {...ctx} family={result.data} />;
}

export function Combination({ family, route, go: navigate, refresh, onRoadmapSwitch }) {
  const { root, workspaces, issues } = family;
  const go = (changes, ...rest) => navigate(keepChosen(route, root, changes), ...rest);
  const stale = issues.filter((i) => i.recorded);
  const selection = useShortlist(family, route.reviewShortlist === '1', route.fromInitiative);
  const index = new Map(workspaces.map((w) => [w.id, w]));
  const current = index.get(route.branch || root);
  const modal = React.useRef(null);
  const trigger = React.useRef(null);
  const [expanded, expand] = React.useState(false);
  const detail = React.useRef(null);
  const open = (branch, record = '') => {
    if (record && branch === current?.id) go({ record });
    else go({ branch, record, match: '', part: '' });
    requestAnimationFrame(() => {
      const focus = record && detail.current?.querySelector('.rc-record');
      (focus || detail.current)?.focus();
    });
  };
  const query = route.match?.trim().toLowerCase();
  const unclassified = current?.unclassified ?? [];
  const visible = [...(current?.rows ?? []), ...unclassified, ...(current?.references ?? [])];
  const rows = family.comparison && query
    ? workspaces.flatMap(w => workspaceMatches(index, w.id, query))
    : workspaceMatches(index, current?.id, query);
  const combinedSearch = !!(query && (family.comparison || current?.children.length));
  const page = Math.max(0, Math.min(Number.parseInt(route.part, 10) || 0, Math.ceil(rows.length / 8) - 1));
  const record = visible.find((r) => r.id === route.record);
  const mapPanel = React.useRef(null);
  function showMap(topology) {
    // Several maps are open: this record gets one of its own, the others stay.
    const held = topology === 'direct' ? readMaps(route.maps) : [];
    const maps = held.length > 1 && held.length < MOST_MAPS
      && writeMaps(addMap(held, held.at(-1).n, { id: workKey(current.id, record.id), owner: current.id }));
    go({ topology, ...(maps && { maps }) });
    if (topology) requestAnimationFrame(() => {
      mapPanel.current?.focus({ preventScroll: true });
      mapPanel.current?.scrollIntoView({ block: 'start' });
    });
  }
  const needsIndex = !!route.topology || !!record || (selection.shown && selection.draft.picks.length > 0);
  const graph = React.useMemo(() => needsIndex ? combinedIndex(family) : null, [needsIndex, family]);
  const body = (
    <>
      <div className="rr-line rr-between">
        <h3>{family.comparison ? 'Independent roadmaps' : 'Combined roadmap'}</h3>
        {expanded ? (
          <button onClick={() => modal.current.close()}>
            <X size={15} /> Close
          </button>
        ) : (
          <button
            ref={trigger}
            onClick={() => {
              expand(true);
              modal.current.showModal();
            }}
          >
            <Maximize2 size={15} /> Expand
          </button>
        )}
      </div>
      <p>{family.peers ? 'Showing this roadmap only. Include other open workspaces with Compare roadmaps.'
          : family.comparison ? 'Each workspace shows its own totals. Search across all selected roadmaps.'
          : 'Totals include child roadmaps. Shared workspaces count once. Select a workspace to inspect its records.'}</p>
      {family.initiative && <InitiativeReview {...{family, selection, go, open}} />}
      {family.revision && <Shortlist {...{ go, refresh, onRoadmapSwitch, graph }} selection={selection} family={family} open={open}
        selected={record && workKey(current.id, record.id)} />}
      <div className="rr-line">
        <button aria-expanded={!!route.topology} data-rm="portfolio-map"
          onClick={() => showMap(route.topology ? '' : 'all')}>
          {(route.topology ? 'Hide dependency map' : 'Show dependency map') + (readMaps(route.maps).length > 1 ? 's' : '')}
        </button>
      </div>
      {route.topology && (
        <section className="net rc-network" aria-label="Portfolio dependencies" tabIndex={-1} ref={mapPanel}>
          <PortfolioNetwork {...{ family, graph, open, route, go, current, record }} />
        </section>
      )}
      <div className="rc-layout">
        <WorkspaceTree independent={family.comparison} root={root} current={current} index={index} open={open} />
        <div className="rc-detail" ref={detail} tabIndex={-1} aria-label={current?.id}>
          <ChosenRecords {...{ route, index, open, go }} />
          {!current ? (
            <p role="status">
              This workspace is no longer linked. <button onClick={() => open(root)}>Return to {root}</button>
            </p>
          ) : (
            <>
              <div className="rr-line">
                <strong>{current.id}</strong>
                {current.at && <small>Read {stamp(current.at)}</small>}
              </div>
              {current.children.length > 0 && (
                <div className="rr-line">
                  Includes{' '}
                  {current.children.map((id) => (
                    <button key={id} onClick={() => open(id)}>
                      {id}
                    </button>
                  ))}
                </div>
              )}
              {current.unavailable ? (
                <p role="status">
                  <strong>No current roadmap reading for {current.id}.</strong>{' '}
                  {current.unavailableReason || 'Open this workspace separately and refresh.'}
                </p>
              ) : (
                <>
                  <div className="rr-line rr-between">
                    <strong>
                      {combinedSearch
                        ? 'Matches across roadmaps'
                        : unclassified.length
                          ? 'Parent records'
                          : current.children.length
                            ? 'Integration items'
                            : 'Local records'}{' '}
                      · {rows.length}
                    </strong>
                    <input
                      type="search"
                      aria-label="Find a workspace record"
                      placeholder={family.comparison || current.children.length ? 'Search included roadmaps…' : 'Find a record…'}
                      value={route.match || ''}
                      onChange={(e) => go({ match: e.target.value, part: '', record: '' }, true)}
                    />
                  </div>
                  {!!unclassified.length && (
                    <small>
                      {current.rows.length} integration items · {unclassified.length} awaiting classification, excluded
                      from totals
                    </small>
                  )}
                  {route.record &&
                    (record ? (
                      <section className="rc-record" tabIndex={-1} aria-label={record.id}>
                        <div className="rr-line rr-between">
                          <b>
                            {record.id} · {statusWord(shownOf(record))}
                          </b>
                          <button onClick={() => go({ record: '' })}>Close record</button>
                        </div>
                        <small>
                          {record.group} · {record.source}
                        </small>
                        {unclassified.includes(record) && (
                          <p className="rr-warn">
                            Ownership unresolved. Check whether this belongs here or links to a child workspace.
                          </p>
                        )}
                        {record.note && <p className="rr-warn">{record.note}</p>}
                        <p>{record.title}</p>
                        {record.promotedFrom && <p>From Ideabox · {current.id} / {' '}
                          {current.id === root && !unclassified.includes(record)
                            ? <a href={ideaHref(current.id, record.promotedFrom)}>{record.promotedFrom}</a>
                            : <span>{record.promotedFrom} · Open the owning workspace to inspect</span>}
                        </p>}
                        {record.uncertain && <p className="rr-warn">Check the source record before planning.</p>}
                        {record.depends_on.length > 0 && (
                          <div className="rr-line">
                            Depends on{' '}
                            {[...new Set(record.depends_on)].map((id) => (
                              <Requirement key={id} id={id} current={current} visible={visible} open={open} />
                            ))}
                          </div>
                        )}
                        {graph.byId.has(workKey(current.id, record.id)) && (
                          <button data-rm="portfolio-neighbors" disabled={readMaps(route.maps).length >= MOST_MAPS} onClick={() => showMap('direct')}>Map this record</button>
                        )}
                        <Dependents graph={graph} id={workKey(current.id, record.id)} open={open} />
                      </section>
                    ) : (
                      <p role="status">This reference has no matching record in {current.id}.</p>
                    ))}
                  {rows.slice(page * 8, page * 8 + 8).map(({ workspace, row: r, unclassified: unowned }) => (
                    <div className="rc-choice" key={workKey(workspace, r.id)}>
                      <button
                        className="rc-item"
                        data-rm={'child-' + workspace + '/' + r.id}
                        aria-pressed={record === r}
                        title={r.id + ' · ' + summaryTitle(r.title)}
                        onClick={() => open(workspace, r.id)}
                      >
                        <span>
                          {combinedSearch && <b>{workspace} / </b>}
                          {r.id} · {summaryTitle(r.title)}
                        </span>
                        <span>
                          {unowned
                            ? 'Check ownership'
                            : r.uncertain
                              ? statusWord(shownOf(r)) + ' · Check source'
                              : statusWord(shownOf(r))}
                        </span>
                      </button>
                      {family.revision && !family.initiative && !unowned && <Pick selection={selection} workspace={workspace} row={r} />}
                    </div>
                  ))}
                  {rows.length > 8 && (
                    <div className="rr-line">
                      <button disabled={!page} onClick={() => go({ part: String(page - 1), record: '' })}>
                        Previous
                      </button>
                      {page + 1} / {Math.ceil(rows.length / 8)}
                      <button
                        disabled={(page + 1) * 8 >= rows.length}
                        onClick={() => go({ part: String(page + 1), record: '' })}
                      >
                        Next
                      </button>
                    </div>
                  )}
                  {!!current.links.length && (
                    <details className="rc-links">
                      <summary>
                        {current.links.length} links to child records ·{' '}
                        {current.links.filter((l) => l.drift || !l.status).length} to check
                      </summary>
                      {current.links.map((l) => (
                        <div className="rr-line" key={l.code}>
                          <button
                            data-rm={'reference-' + l.workspace + '/' + l.code}
                            onClick={() => open(l.workspace, l.id ?? l.code)}
                          >
                            {l.workspace} / {l.code}
                          </button>
                          <span>{l.status ? statusWord(l.status) : 'Unresolved'}</span>
                          {l.drift && <span className="rr-warn">Parent says {statusWord(l.recorded)}</span>}
                        </div>
                      ))}
                    </details>
                  )}
                  {current.excluded > 0 && <small>{current.excluded} source entries excluded from these totals.</small>}
                </>
              )}
            </>
          )}
        </div>
      </div>
      {stale.length > 0 && (
        <p className="rr-warn" role="status">
          {stale.length === 1 ? 'One item is' : stale.length + ' items are'} out of date here:{' '}
          {stale.slice(0, 3).map((i) => i.code + ' (' + i.workspace + ' says ' + statusWord(i.recorded) + ', its own project ' +
            i.owner + ' says ' + statusWord(i.status) + ')').join(', ')}
          {stale.length > 3 && ' and ' + (stale.length - 3) + ' more'}. The project's own status counts.
        </p>
      )}
      {issues.length > 0 && (
        <details>
          <summary>{issues.length} membership checks need attention</summary>
          {issues.map((i, n) => (
            <p key={n}>
              {i.workspace} {i.code} · {i.reason}
            </p>
          ))}
        </details>
      )}
    </>
  );
  return (
    <section className="rc rr-panel rr-pad" aria-label="Roadmap composition">
      {!expanded && body}
      <dialog
        ref={modal}
        aria-label="Expanded combined roadmap"
        onClose={() => {
          expand(false);
          requestAnimationFrame(() => trigger.current?.focus());
        }}
      >
        {expanded && body}
      </dialog>
    </section>
  );
}
