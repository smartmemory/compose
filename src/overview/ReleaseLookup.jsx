import React, { useMemo, useState } from 'react';
import { Package, RefreshCw } from 'lucide-react';
import { releaseLabel } from '../../lib/release-label.js';
import { verifiedReleaseItems } from '../../lib/release-items.js';
import { useWorkspaceRead } from '../components/roadmap/reader/useReader.js';
import { isRemoteMode } from '../lib/wsUrl.js';
import { commitOnlyForStep, outdated } from '../../lib/release-destinations.js';
import { stateWords, stepWords, versionWords } from '../lib/releaseWords.js';
import { includesVersion, readPackages, roadmapGroups, versionOptions } from './monitor/releaseReading.js';
import { AT_DESTINATION, Contents, Destinations, Missing, recordedAt, Trouble } from './ReleaseDetail.jsx';
import { ReadingProject } from './ReadingProject.jsx';
import './release-lookup.css';

export const RELEASES = 'Releases';
const PAGE = 6;

export function ReleaseShortcut({ show, workspaceId }) {
  if (!workspaceId || !show || isRemoteMode()) return null;
  return <button type="button" className="release-shortcut" aria-haspopup="dialog" onClick={event => {
    event.currentTarget.focus({ preventScroll: true });
    show({ kind: RELEASES, workspaceId });
  }}><Package aria-hidden="true" /> Releases</button>;
}

function Changes({ group, incomplete }) {
  const [all, expand] = useState(false);
  const { rows, version, scope, titles, tagged } = group;
  const done = rows.filter(row => row.tone === 'done').length;
  const remaining = new Map();
  for (const row of rows) if (row.tone !== 'done') remaining.set(row.word, (remaining.get(row.word) ?? 0) + 1);
  const counts = [...remaining].map(([word, count]) => count + ' ' + word.toLowerCase()).join(' · ');
  const name = titles.length === 1 ? titles[0] : [scope, version.key].filter(Boolean).join(' ');
  const context = titles.length && name.toLowerCase().startsWith(scope?.toLowerCase() + ' ') ? null : scope;
  const basis = [titles.length && context, tagged && (titles.length ? 'Includes version tags' : 'Version tag')].filter(Boolean).join(' · ');
  return <article className="release-group" aria-label={name}>
    <div className="release-line">
      <strong>{name}</strong>
      <small>{incomplete ? `${done} complete · ${rows.length} visible` : `${done} of ${rows.length} complete`}</small>
    </div>
    {(basis || rows.length > PAGE) && <small>{[basis, rows.length > PAGE && counts].filter(Boolean).join(' · ')}</small>}
    <div className="release-bar" aria-hidden="true">
      {['done', 'active', 'check', 'other'].map(tone => {
        const count = rows.filter(row => row.tone === tone).length;
        return count ? <i key={tone} data-tone={tone} style={{ flexGrow: count }} /> : null;
      })}
    </div>
    <ul>{rows.slice(0, all ? undefined : PAGE).map(row => <li key={row.id} className="release-line">
      <span title={row.id}>{row.title}</span><b data-tone={row.tone}>{row.word}</b>
    </li>)}</ul>
    {rows.length > PAGE && <button type="button" className="ghost" aria-expanded={all} onClick={() => expand(!all)}>
      {all ? 'Show fewer' : 'Show all ' + rows.length + ' changes'}
    </button>}
  </article>;
}

function Receipt({ pkg, row, roadmap, product, workspaceId }) {
  const { number, commit, package: file } = versionWords(row);
  const steps = row.steps.filter(s => s.state !== 'not_recorded' || outdated(s));
  const when = recordedAt(steps.find(s => s.step === 'packed' && s.state === 'recorded'));
  // Over two destinations, one date would read as the date of both.
  const dated = step => (AT_DESTINATION.includes(step.step) && row.destinations?.length > 1 ? null : recordedAt(step));
  return <details className="release-receipt">
    <summary>
      <span>{pkg.name || 'Unnamed package'} · {number}</span>
      {row.running ? <b>Running now</b> : row.id === pkg.inUse && <b>In use</b>}
      <small>{[when && 'Packed ' + when, row.fingerprint ? file : commit].filter(Boolean).join(' · ')}</small>
      <Trouble row={row} />
    </summary>
    {row.fingerprint && <small>{commit}</small>}
    {steps.length ? steps.map(step => <div className="release-line" key={step.step}>
      <span>{stepWords(step.step)}</span>
      <b data-tone={step.state === 'failed' ? 'check' : undefined}>
        {[stateWords(step), commitOnlyForStep(row, step) && 'Commit only', dated(step)].filter(Boolean).join(' · ')}
      </b>
    </div>) : <small>No steps recorded.</small>}
    <Missing row={row} />
    <Destinations row={row} />
    <Contents row={row} roadmap={roadmap} product={product} workspaceId={workspaceId} />
  </details>;
}

