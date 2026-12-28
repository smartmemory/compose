import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';

/**
 * usePagePlace — a page that stands in place of the Process page (COMP-V2-ACCEPTANCE-FIXES-1, row 064; taken out of
 * LaneLessons for COMP-ROOM-LEARNING). The place is in the address, so the browser's Back and a copied link work, and the
 * Process page is found again as it was left.
 *
 * `view` is the Process page's scroll container. `kind` is a constant: `read(search)` gives the place or null,
 * `address(search, place)` the search with it, `same(a, b)` compares two, `opener(view, was)` finds what was pressed.
 */
export function usePagePlace(view, kind) {
  const [place, setPlace] = useState(() => kind.read(window.location.search));
  const left = useRef(null); // where the reader was; `pushed`: whether the entry behind this one is that page
  const last = useRef(place);
  useEffect(() => {
    const onPop = () => setPlace((was) => {
      const now = kind.read(window.location.search);
      return kind.same(now, was) ? was : now;
    });
    window.addEventListener('popstate', onPop);
    return () => window.removeEventListener('popstate', onPop);
  }, [kind]);
  useLayoutEffect(() => {
    const was = last.current;
    last.current = place;
    if (place || !was) return;
    if (!view.current) return;
    if (left.current) view.current.scrollTop = left.current.scroll;
    kind.opener(view.current, was)?.focus({ preventScroll: !!left.current });
  }, [place, view, kind]);
  const go = useCallback((next) => {
    left.current = { scroll: view.current?.scrollTop ?? 0, pushed: true };
    window.history.pushState(window.history.state, '', window.location.pathname + kind.address(window.location.search, next));
    setPlace(next);
  }, [view, kind]);
  const back = useCallback(() => {
    if (left.current?.pushed) { window.history.back(); return; }
    // Opened from a link: the entry behind this one is somebody else's page.
    window.history.replaceState(window.history.state, '', window.location.pathname + kind.address(window.location.search, null));
    setPlace(null);
  }, [kind]);
  return { place, go, back };
}
