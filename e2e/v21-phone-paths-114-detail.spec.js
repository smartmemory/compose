// V2.1 flow 114, one step on its own: an agent stopped from its open details page must read as stopped there.
import { test, expect } from '@playwright/test';
import { spawn } from 'node:child_process';
import { PHONE, world, shot, note, pairPhone, watch, readJson, writeFileSync, join } from '../test/helpers/v21-phone-paths.js';
import { identifyProcess } from '../server/port-owner.js';

test.use({ channel: 'chrome', headless: true, ...PHONE });
const F = '114';

test('stop from the details page: the page shows the agent as stopped', async ({ page }) => {
  const own = spawn('sleep', ['600'], { stdio: 'ignore' });
  let w;
  try {
    w = await world(F, sb => writeFileSync(join(sb.ws, '.compose/data/agents.json'), JSON.stringify([{ agentId: 'test-agent-own', attemptId: 'attempt-own',
      parentSessionId: null, agentType: 'compose-explorer', prompt: 'Look at the export header', status: 'running', startedAt: new Date().toISOString(),
      completedAt: null, exitCode: null, pid: own.pid, pidStartId: identifyProcess(own.pid)?.startId }])), { phoneAccess: true });
    page.setDefaultTimeout(15_000);
    await pairPhone(page, w);
    const seen = watch(page);
    await page.getByTestId('mobile-nav-agents').tap();
    await page.getByTestId('mobile-agent-card-test-agent-own').tap();
    const detail = page.getByTestId('mobile-agent-detail');
    await page.waitForTimeout(1500);
    await detail.getByTestId('mobile-agent-detail-kill').tap();
    await expect.poll(() => own.signalCode, { timeout: 20_000 }).not.toBeNull();
    await expect.poll(() => readJson(w.data('agents.json'), [])[0].status, { timeout: 20_000 }).toBe('killed');
    await page.waitForTimeout(8000);
    await shot(page, F, '11-detail-after-kill');
    note(F, 'detail 8s after the record says killed', (await detail.innerText()).replace(/\n/g, ' | '), 'kill enabled=' + await detail.getByTestId('mobile-agent-detail-kill').isEnabled(), 'writes', seen.writes);
    await expect(detail, 'the open details page of an agent that was just stopped').toContainText(/killed|stopped|ended/i, { timeout: 2000 });
  } finally { own.kill(); await w?.stop(); }
});
