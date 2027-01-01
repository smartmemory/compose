// Flow 112, builds on a phone: Builds, the current build or a past one, its detail and steps, or the start sheet.
// The phone is paired with a code. It starts a build for real, with a stand-in agent, follows it, and stops one for real.
import { test, expect } from '@playwright/test';
import { shot } from './v21-proof.mjs';
import { pipeline, startWorld } from './v21-proof-agent.mjs';

test.skip(process.env.COMPOSE_PACKAGED_UI !== '1', 'needs the built page');
test.setTimeout(90000);
test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });

const PROJECT = {
  'pipelines/build.stratum.yaml': pipeline('build', ['description', 'featureCode', 'implementer_agent', 'reviewer_agent']),
  'docs/features/TEST-NEW/description.md': '# TEST-NEW: export header\n\nThe file needs a header row.\n',
};
const gone = pid => { try { process.kill(pid, 0); return false; } catch { return true; } };

/** A paired phone on Builds. */
async function phone(page, body) {
  const w = await startWorld('test-v21-proof-112', PROJECT);
  try {
    page.setDefaultTimeout(10000);
    const header = { ['x-compose-' + 'token']: process.env['COMPOSE_API_' + 'TOKEN'] };
    const { code } = await (await fetch(w.base + '/api/auth/pair/init', { method: 'POST', headers: header })).json();
    await page.goto(w.base + '/m/pair?code=' + encodeURIComponent(code));
    await page.getByTestId('mobile-pair-submit-btn').tap();
    await expect(page).toHaveURL(/\/m\/agents/, { timeout: 20000 });
    const tab = page.getByTestId('mobile-tab-builds'), card = tab.getByTestId('mobile-build-card'), detail = page.getByTestId('mobile-build-detail');
    const builds = async () => { await page.goto(w.base + '/m'); await page.getByTestId('mobile-nav-builds').tap(); await expect(tab).toBeVisible({ timeout: 30000 }); };
    const review = async () => {
      await tab.getByTestId('mobile-build-start').or(tab.getByTestId('mobile-build-start-secondary')).first().tap();
      await page.getByTestId('mobile-build-feature-input').fill('TEST-NEW');
      await page.getByTestId('mobile-build-description').fill('Add the export header');
      await page.getByTestId('mobile-build-submit').tap();
      const question = page.getByRole('dialog').last();
      await expect(question).toContainText('Start TEST-NEW?');
      return question;
    };
    const start = async () => {
      await (await review()).getByRole('button', { name: 'Confirm start' }).tap();
      await expect.poll(() => w.agents().length, { timeout: 30000 }).toBe(1);
      await builds();
      await expect(card).toContainText('TEST-NEW', { timeout: 30000 });
    };
    await builds();
    await body({ w, tab, card, detail, builds, review, start });
  } finally { await w.stop(); }
}

test('a build is started, followed step by step and found again when it is over', async ({ page }) => {
  await phone(page, async ({ w, tab, card, detail, builds, review, start }) => {
    const question = await review();
    await shot(page, '1-question');
    await question.getByRole('button', { name: 'Cancel' }).tap();
    expect([w.json('active-build.json'), w.agents()]).toEqual([null, []]);
    await builds();
    await start();
    await shot(page, '2-running');
    expect(w.json('active-build.json')).toMatchObject({ featureCode: 'TEST-NEW', status: 'running', currentStepId: 'work' });
    await card.getByText('TEST-NEW').tap();
    await expect(detail).toContainText('work');
    await shot(page, '3-steps');
    w.finish();
    await expect.poll(() => w.lines('build-history.jsonl').map(b => [b.featureCode, b.status]), { timeout: 40000 }).toEqual([['TEST-NEW', 'complete']]);
    await expect(detail.locator('.m-status-pill')).not.toHaveText('running', { timeout: 20000 });
    await expect(detail.getByTestId('mobile-build-detail-abort')).toHaveCount(0);
    await shot(page, '4-finished');
    await builds();
    await expect(tab.getByTestId('mobile-build-history-0')).toContainText('TEST-NEW', { timeout: 20000 });
    await tab.getByTestId('mobile-build-history-0').tap();
    await expect(tab).toContainText('No test ran in this build.');
    await expect(tab).toContainText('This build made no commit.');
    await expect(tab.getByTestId('mobile-build-start')).toBeVisible();
    await shot(page, '5-history');
  });
});

