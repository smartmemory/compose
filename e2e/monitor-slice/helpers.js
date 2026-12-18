// COMP-MONITOR-SLICE-EXP-1 E0: shared helpers. Expectations are recomputed from the pristine seed fixtures, never read
// from the screen and never copied from what main happens to show (data-truth.md says how to recompute each by hand).
import { expect } from '@playwright/test';
import { bodies, load } from './seed-server.mjs';

export const SEED = () => process.env.MONITOR_SEED_URL;
export const COCKPIT = () => process.env.MONITOR_COCKPIT_URL;
export const efforts = load('efforts.json');
export const fleet = load('fleet.json');

/** UTC "HH:MM" of an ISO or epoch-ms stamp (the specs run with timezoneId UTC). */
export const hhmm = (v) => new Date(v).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit', timeZone: 'UTC' });

// ---- Recomputed expectations (data-truth.md section 1) -----------------------------------------------------------
const all = efforts.efforts;
const pieces = all.flatMap((e) => e.pieces.map((p) => ({ ...p, effort: e })));
export const want = {
  asks: efforts.waiting.length,
  heldEfforts: all.filter((e) => e.state === 'held'),
  heldSteps: pieces.filter((p) => p.state === 'held'),
  activeSeats: efforts.seats.bars.filter((b) => b.status !== 'retired'),
  slots: fleet.sources.stratum.value,
  busy: fleet.sources.sm_status.value.sessions.value.filter((s) => s.busy).length,
  jobs: fleet.sources.sm_status.value.jobs.value.length,
  queue: fleet.sources.cadence.value.ready,
  launchable: fleet.sources.cadence.value.readiness.launchable,
  blocked: fleet.sources.cadence.value.ready.filter((q) => q.decision === 'blocked'),
};
/** The binding limit: the smallest remaining window among active seats that print one. */
want.limit = want.activeSeats
  .flatMap((b) => [['5h', b.fiveH], ['7d', b.sevenD]].map(([w, x]) => ({ seat: b.id, window: w, left: x.left })))
  .filter((x) => typeof x.left === 'number')
  .sort((a, b) => a.left - b.left)[0];

// ---- Driving the app -------------------------------------------------------------------------------------------
export async function seed(name) {
  const r = await fetch(SEED() + '/__seed/scenario', { method: 'POST', body: JSON.stringify({ name }) });
  if (!r.ok) throw new Error('seed scenario ' + name + ': HTTP ' + r.status);
}
export const main = (page) => page.locator('[data-testid^=first-screen] main');
export const text = async (loc) => (await loc.innerText()).replace(/\s+/g, ' ').trim();

/** Open the Overview on a page (home|work|plan|capacity|queue|review) under a seed scenario. */
export async function visit(page, tab = 'home', scenario = 'ok') {
  await seed(scenario);
  await page.goto(COCKPIT() + '/?view=first' + (tab === 'home' ? '' : '&tab=' + tab));
  await page.waitForSelector('[data-testid^=first-screen]');
  if (scenario === 'ok' || scenario === 'empty' || scenario === 'stale') await expect(main(page)).not.toHaveClass(/loading/);
  else await page.waitForTimeout(2500); // denied and offline never fill: give the first read time to fail and be reported
}
/** A good reading first, then the source goes away and the user presses Refresh: the kept reading must say it is kept. */
export async function keptThenLost(page, tab = 'home', lost = 'offline') {
  await visit(page, tab, 'ok');
  await seed(lost);
  await page.getByRole('button', { name: /refresh/i }).first().click();
  await page.waitForTimeout(2500);
}
export const NO_FIGURES = /\b[1-9]\d* (held|launchable|blocked|awaiting|steps?|efforts?|jobs?)\b/i;
export const UNAVAILABLE = /unavailable|unknown|could not|cannot|can't|couldn't|not available|no reading/i;
export const DENIED = /not open to you|denied|forbidden|permission|not allowed|no access|access/i;
export const KEPT = /last known|showing the reading from|kept|stale|older reading/i;

/** Which sources the seed marks, for the state checks that name them. */
export { bodies };
