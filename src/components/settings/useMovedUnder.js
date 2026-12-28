import { useRef } from 'react';

/**
 * Which of the values being changed here were changed elsewhere since (A11-Na). `paths`: what is being changed, `now(path)`: what
 * is in effect. Each value is remembered from when its change began, so a save of another window is noticed under an open form.
 */
export default function useMovedUnder(paths, now) {
  const seen = useRef(new Map());
  for (const path of seen.current.keys()) if (!paths.includes(path)) seen.current.delete(path);
  for (const path of paths) if (!seen.current.has(path)) seen.current.set(path, now(path));
  return paths.filter((path) => seen.current.get(path) !== now(path));
}
