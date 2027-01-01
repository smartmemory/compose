// Map, Graph and List can all host the same reader. Report the screen it
// rendered, including restored visits, instead of guessing from the entry URL.
import { createContext, useContext, useLayoutEffect, useRef } from 'react';

export const ReaderPlace = createContext(null);

const primary = { 'roadmap-map': 'overview', graph: 'dependencies', tree: 'list' };

export function useReaderPlace(entry, tab, label, navigate) {
  const report = useContext(ReaderPlace);
  const go = useRef(navigate);
  useLayoutEffect(() => { go.current = navigate; });
  useLayoutEffect(() => {
    if (!report) return;
    const view = Object.keys(primary).find(key => primary[key] === tab);
    report({
      entry, tab, label, view,
      // Picking the entry a second time would otherwise be a no-op in App.
      openEntry: () => go.current(primary[entry]),
    });
    return () => report(null);
  }, [report, entry, tab, label]);
}
