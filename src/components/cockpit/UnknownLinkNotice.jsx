/**
 * UnknownLinkNotice: a link that names a page Compose does not have says so once, above the page shown in its place.
 * Read when the app loads, before the address is rewritten. It goes away by Dismiss or by going to another page.
 */
import React, { useRef, useState } from 'react';
import { isViewKey, canonicalView } from '../../../lib/view-keys.js';

/** @returns {boolean} does this address name a page that does not exist? */
export function namesUnknownPage(search) {
  const asked = new URLSearchParams(search).get('view');
  return !!asked && !isViewKey(canonicalView(asked));
}

export default function UnknownLinkNotice({ activeView }) {
  const [shown, setShown] = useState(() => namesUnknownPage(window.location.search));
  const landed = useRef(activeView);
  if (!shown || activeView !== landed.current) return null;
  return (
    <div role="status" data-testid="unknown-link"
      className="flex flex-wrap items-center gap-2 border-b border-border bg-muted px-4 py-2 text-sm text-foreground">
      <span>The link names a page Compose does not have. This page is shown in its place.</span>
      <button type="button" className="rounded border border-border px-2 py-0.5" onClick={() => setShown(false)}>Dismiss</button>
    </div>
  );
}
