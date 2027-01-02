import { ideaHref } from '../../vision/ideaLinks.js';
import { FeatureBuild } from './FeatureBuild.jsx';
import { FeatureFeedback } from '../../cockpit/process/ProductFeedback.jsx';
import { FactorSummary } from './PlanningFactors.jsx';
import { FeatureOrigin } from './ResearchDrafts.jsx';
import { isRemoteMode } from '../../../lib/wsUrl.js';
import { linkWords } from '../../../lib/markdownPlain.js';
// The open feature is independent of the path target, so a prerequisite can be inspected in place.
import React, { createContext, useContext, useEffect, useRef, useState } from 'react';
import { Assignments, Conditions } from './Portfolio.jsx';
import { LinkReview } from './LinkReview.jsx';
import { FileText, History, Network, X } from 'lucide-react';
import { returnToRow } from './navigation.js';
import { label, ownerSays, shownOf, statusOf, statusWord, unconfirmed } from './model.js';
import { useRead } from './useReader.js';
import BudgetPanel from '../../vision/BudgetPanel.jsx';
import { useVisionStore } from '../../vision/useVisionStore.js';
import { itemFeatureCode } from '../../cockpit/focusedFeature.js';
import { useCurrentVersion } from '../../vision/LifecycleHistory.jsx';
import { RemoveLinks } from './BrokenLinks.jsx';

/** The features whose job runs now: work that is running must not read "Not started" (observations.js atWork). */
export const AtWork = createContext(new Set());

/** The words of the open project's work items by record. An item can say more than its record: in review is in progress there. */
export const ItemWords = createContext(new Map());

/** `says`: what the item's own project says when this copy is out of date (ownerSays). */
export function Status({ value, id, says = '' }) {
  const running = useContext(AtWork).has(id) && value === 'PLANNED';
  const itemWord = useContext(ItemWords).get(id);
  return (
    <span className="rr-status" data-status={running ? 'IN_PROGRESS' : value}>
      {running ? 'Running' : statusWord(value)}
      {!running && itemWord && itemWord !== statusWord(value) && <span className="rr-item-says"> · its item says {itemWord}</span>}
      {says && <span className="rr-warn"> · {says}</span>}
    </span>
  );
}

/** The budget of a feature the open project has on its board. Work of another project has its budget there, not here. */
function FeatureBudget({ workspace, row }) {
  const ours = useVisionStore((s) => s.snapshotWorkspace === workspace && s.items.some((item) => itemFeatureCode(item) === row.id));
  if (!ours || row.ownershipHold) return null;
  return <div><BudgetPanel featureCode={row.id} /></div>;
}

/**
 * The page is read once, the record changes meanwhile (a build ends). Then it says what the record says now, in place of its old note.
 * Not read again by itself: that would take a text somebody is typing in here.
 */
function StatusNote({ workspace, row, refresh }) {
  const item = useVisionStore((s) => (s.snapshotWorkspace === workspace && !row.ownerSays ? s.items.find((one) => itemFeatureCode(one) === row.id) : null));
  const now = useCurrentVersion(item?.id, item?.updatedAt, !item)?.recordStatus;
  if (now && now !== (row.recordStatus ?? row.status))
    return <p className="rr-warn" role="status">
      This page was read before the last change. The record says {statusWord(now)} now. <button onClick={refresh}>Reload the roadmap</button>
    </p>;
  return row.statusNote ? <p className="rr-warn">{row.statusNote}</p> : null;
}

