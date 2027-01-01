import { wsFetch } from './wsFetch.js';
import { withComposeToken } from './compose-api.js';
import { answerLost, forgetStart, noteFirst, noteStart, showGuidedResult } from './startReceipts.js';

/**
 * startBuild — shared build-dispatch helper (COMP-COCKPIT-7).
 *
 * Extracted from StartBuildPopover so the Past Builds retry button and the
 * popover share one POST /api/build/start path (wsFetch + withComposeToken).
 *
 * Throws an Error carrying the server `error` text; `err.status` holds the
 * HTTP status so callers can branch (e.g. 409 = build already active for
 * that feature — the conflict model is per-feature, see lib/build.js:916).
 *
 * `featureCode` is optional: mode 'all' sweeps every feature and mode 'new'
 * takes a free-text intent in `description`, so neither carries a code. The
 * key is omitted from the payload when absent. `resume` (PARITY-2) is only
 * sent when true, so existing feature/bug callers post an unchanged body.
 *
 * `features` goes with mode 'all': exactly the list the person was shown.
 *
 * `again` ({flowId, completedAt}) names a past build that runs once more, `expectedFlowId` the one that goes on: the service takes
 * workflow, task and agents from the record of that build, never from this page.
 *
 * @param {{ featureCode?: string, mode?: string, description?: string, resume?: boolean, features?: string[], revisions?: string[], sourceRevision?: string,
 *   again?: {flowId: string, completedAt: string}, expectedFlowId?: string }} args
 * Every start carries a request of its own. When its answer is lost, the start may be running: the error then has `lost`, and
 * startReceipts.js looks up what became of it. A refusal because of an earlier start puts that one in sight.
 *
 * @returns {Promise<object>} what the run says about its end
 */
export async function startBuild({ featureCode, mode = 'feature', description = '', resume = false, retryOf, again, expectedFlowId, features, revisions, sourceRevision }) {
  const payload = { mode, description };
  if (featureCode) payload.featureCode = featureCode;
  if (expectedFlowId) payload.expectedFlowId = expectedFlowId;
  if (retryOf) payload.retryOf = retryOf;
  if (again) payload.again = again;
  if (resume) payload.resume = resume;
  if (features) payload.features = features;
  if (sourceRevision !== undefined) payload.sourceRevision = sourceRevision;
  if (revisions !== undefined) payload.revisions = revisions;
  payload.request = noteStart(payload);
  let res;
  let result;
  try {
    res = await wsFetch('/api/build/start', {
      method: 'POST',
      headers: withComposeToken({ 'Content-Type': 'application/json' }),
      body: JSON.stringify(payload),
    });
    result = await res.json();
  } catch {
    // Without an answer of Compose itself nobody knows whether it started. A refusal below 500 comes before any start.
    if (!res || res.ok || res.status >= 500) throw lostAnswer(payload.request);
  }
  if (['gsd', 'all'].includes(mode) && result?.request === payload.request && result.startResult) {
    showGuidedResult(payload.request, result.startResult);
  } else forgetStart(payload.request);
  if (res.ok) return result ?? {};
  noteFirst(result?.first);
  throw refused(res, result, 'Failed to start build');
}

function lostAnswer(request) {
  answerLost(request);
  const err = new Error('The answer to this start was lost. Compose is looking up what became of it. Nothing was sent again.');
  err.lost = true;
  return err;
}

/** What a retry of a past build would do (`contracts/build-retry-preview.schema.json`). Starts nothing. */
export async function checkRetry({ featureCode, mode = 'feature', retryOf }, { workspaceId, signal } = {}) {
  const query = new URLSearchParams({ featureCode, mode, completedAt: retryOf.completedAt });
  if (retryOf.flowId) query.set('flowId', retryOf.flowId);
  const res = await wsFetch('/api/build/retry-preview?' + query, {
    signal, cache: 'no-store', ...(workspaceId && { headers: { 'X-Compose-Workspace-Id': workspaceId } }),
  });
  if (!res.ok) throw await refusal(res, 'What the retry runs again could not be worked out, nothing was started');
  return res.json();
}

/** What "Run GSD" would start, including its prerequisites and source revision. Throws the service's own words for a code it does not know. */
export async function checkGsd(featureCode) {
  const res = await wsFetch('/api/build/gsd-check?' + new URLSearchParams({ featureCode, evidence: '1' }));
  if (!res.ok) throw await refusal(res, 'The code could not be checked, nothing was started');
  return res.json();
}

/** Preview a feature or fix with its prerequisites and source revision, or explain the hold. */
export async function checkFeature({ featureCode, mode = 'feature' }) {
  const res = await wsFetch('/api/build/feature-check?' + new URLSearchParams({ featureCode, mode, evidence: '1' }));
  if (!res.ok) throw await refusal(res, 'What would be built could not be read');
  return res.json();
}

/** What "Build all" would build: `{order, leftOut}`. Throws the service's own words when the roadmap cannot be read. */
export async function checkBuildAll() {
  const res = await wsFetch('/api/build/all-check');
  if (!res.ok) throw await refusal(res, 'The list could not be read, nothing was started');
  return res.json();
}

async function refusal(res, fallback) {
  let data = null;
  try { data = await res.json(); } catch { /* non-JSON error body */ }
  return refused(res, data, fallback);
}

function refused(res, data, fallback) {
  const err = new Error((data && data.error) || `${fallback} (HTTP ${res.status})`);
  err.status = res.status;
  if (data?.preview) err.preview = data.preview; // a retry that would now do something else
  return err;
}
