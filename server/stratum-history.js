/** Keep the embedded run's workflow on the same display policy as its steps.
 * Stratum UI 2.0.0 returns the original spec from its read-only handler.
 * Neither the execution file nor a deliberate Open in the editor goes through this view.
 */
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { resolveStratumUiDir } from '../lib/stratum-ui-link.js';

async function filterFor(uiDir = resolveStratumUiDir()) {
  const projection = await import(pathToFileURL(join(uiDir, 'server', 'project.mjs')).href);
  return projection.hideSecrets;
}

export async function sendWorkflowHistory(res, spec, uiDir) {
  try {
    const visible = (await filterFor(uiDir))(spec);
    const masked = JSON.stringify(visible) !== JSON.stringify(spec);
    return res.set('Cache-Control', 'no-store').set('X-Compose-History', masked ? 'masked' : 'checked').json(visible);
  } catch {
    // Do not send the input or its parse errors when the projection is unavailable.
    return res.status(503).json({ error: { code: 'HISTORY_UNAVAILABLE', message: 'This workflow cannot be displayed safely.' } });
  }
}

// Match the mounted package's segments, including its URL decoding and optional trailing slash.
export function isRunWorkflow(req) {
  if (req.method !== 'GET') return false;
  try {
    const parts = new URL(req.url, 'http://local').pathname.split('/').filter(Boolean).map(decodeURIComponent);
    return parts.length === 4 && parts[1] === 'runs' && parts[3] === 'spec';
  } catch { return false; } // The handler rejects malformed URLs.
}

// The pinned handler answers this one route with writeHead and end. Let it own
// the host, file and run checks. Only the projection may send a successful body.
export async function runWorkflow(handler, req, res, uiDir) {
  let status, body;
  await handler(req, { writeHead(code) { status = code; }, end(text) { body = text; } });
  res.set('Cache-Control', 'no-store');
  if (status >= 400) return res.status(status).type('json').end(body);
  try {
    if (status === 200) return sendWorkflowHistory(res, JSON.parse(body), uiDir);
  } catch { /* A broken response is not a usable document. */ }
  return res.status(502).json({ error: { code: 'HISTORY_UNAVAILABLE', message: 'This workflow could not be read.' } });
}

// A pasted or downloaded copy has no browser state. Check inside the writer's
// lock even for an old client. Do not prohibit existing literal placeholders.
export async function replacesPrivateValues(spec, original) {
  const text = JSON.stringify(spec);
  if (!text.includes('[hidden]')) return false;
  const hide = await filterFor();
  const before = JSON.stringify(original);
  if (JSON.stringify(hide(original)) === before) return false;
  function addsPlaceholder(after, previous) {
    if (typeof after === 'string') return after.includes('[hidden]') && after !== previous;
    return after && typeof after === 'object' && Object.entries(after).some(([key, value]) => addsPlaceholder(value, previous?.[key]));
  }
  return addsPlaceholder(spec, original);
}
