// Two separate paths: the single-workspace build review accepts a local code,
// while filed units are resolved by the portfolio's qualified identity.
import React, { useState } from 'react';
import { Play, SlidersHorizontal } from 'lucide-react';
import { itemCode } from '../../../../lib/item-record.js';
import { qualified } from '../../../../lib/roadmap-execution.js';
import { startBuild } from '../../../lib/startBuild.js';
import { getWorkspaceId } from '../../../lib/wsFetch.js';
import { isRemoteMode } from '../../../lib/wsUrl.js';
import { buildOutcome, useBuildReview } from '../../build/BuildReview.jsx';
import { notify } from '../../cockpit/NotificationBar.jsx';
import { useVisionStore } from '../../vision/useVisionStore.js';
import { inspect } from './navigation.js';
import { shownOf } from './model.js';

const inProject = workspace => workspace && workspace === getWorkspaceId() && !isRemoteMode();
const localCode = /^[A-Za-z0-9][A-Za-z0-9._-]*$/;
const open = new Set(['PLANNED', 'IN_PROGRESS', 'PARTIAL']);

/** The selected record is authoritative. Never infer a code from a title, alias, or item ID. */
export function featureStart(row, data, items) {
  if (row.archived || row.invalidRecord || row.ambiguous || row.ownerSays || row.ownershipHold ||
      row.linkFaults?.length || !open.has(row.status) || !open.has(shownOf(row)) ||
      (row.itemLevel && row.itemLevel !== 'feature')) return null;
  if (data.portfolio) {
    return row.project && row.code && row.id === qualified(row.project, row.code) &&
      data.portfolio.projects.some(project => project.id === row.project) ? 'control' : null;
  }
  if (row.project || (row.canonicalId && row.canonicalId !== row.id) || data.enrollment ||
      !row.files?.['feature.json'] || typeof row.id !== 'string' || !localCode.test(row.id)) return null;
  const owners = items.filter(item => itemCode(item) === row.id);
  const item = owners[0];
  if (owners.length > 1 || item?.notHere || item?.type === 'question' || (item?.lifecycle && !item.lifecycle.featureCode) ||
      (item?.status && !open.has(String(item.status).toUpperCase()))) return null;
  return row.bug || item?.type === 'bug' ? 'bug' : 'feature';
}

export function FeatureBuild({ workspace, row, data, go, running }) {
  const items = useVisionStore(s => s.snapshotWorkspace === workspace ? s.items : null);
  if (!inProject(workspace) || workspace !== data.workspace || running) return null;
  const mode = featureStart(row, data, items ?? []);
  if (!mode) return null;
  if (mode === 'control') return (
    <button type="button" data-rm="work-controls" onClick={() => go({
      tab: 'work', mode: 'control', watch: row.id, project: row.project, wave: '',
    })}>
      <SlidersHorizontal /> Work controls
    </button>
  );
  function prerequisite(id) {
    const match = data.features.find(candidate => candidate.id === id);
    if (!match || match.ambiguous || match.archived || match.id === row.id) return null;
    return { id, title: match.title, open: () => inspect(go, id) };
  }
  return <LocalReview prerequisite={prerequisite} key={JSON.stringify([workspace, row.id, mode])} workspace={workspace} featureCode={row.id} mode={mode} />;
}

function LocalReview({ workspace, featureCode, mode, prerequisite }) {
  const [error, setError] = useState('');
  const args = { featureCode, mode };
  const switched = 'The project changed. Review the feature in the current project.';
  const { review, dialog, held, receipts } = useBuildReview(async request => {
    if (!inProject(workspace)) return setError(switched);
    if (!request.sourceRevision) return setError('The source could not be verified. Review the build again.');
    try {
      const result = await startBuild(request);
      const outcome = buildOutcome(result, featureCode, 'Build started for ' + featureCode);
      notify(outcome.message, outcome.failed ? 'error' : 'info');
    } catch (e) {
      if (e.lost) return; // The shared receipt follows the original request.
      const message = e.message || 'Failed to start build';
      if (inProject(workspace)) setError(message);
      else notify(message, 'error');
    }
  }, { prerequisite, receiptCode: featureCode });
  function openReview() {
    if (!inProject(workspace)) return setError(switched);
    setError('');
    review(args);
  }
  return <>
    <button type="button" data-rm="review-build" disabled={held(args)} onClick={openReview}>
      <Play /> {mode === 'bug' ? 'Review bug fix' : 'Review build'}
    </button>
    {dialog}
    {receipts}
    {error && <p role="alert" className="rr-warn">{error}</p>}
  </>;
}