export function Feature({ workspace, data, go, refresh, tab, index, selected: row, children: review }) {
  const running = useContext(AtWork).has(row.id);
  const [file, setFile] = useState(null);
  const panel = useRef(null);
  useEffect(() => {
    // On a narrow direct link the detail stacks after the whole page of records.
    // Let the reader restore its own scroll position on history navigation.
    const params = new URLSearchParams(location.search);
    if (tab !== 'list' || history.state?.reader || params.get('rm') !== workspace ||
        params.get('rm_item') !== row.id || !window.matchMedia?.('(max-width: 760px)').matches) return;
    const frame = requestAnimationFrame(() => {
      panel.current?.focus({ preventScroll: true });
      panel.current?.scrollIntoView({ block: 'start' });
    });
    return () => cancelAnimationFrame(frame);
  }, [row.id, tab, workspace]);
  const block = data.blocks.find((b) => b.id === row.parent);
  const children = row.itemLevel
    ? data.features.filter((item) => item.itemParent === row.id)
    : data.tasks.filter((t) => t.parent === row.id);
  const open = (id) => {
    go({ item: id });
    requestAnimationFrame(() => document.querySelector('.rr-inspect')?.focus());
  };
  const neighborhood = (
    <div className={tab === 'network' ? 'rr-inset rr-neighborhood' : 'rr-inset'}>
      <Relations title="Requires" ids={row.depends_on} {...{ index, open }} />
      <strong
        className="rr-highlight"
        data-requires={!!row.depends_on.length}
        data-unlocks={!!index.next.get(row.id).length}
      >
        {row.id} · Selected
      </strong>
      <Relations title="Unlocks" ids={index.next.get(row.id)} {...{ index, open }} />
    </div>
  );
  return (
    <aside ref={panel} className="rr-panel rr-pad rr-side rr-inspect" tabIndex={-1} aria-label="Feature detail">
      <button className="rr-return" onClick={returnToRow}>
        ↑ Return to {tab === 'grooming' ? 'grooming' : tab === 'graph' ? 'path' : tab === 'network' ? 'map' : 'records'}
      </button>
      <div className="rr-line rr-between">
        <b>{row.id}</b>
        <Status value={shownOf(row)} id={row.id} />
      </div>
      <h2>{linkWords(row.title)}</h2>
      {row.class && <small>Work class · {label(row.class)}</small>}
      {review}
      {row.promotedFrom && <small>From Ideabox · {row.ownershipHold
        ? row.promotedFrom
        : <a className="underline" href={ideaHref(workspace, row.promotedFrom)}>{row.promotedFrom}</a>}</small>}
      {['PLANNED', 'IN_PROGRESS', 'BLOCKED', 'PARTIAL'].includes(statusOf(row)) && (
        <small>Delivery · {row.commitment === 'active' ? 'Active plan' : 'Backlog'}</small>
      )}
      <FeatureBuild {...{ workspace, data, row, go, running }} />
      {row.itemLevel && (
        <div className="rr-line">
          <small>{label(row.itemLevel)}</small>
          {row.itemParent && <button onClick={() => open(row.itemParent)}>Parent · {row.itemParent}</button>}
          {row.aliases?.length > 0 && <small>Also known as {row.aliases.join(', ')}</small>}
        </div>
      )}
      {row.archived && <p>Archived completion · Earlier dependencies are outside this map.</p>}
      {row.ambiguous && <p className="rr-warn">Duplicate roadmap ID. Check the source before relying on this path.</p>}
      {tab === 'network' && neighborhood}
      <LinkReview {...{ row, open, index }} />
      {row.dependencySource && (
        <small>Prerequisites from {row.dependencySource === 'graph' ? data.graph.source : row.dependencySource}</small>
      )}
      {row.planningFactors && <details><summary>Planning factors</summary><FactorSummary value={row.planningFactors}/></details>}
      {unconfirmed(row) && <p className="rr-warn">
        Not confirmed. This item belongs to another project, {row.ownerSays.workspace}, and its status here is only a copy.
        It does not count as done. {row.ownerSays.reason}, then reload the roadmap.
      </p>}
      {row.ownerSays && !unconfirmed(row) && <p className="rr-warn">
        Out of date here. This item belongs to another project: {ownerSays(row)}. The project's own status counts.
      </p>}
      <StatusNote {...{ workspace, row, refresh }} />
      {row.linkFaults?.map((text) => <p className="rr-warn" key={text}>{text}</p>)}
      <RemoveLinks {...{ row, workspace, refresh }} />

      {block && (
        <button onClick={() => go({ tab: 'map', group: block.id, q: '', status: '', page: '', target: '' })}>
          ‹ {linkWords(block.title)}
        </button>
      )}
      <div className="rr-line">
        <button className="rr-primary" onClick={() => go({ tab: 'graph', item: row.id, target: row.id, rows: '' })}>
          <Network />
          {tab === 'graph' ? 'Set as target' : 'Trace dependencies'}
        </button>
        <button
          onClick={() =>
            go({ tab: 'history', feature: row.id, event: '', since: '', until: '', compare: '', group: '' })
          }
        >
          <History />
          History
        </button>
        {!row.archived && (
          <button onClick={() => go({ tab: 'activity', watch: row.id, project: row.project ?? data.project })}>
            Current activity
          </button>
        )}
      </div>
      {!row.archived && (
        <button onClick={() => go({ tab: 'work', mode: 'plan', watch: row.id, project: row.project ?? data.project })}>
          Plan work
        </button>
      )}
      {tab !== 'network' && neighborhood}
      <Assignments execution={data.execution} row={row} />
      <Conditions row={row} open={open} />
      <FeatureBudget workspace={workspace} row={row} />
      <h3>Source & evidence</h3>
      {row.landedWork && (
        <small>Same ID recorded in the landed-work register at import. Verify issue closure separately.</small>
      )}
      {row.bug && <small>Record type · Bug</small>}
      <small>
        {row.source.file}
        {row.source.line && ':' + row.source.line} · {data.revision.slice(0, 9)}
      </small>
      {row.source.line && (
        <button onClick={() => setFile('entry')}>
          <FileText />
          {row.archived ? 'Archive entry' : 'Roadmap entry'}
        </button>
      )}
      {['design.md', 'plan.md', 'blueprint.md', 'report.md', 'feature.json'].map((name) =>
        row.files[name] ? (
          <button key={name} onClick={() => setFile(name)}>
            <FileText />
            {name}
          </button>
        ) : (
          ['design.md', 'plan.md'].includes(name) && <small key={name}>{name} unavailable</small>
        ),
      )}
      <details>
        <summary>
          {row.itemLevel ? 'Child items' : 'Linked tasks'} ({children.length})
        </summary>
        {children.map((t) => (
          <p key={t.id}>
            {t.itemLevel ? (
              <button onClick={() => open(t.id)}>
                {label(t.itemLevel)} · {t.id}
              </button>
            ) : (
              t.id
            )}{' '}
            · {statusWord(t.status)}
            <br />
            {linkWords(t.title)}
            <small>{t.source?.file}</small>
          </p>
        ))}
      </details>
      {data.importSummary?.localEvidenceUnavailable && <p role="status">Task evidence is unavailable in this checkout.</p>}
      {data.enrollment && data.tasks.some((t) => t.parent === row.id) && (
        <details>
          <summary>Work evidence</summary>
          {data.tasks
            .filter((t) => t.parent === row.id)
            .map((t) => (
              <p key={t.id}>
                {t.id} · {t.decision === 'verified' ? 'Verified at import' : 'Possible match only'}
              </p>
            ))}
        </details>
      )}
      {row.promotedFrom && !row.ownershipHold && !isRemoteMode() && <FeatureOrigin {...{ workspace, row, go }} />}
      <FeatureFeedback workspace={workspace} feature={row.id} />
      {file && <Document {...{ workspace, file, row, data }} close={() => setFile(null)} />}
    </aside>
  );
}

