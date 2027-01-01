// Where a person is in the mockups, kept in the address: a link names the project too, so it never opens another one's library.
// `visit` is new each time a person opens a state, also the same one again. It stands in the entry of the browser's history, so
// Back to an earlier visit is a visit too, and a comparison opened on the way is not.
import { useCallback, useEffect, useState } from 'react';

const KEYS = { project: 'dr_project', feature: 'dr_feature', mockup: 'dr_mockup', revision: 'dr_revision', other: 'dr_compare', at: 'dr_at' };

const read = () => {
  const params = new URLSearchParams(window.location.search);
  return { ...Object.fromEntries(Object.entries(KEYS).map(([name, key]) => [name, params.get(key)])), visit: window.history.state?.drVisit ?? null };
};

export function linkTo(place) {
  const params = new URLSearchParams(window.location.search);
  params.set('view', 'design-review');
  for (const [name, key] of Object.entries(KEYS)) { if (place[name]) params.set(key, place[name]); else params.delete(key); }
  return `${window.location.pathname}?${params}`;
}

export function usePlace(project) {
  const [place, setPlace] = useState(read);
  useEffect(() => {
    const moved = () => setPlace(read());
    window.addEventListener('popstate', moved);
    return () => window.removeEventListener('popstate', moved);
  }, []);
  const go = useCallback((next) => {
    window.history.pushState({ ...window.history.state, drVisit: next.visit ?? null }, '', linkTo({ project, ...next }));
    setPlace(read());
  }, [project]);
  return [place, go];
}
