/** EffortsContext.js — COMP-EFFORTS-UNFOLD-1: what every shared piece reads from FirstScreen (change marks, the day-chart jump). */
import { createContext, useContext } from 'react';

export const EffortsContext = createContext({ changed: new Set(), version: 0, openRoom: null });
export const useEffortsContext = () => useContext(EffortsContext);

/** The version a line's rewrite animation is keyed on: 0 when the line did not change in the last payload. */
export const changeIdOf = (ctx, key) => (ctx.changed?.has(key) ? ctx.version : 0);