function Relations({ title, ids, index, open }) {
  return (
    <div>
      <small>
        {title} · {ids.length}
      </small>
      {ids.map((id) =>
        index.byId.has(id) ? (
          <button key={id} title={linkWords(index.byId.get(id).title)} onClick={() => open(id)}>
            {id}
          </button>
        ) : (
          <p key={id} className="rr-warn">
            {id} · unresolved
          </p>
        ),
      )}
    </div>
  );
}

function Document({ workspace, file, row, data, close }) {
  const ref = useRef(null);
  const result = useRead(workspace, '/file?' + new URLSearchParams({ cut: data.cut, id: row.id, name: file }));
  useEffect(() => {
    const el = ref.current;
    el.showModal();
    return () => el.close();
  }, []);
  return (
    <dialog ref={ref} className="rr-panel rr-doc" aria-label={row.id + ' ' + file} onCancel={close}>
      <header className="rr-line rr-between rr-pad">
        <strong>
          {row.id} · {file}
        </strong>
        <button onClick={close}>
          <X />
          Close
        </button>
      </header>
      <div className="rr-pad">
        {result.data ? (
          <>
            <small>
              {result.data.source} · {(result.data.revision || data.revision).slice(0, 12)}
            </small>
            <pre>{result.data.text}</pre>
            {result.data.truncated && (
              <p>
                Excerpt only · {result.data.shown} of {result.data.total} lines
              </p>
            )}
          </>
        ) : (
          <p role="status">{result.error || 'Reading document…'}</p>
        )}
      </div>
    </dialog>
  );
}
