import { useEffect } from 'react';
import { useVisit } from '../../cockpit/what/useVisit.js';
import { refreshUnitIndex } from '../../../lib/useUnitIndex.js';

// The unit index is the shared ops feed. Hold one departure mark for
// both layouts and the open drawer until the next visit begins.
export function useDayVisit(project) {
  const visit = useVisit(project, { again: true });
  const { after } = visit;
  useEffect(() => {
    if (after !== null) refreshUnitIndex(after);
  }, [after]);
  return visit;
}