export function ReleaseLookup({ workspaceId, origin, roadmap, releaseVersion, keepRelease }) {
  const current = workspaceId && workspaceId === origin && !isRemoteMode();
  const [attempt, retry] = useState(0);
  const read = useWorkspaceRead(current ? workspaceId : null, '/api/release-record?destinations=1', attempt);
  if (!current) return <p role="alert">Project changed. Close Releases and reopen it in the current project.</p>;
  const packages = readPackages(read.data, workspaceId);
  const loading = !read.error && !Object.hasOwn(read, 'data');
  return <ReleaseReading roadmap={roadmap} packages={packages} loading={loading} workspaceId={workspaceId}
    version={releaseVersion?.workspaceId === workspaceId ? releaseVersion.version : ''}
    keep={version => keepRelease?.({ workspaceId, version })}
    refresh={() => { retry(n => n + 1); roadmap?.refresh?.(); }} />;
}

// `version` is the choice kept by Monitor while the panel is closed, `keep` hands a new one back to it.
export function ReleaseReading({ roadmap, packages, loading = false, refresh, workspaceId, version = '', keep }) {
  const [filter, choose] = useState(version);
  const [product, select] = useState('');
  const [showAll, expand] = useState(false);
  const groups = useMemo(() => roadmapGroups(roadmap), [roadmap?.features, roadmap?.project, roadmap?.portfolio]);
  const options = versionOptions(groups, packages ?? []);
  const partial = packages?.reduce((total, pkg) => total + pkg.more, 0) || 0;
  const products = new Map(groups.filter(group => group.product).map(group => [group.product, group.productName]));
  const excluded = roadmap?.skipped?.length ?? 0;
  const changes = groups.filter(group => (!product || group.product === product) && includesVersion(group.version, filter));
  const matches = (packages ?? []).flatMap(pkg => pkg.versions.filter(row =>
    includesVersion(releaseLabel(row.version), filter)).map(row => ({ pkg, row })));
  const shown = showAll ? matches : matches.filter(({ pkg, row }, i) => i < 3 || row.running || pkg.inUse === row.id);
  const proved = shown.some(({ row }) => verifiedReleaseItems(row, workspaceId).length);
  return <div className="release-lookup">
    <div className="release-tools">
      <ReadingProject id={workspaceId || roadmap?.project} />
      <label>Version
        <select value={filter} onChange={event => { choose(event.target.value); keep?.(event.target.value); expand(false); }}>
          <option value="">All versions</option>
          {filter && !options.includes(filter) && <option value={filter}>{filter}</option>}
          {options.map(key => <option key={key} value={key}>{key}</option>)}
        </select>
      </label>
      {refresh && <button type="button" className="ghost" aria-label="Refresh release records and roadmap" title="Refresh releases"
        onClick={refresh}><RefreshCw aria-hidden="true" /></button>}
    </div>
    <section aria-label="Package records">
      <h4>Package records</h4>
      {loading ? <p role="status">Reading package records…</p> : !packages ?
        <p role="alert" className="caution">Package records unavailable.{refresh && ' Refresh to try again.'}</p> : <>
        {shown.map(({ pkg, row }) => <Receipt key={row.id} pkg={pkg} row={row}
          roadmap={roadmap} product={product} workspaceId={workspaceId} />)}
        {(showAll || shown.length < matches.length) && <button type="button" className="ghost" aria-expanded={showAll} onClick={() => expand(!showAll)}>
          {showAll ? 'Show fewer records' : 'Show all ' + matches.length + ' records'}
        </button>}
        {!matches.length && <p role="status">{filter ? 'No package record for ' + filter + ' in this reading.' : 'No package records in this reading.'}</p>}
        {!!partial && <p className="caution">{partial} older {partial === 1 ? 'record is' : 'records are'} outside this reading.</p>}
      </>}
    </section>
    <section aria-label="Roadmap changes">
      <div className="release-line">
        <h4>Roadmap changes</h4>
        {(products.size > 1 || product) && <select value={product} aria-label="Roadmap product" onChange={event => select(event.target.value)}>
          <option value="">All products</option>
          {product && !products.has(product) && <option value={product}>{product} (unavailable)</option>}
          {[...products].map(([id, name]) => <option key={id} value={id}>{name}</option>)}
        </select>}
      </div>
      <p className="release-note">{proved ? 'A package record lists only the changes proved to be inside it.' : 'Package records don’t list the changes inside.'} These groups and tags show what’s planned or complete.</p>
      {roadmap?.error && <p role="alert" className="caution">Roadmap unavailable.{groups.length ? ' Showing the last reading.' : ''}</p>}
      {roadmap?.status === 'reading' && <p role="status">Reading the roadmap…</p>}
      {excluded > 0 && <p role="alert" className="caution">
        {excluded} roadmap {excluded === 1 ? 'entry was' : 'entries were'} excluded. Versions and counts may be incomplete.
      </p>}
      {changes.map(group => <Changes key={group.key} group={group} incomplete={excluded > 0} />)}
      {!changes.length && roadmap?.status === 'ready' && !roadmap.error &&
        <p role="status">{excluded ? 'No matching versions in the records we could read.'
          : 'No matching version tags or named release groups in this roadmap.'}</p>}
    </section>
  </div>;
}
