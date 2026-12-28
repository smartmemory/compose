/**
 * navigation.jsx — COMP-COCKPIT-8 cross-view navigation context.
 *
 * App.jsx provides the value: { openItem, openGate, openView, openFeature, ... }.
 * COMP-UI-GATES-IN-DRAWER-1: also `resolveGate(id, outcome, comment)` and `gateOf(id)`, so the alert drawer resolves a
 * Compose gate without importing the vision store (the notify modules stay store-free).
 * Consumers (EntityLink and friends) read it via useNavigation(); the hook
 * returns null when no provider is mounted (tests, mobile shell) so callers
 * can degrade to plain text instead of crashing.
 */
import { createContext, useContext } from 'react';

export const NavigationContext = createContext(null);

export function useNavigation() {
  return useContext(NavigationContext);
}
