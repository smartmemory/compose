# Monitor implementation checks

[Plan](plan.md) · [Design](design.md)

The existing local Monitor route now starts with the product overview when it has a queue reading. Explicit activity links go to the original analysis. Activity below the cards keeps independent filters. The overview never widens the workspace lane selection.

- 48 Node checks passed across monitor, unit index, overview model and source scope.
- 14 UI checks passed across monitor products and overview header, host and workspace.
- Vite production build passed with bundle size warnings.
- Chromium at 1280 × 720 showed all three first pages above the fold. Checked product and state continuity, fullscreen, day and record evidence, Escape and reload of a filtered record link. Checked narrower reflow at 760 pixels. Read-only browser session, no approval or queue writes.

The grouping uses unambiguous roadmap links and recorded product labels. For legacy SmartMemory and Forge work, known work ID prefixes suggest display groups. Unassigned covers unresolved work. The project registry can group records under the broader product. The queue does not consistently carry target releases or model names. Missing values stay unknown. Product group suggestions do not modify project membership.

Trace 28f3af13-14af-4724-a305-b9c68a79ca7d completed scope, implementation and review.

## Filter continuity

Changing duration used to erase the layout and product filters. The reverse transition also dropped activity criteria. The two sets of filters now share a workspace-scoped URL and retain independent periods. Reset in Workspace activity clears only its own selection. Links created before Portfolio still open Activity.

Verified in local Chromium at 1280 × 720. With SmartMemory and review selected in Command center, 14 → 7 → 1 day kept the duration control at the same viewport position. Also checked switching layouts, resetting, reloading and opening an older activity link. Covered by test/ui/monitor-products.test.jsx.

## Grouping and refresh

The existing roadmap reading now supplies the portfolio directory. Monitor resolves IDs, unique display labels and qualified feature aliases. Ambiguous evidence stays unassigned. Product filters use stable IDs. The last known workspace reading remains visible with a warning if refresh fails. A selected product awaiting its first reading no longer reports zero records prematurely.

Regressions cover linked and label-only work, a renamed code, conflicting names and aliases, pending reads, failed refresh and loss of a previous reading. The duration and URL checks also passed after this change.
