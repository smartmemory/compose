import { wsFetch } from './wsFetch.js';
import { withComposeToken } from './compose-api.js';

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
 * @param {{ featureCode?: string, mode?: string, description?: string, resume?: boolean, features?: string[] }} args
 * @returns {Promise<Response>} the ok response
 */
export async function startBuild({ featureCode, mode = 'feature', description = '', resume = false, retryOf, expectedFlowId, features }) {
  const payload = { mode, description };
  if (featureCode) payload.featureCode = featureCode;
  if (expectedFlowId) payload.expectedFlowId = expectedFlowId;
  if (retryOf) payload.retryOf = retryOf;
  if (resume) payload.resume = resume;
  if (features) payload.features = features;
  const res = await wsFetch('/api/build/start', {
    method: 'POST',
    headers: withComposeToken({ 'Content-Type': 'application/json' }),
    body: JSON.stringify(payload),
  });
  if (!res.ok) throw await refusal(res, 'Failed to start build');
  return res;
}

/** What a retry of a past build would do (`contracts/build-retry-preview.schema.json`). Starts nothing. */
export async function checkRetry({ featureCode, mode = 'feature', retryOf }) {
  const query = new URLSearchParams({ featureCode, mode, completedAt: retryOf.completedAt });
  if (retryOf.flowId) query.set('flowId', retryOf.flowId);
  const res = await wsFetch('/api/build/retry-preview?' + query);
  if (!res.ok) throw await refusal(res, 'What the retry runs again could not be worked out, nothing was started');
  return res.json();
}

/** What "Run GSD" would start: `{featureCode, title}`. Throws the service's own words for a code it does not know. */
export async function checkGsd(featureCode) {
  const res = await wsFetch('/api/build/gsd-check?featureCode=' + encodeURIComponent(featureCode));
  if (!res.ok) throw await refusal(res, 'The code could not be checked, nothing was started');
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
  const err = new Error((data && data.error) || `${fallback} (HTTP ${res.status})`);
  err.status = res.status;
  if (data?.preview) err.preview = data.preview; // a retry that would now do something else
  return err;
}
