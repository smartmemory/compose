// Where a person is in the mockups, kept in the address: a link names the project too, so it never opens another one's library.
// `visit` is new each time a person opens a state, also the same one again. It stands in the entry of the browser's history, so
// Back to an earlier visit is a visit too, and a comparison opened on the way is not.
import { useCallback, useEffect, useRef, useState } from 'react';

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

/** `free()` says whether the page may go elsewhere. Back and Forward have moved already when this hears of it, so it goes back to where the person was. */
export function usePlace(project, free) {
  const [place, setPlace] = useState(read);
  const here = useRef(place);
  here.current = place;
  const go = useCallback((next) => {
    window.history.pushState({ ...window.history.state, drVisit: next.visit ?? null }, '', linkTo({ project, ...next }));
    setPlace(read());
  }, [project]);
  useEffect(() => {
    const moved = () => {
      const next = read();
      const inside = new URLSearchParams(window.location.search).get('view') === 'design-review'; // another room is not this page's to stop
      if (inside && JSON.stringify(next) !== JSON.stringify(here.current) && !free()) go(here.current);
      else setPlace(next);
    };
    window.addEventListener('popstate', moved);
    return () => window.removeEventListener('popstate', moved);
  }, [go, free]);
  return [place, go];
}
