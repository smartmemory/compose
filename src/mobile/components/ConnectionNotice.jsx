import React, { useEffect, useState } from 'react';

const TICK_MS = 5000;

function age(ms) {
  if (ms < 60_000) return 'less than a minute ago';
  const [count, unit] = ms < 3_600_000 ? [Math.floor(ms / 60_000), 'minute']
    : ms < 86_400_000 ? [Math.floor(ms / 3_600_000), 'hour'] : [Math.floor(ms / 86_400_000), 'day'];
  return `${count} ${unit}${count === 1 ? '' : 's'} ago`;
}

/** The connection is lost: how old is what the screen shows, and what happens next. `asOf` null means nothing was read yet. */
export default function ConnectionNotice({ asOf }) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    setNow(Date.now());
    const timer = setInterval(() => setNow(Date.now()), TICK_MS);
    return () => clearInterval(timer);
  }, [asOf]);
  return (
    <div role="status" className="m-connection-notice" data-testid="mobile-connection-lost">
      {asOf
        ? `Connection lost. What you see was read ${age(Math.max(0, now - asOf))}. It refreshes by itself when the connection is back.`
        : 'Connection lost. Nothing was read yet. It loads by itself when the connection is back.'}
    </div>
  );
}
