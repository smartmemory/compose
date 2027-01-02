/**
 * preview.js: the document that shows a mockup without letting it out (COMP-DESIGN-STUDIO-LITE).
 *
 * The page sits in a frame inside a frame. The outer one holds the policy and no script: only the page around a frame can
 * forbid that frame to go somewhere else, and Compose's own page has no such policy. Both frames are sandboxed without
 * allow-same-origin, so the mockup has no address, no storage and no way to read Compose.
 */
import { readFileSync } from 'node:fs';
import { randomUUID } from 'node:crypto';

export const POLICY = ["default-src 'none'", "script-src 'unsafe-inline' 'unsafe-eval'", "style-src 'unsafe-inline'", 'img-src data: blob:',
  'font-src data:', 'media-src data: blob:', "connect-src 'none'", "frame-src 'none'", "form-action 'none'", "base-uri 'none'"].join('; ');
export const SANDBOX = 'allow-scripts';

const BRIDGE = readFileSync(new URL('./bridge.js', import.meta.url), 'utf-8');
const attribute = (text) => text.replaceAll('&', '&amp;').replaceAll('"', '&quot;');

/** The page with the bridge as its first script. What was stored stays as it is. The bridge cannot see into a shadow root that
 * comes ready-made in the text, so those are not built. */
function withBridge(html, view) {
  const doctype = /^\uFEFF?\s*<!doctype[^>]*>/i.exec(html)?.[0] ?? '';
  return `${doctype}<script>const VIEW = ${JSON.stringify(view)};\n${BRIDGE}</script>${html.slice(doctype.length).replace(/shadowrootmode/gi, 'data-$&')}`;
}

/** `view` names this one preview of this one revision: an answer with another name belongs to another preview. */
export function previewOf(html, revision) {
  const view = `${revision}:${randomUUID()}`;
  const document = `<!doctype html><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="${POLICY}">`
    + '<style>html,body,iframe{display:block;margin:0;border:0;width:100%;height:100%}</style>'
    + `<iframe title="Mockup" sandbox="${SANDBOX}" srcdoc="${attribute(withBridge(html, view))}"></iframe>`;
  return { view, document };
}
