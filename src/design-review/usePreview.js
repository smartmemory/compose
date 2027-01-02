// The line to one previewed page. Everything that comes back is data (lib/design-review/messages.js).
import { useCallback, useEffect, useRef, useState } from 'react';
import { wsFetch } from '../lib/wsFetch.js';
import { newMark } from '../lib/newMark.js';
import { readMessage } from '../../lib/design-review/messages.js';
import { readHeight } from './height.js';

const ROUTE = '/api/design-review';

/** A question to the server about the open project. The answer has to name that project too. */
export async function ask(workspace, path, query) {
  let response;
  try { response = await wsFetch(`${ROUTE}${path}${query ? '?' + new URLSearchParams(query) : ''}`); } catch { throw new Error('Compose does not answer.'); }
  const body = await response.json().catch(() => ({}));
  if (!response.ok || body.workspaceId !== workspace) throw new Error(body.error ?? 'The mockups cannot be read right now.');
  return body;
}

/** The page sits in a frame inside the frame: '' is the page, '0.1' the second page nested in its first one. */
function windowAt(outer, frame) {
  try { return frame.split('.').filter(Boolean).reduce((at, index) => at?.[index], outer?.[0]); } catch { return undefined; }
}
function frameOf(outer, wanted, at = outer?.[0], name = '', depth = 0) {
  if (!at || !wanted) return null;
  if (at === wanted) return name;
  for (let index = 0; depth < 5 && index < Math.min(at.length, 100); index += 1) {
    const found = frameOf(outer, wanted, at[index], name ? `${name}.${index}` : String(index), depth + 1);
    if (found !== null) return found;
  }
  return null;
}

/** Sends a question until the page answers: a nested page can be there later than the first try. Null after the time limit. */
function useAsk(iframe, view, waiting) {
  return useCallback((frame, type, more = {}, ms = 5000) => new Promise((done) => {
    const mark = newMark();
    const send = () => windowAt(iframe.current?.contentWindow, frame)?.postMessage({ compose: 'design-review', view, type, ask: mark, ...more }, '*');
    const end = (answer) => { clearInterval(again); clearTimeout(limit); waiting.current.delete(mark); done(answer); };
    const again = setInterval(send, 250);
    const limit = setTimeout(end, ms, null);
    waiting.current.set(mark, { frame, end });
    send();
  }), [iframe, view, waiting]);
}

/** A new `visit` opens the page afresh. `onMessage` gets what the page says by itself, `onHeight` how high it is. `pageOffer` is there once a page declares its scenes and state. */
export function usePreview({ workspace, mockup, revision, visit, onMessage, onHeight }) {
  const iframe = useRef(null);
  const waiting = useRef(new Map());
  const listener = useRef(onMessage);
  listener.current = onMessage;
  const [shown, setShown] = useState({ view: null, document: null, error: null });
  const [pageOffer, setPageOffer] = useState(null);
  const { view } = shown;
  const question = useAsk(iframe, view, waiting);

  useEffect(() => {
    let current = true;
    setShown({ view: null, document: null, error: null });
    setPageOffer(null);
    ask(workspace, '/page', { mockup, revision }).then((page) => current && setShown({ ...page, error: null }),
      (error) => current && setShown({ view: null, document: null, error: error.message }));
    return () => { current = false; };
  }, [workspace, mockup, revision, visit]);

  useEffect(() => {
    if (!view) return undefined;
    async function hear({ source, data }) {
      const from = { view, frame: frameOf(iframe.current?.contentWindow, source) };
      const height = readHeight(data, from);
      if (height) return onHeight(height);
      const message = readMessage(data, from);
      if (!message) return;
      if (message.type === 'answer') {
        const asked = waiting.current.get(message.ask);
        if (asked?.frame === message.frame) asked.end(message);
        return;
      }
      if (message.type === 'ready') {
        const offer = await question(message.frame, 'state');
        if (offer?.declared) setPageOffer({ frame: message.frame, scenes: offer.scenes, scenesLeft: offer.scenesLeft });
      }
      listener.current?.(message);
    }
    window.addEventListener('message', hear);
    return () => window.removeEventListener('message', hear);
  }, [view, question, onHeight]);

  const focus = useCallback(() => windowAt(iframe.current?.contentWindow, '')?.focus(), []);
  return { iframe, focus, document: shown.document, error: shown.error, view, pageOffer, question };
}