test('a build is stopped after a question: its agent is gone, and the phone and the record say so', async ({ page }) => {
  await phone(page, async ({ w, tab, card, builds, start }) => {
    await start();
    const [agent] = w.agents();
    await card.getByTestId('mobile-build-abort').tap();
    await expect(page.getByRole('dialog').last()).toContainText('Stop the build of TEST-NEW?');
    await page.waitForTimeout(400); // the question fades in
    await shot(page, '6-stop-question');
    await page.getByTestId('dialog-cancel').tap();
    await expect(page.getByTestId('dialog-confirm')).toHaveCount(0);
    expect([w.json('active-build.json').status, gone(agent)]).toEqual(['running', false]);
    await card.getByTestId('mobile-build-abort').tap();
    await page.getByTestId('dialog-confirm').tap();
    await expect.poll(() => gone(agent), { timeout: 30000 }).toBe(true);
    await expect.poll(() => w.json('active-build.json').status, { timeout: 30000 }).toBe('aborted');
    await expect(tab).toContainText('Last build: TEST-NEW (aborted)');
    // The receipt is read again every five seconds: by itself it must stop saying that the build runs.
    await expect(tab).toContainText('It was stopped.', { timeout: 8000 });
    await expect(tab).not.toContainText('It is running.');
    await shot(page, '7-stopped');
    await builds();
    await expect(tab.getByTestId('mobile-build-history-0')).toContainText('TEST-NEW', { timeout: 20000 });
    await expect(tab.getByTestId('mobile-build-history-0')).toContainText('aborted');
    await expect(tab).toContainText('It was stopped.');
    expect(w.lines('build-history.jsonl').map(b => [b.featureCode, b.status])).toEqual([['TEST-NEW', 'aborted']]);
    await shot(page, '8-stopped-reload');
  });
});

test('the open build page stays and says the connection is lost', async ({ page }) => {
  await phone(page, async ({ w, card, detail, start }) => {
    await start();
    await card.getByText('TEST-NEW').tap();
    await expect(detail).toBeVisible();
    await page.context().setOffline(true);
    await expect(detail).toContainText('Connection lost.', { timeout: 20000 });
    await expect(detail).toContainText('Last reading: running');
    await expect(detail.getByTestId('mobile-build-detail-abort')).toBeDisabled();
    await shot(page, '9-offline');
    await page.context().setOffline(false);
    await expect(detail).not.toContainText('Connection lost.', { timeout: 30000 });
    await expect(detail.getByTestId('mobile-build-detail-abort')).toBeEnabled();
    expect(w.json('active-build.json').status).toBe('running');
  });
});

test('the page of a finished build and History give it the same outcome', async ({ page }) => {
  await phone(page, async ({ w, tab, card, detail, builds, start }) => {
    await start();
    await card.getByText('TEST-NEW').tap();
    w.finish();
    const pill = detail.locator('.m-status-pill');
    await expect(pill).not.toHaveText('running', { timeout: 40000 });
    const own = (await pill.innerText()).toLowerCase();
    await shot(page, '10-outcome-page');
    await builds();
    const row = tab.getByTestId('mobile-build-history-0').locator('.m-status-pill');
    await expect(row).toBeVisible({ timeout: 20000 });
    await shot(page, '11-outcome-history');
    expect(own, 'the page of the build').toBe((await row.innerText()).toLowerCase());
  });
});

test('the copy line of a running build can be read', async ({ page }) => {
  await phone(page, async ({ card, detail, start }) => {
    await start();
    await card.getByText('TEST-NEW').tap();
    const badge = detail.getByText('Building', { exact: true });
    await expect(badge).toBeVisible({ timeout: 20000 });
    await shot(page, '12-badge');
    const box = await badge.boundingBox();
    expect(box.width, JSON.stringify(box)).toBeGreaterThan(box.height);
  });
});
