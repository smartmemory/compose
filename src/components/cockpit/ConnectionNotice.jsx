/**
 * ConnectionNotice: while the page has no connection to Compose it says so above every page, and that what is shown may be old.
 * A short break (a restart of the server, the first moment of a load) says nothing.
 */
import React, { useEffect, useState } from 'react';

export const SAY_AFTER_MS = 5_000;

export default function ConnectionNotice({ connected }) {
  const [away, setAway] = useState(false);
  useEffect(() => {
    if (connected) { setAway(false); return undefined; }
    const timer = setTimeout(() => setAway(true), SAY_AFTER_MS);
    return () => clearTimeout(timer);
  }, [connected]);
  if (connected || !away) return null;
  return (
    <div role="status" data-testid="not-connected"
      className="border-b border-border bg-muted px-4 py-2 text-sm text-foreground">
      Not connected to Compose. What you see may be old. The page reads everything again by itself when the connection is back.
    </div>
  );
}
