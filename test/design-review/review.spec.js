// A small made-up mockup walked as a person does: the preview stays closed, and a note leads back to its exact state after a
// restart and after the project moved on.
import { createServer } from 'node:http';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test } from '@playwright/test';
import { makeSandbox, startServer, stopAll } from '../../scripts/flows/flow-env.mjs';

/** A mockup that tells Compose its state. `tab` is never told back, so one part of it cannot be restored. */
const offers = (name) => `<!doctype html><title>${name}</title><main><h1>${name}</h1>
  <label>Filter <input id="filter" value=""></label><button id="pick">Select row 3</button><button id="close">Close task</button><p id="row">nothing</p><p id="tab">closed</p></main>
  <script>
    const now = { scene: 'late', project: 'Made up', release: 'R1', filters: { text: '' }, selected: null, inspector: null };
    const draw = () => { filter.value = now.filters.text; row.textContent = now.selected ?? 'nothing'; tab.textContent = now.inspector ?? 'closed'; };
    filter.oninput = () => { now.filters = { text: filter.value }; };
    pick.onclick = () => { now.selected = 'row 3'; now.inspector = 'Evidence'; now.scene = 'early'; draw(); };
    document.getElementById('close').onclick = () => { now.selected = null; now.inspector = null; draw(); };
    composeReview.declare({ scenes: [{ id: 'early', label: 'Worker back', kind: 'reading', time: '1 January 2027, 23:13 SGT' }, { id: 'late', label: 'Ready', kind: 'example' }],
      read: () => now, restore: (state) => { Object.assign(now, { scene: state.scene ?? now.scene, filters: state.filters ?? now.filters, selected: state.selected ?? now.selected }); draw(); } });
  </script>`;

/** A page that wants out in every way it can. */
const escapes = (address) => `<!doctype html><body><button id="go">Approve</button><a id="link" href="${address}/link">away</a><form action="${address}/form"><button>send</button></form><script>
  const tell = (what) => { document.body.dataset[what] = 'refused'; };
  fetch('${address}/fetch').catch(() => tell('fetch')); new Image().src = '${address}/image';
  try { localStorage.length; } catch { tell('storage'); }
  try { top.document.title; } catch { tell('top'); }
  try { top.location.href = '${address}/top'; } catch { tell('navigate'); }
  if (!window.open('${address}/popup')) tell('popup');
  if (!window.RTCPeerConnection) tell('calls');
  for (const type of ['picked', 'answer', 'ready']) top.postMessage({ compose: 'design-review', view: 'guessed', type, element: { path: 'p', label: 'forged', tag: 'p' } }, '*');
  top.postMessage({ type: 'approve' }, '*');
  link.click(); document.forms[0].requestSubmit(); go.onclick = () => { location.href = '${address}/self'; };
</script>`;

async function bring(page, { title, html, submit = 'Save mockup', open = 'Add a mockup' }) {
  await page.getByRole('button', { name: open }).click();
  await page.getByLabel('One HTML file').setInputFiles({ name: 'mockup.html', mimeType: 'text/html', buffer: Buffer.from(html) });
  if (title) await page.getByLabel('Name of the mockup').fill(title);
  await page.getByRole('button', { name: submit }).click();
  await expect(page.getByRole('button', { name: submit })).toHaveCount(0);
}

test('a note leads back to its state after a restart, and a mockup cannot reach Compose or the network', async ({ page }) => {
  const reached = [];
  const outside = createServer((request, response) => { reached.push(request.url); response.end(); });
  await new Promise((done) => outside.listen(0, '127.0.0.1', done));
  const sandbox = makeSandbox('mockups');
  let ui;
  try {
    mkdirSync(join(sandbox.ws, 'docs/features/MOCK-1'), { recursive: true });
    ui = await startServer(sandbox);
    const written = [];
    page.on('request', (request) => { if (request.method() !== 'GET') written.push(new URL(request.url()).pathname); });
    const shown = (number) => page.getByRole('region', { name: `Revision ${number}` }).frameLocator('iframe').frameLocator('iframe');

    await page.goto(`${ui.base}/?view=design-review`);
    await page.getByLabel('Feature', { exact: true }).fill('MOCK-1');
    await page.getByRole('button', { name: 'Open its mockups' }).click();
    await bring(page, { title: 'Releases', html: offers('First') });
    await expect(page.locator('[data-example]')).toBeVisible();

    await shown(1).getByLabel('Filter').fill('late work');
    await shown(1).getByRole('button', { name: 'Select row 3' }).click();
    await expect(page.locator('[data-example]')).toHaveCount(0);
    // With the keyboard first: Enter belongs to the mockup while picking, never to a button of Compose.
    await page.getByRole('button', { name: 'Pin a note' }).press('Enter');
    for (const key of ['Tab', 'Tab', 'Tab', 'Tab', 'Tab', 'Enter']) await page.keyboard.press(key, { delay: 30 });
    await expect(page.getByLabel('New note')).toContainText('at “Filter”');
    await page.getByRole('button', { name: 'Cancel' }).click();
    await page.getByRole('button', { name: 'Pin a note' }).click();
    await shown(1).locator('#row').click();
    await page.getByLabel(/What you want to say/).fill('this is where I got lost');
    await page.getByRole('button', { name: 'Save note' }).click();
    const note = page.locator('[data-row]', { hasText: 'this is where I got lost' });
    await expect(note).toContainText('Worker back · reading of 1 January 2027, 23:13 SGT');
    const link = await note.getByRole('link', { name: 'Open this state' }).getAttribute('href');

    await bring(page, { open: 'Add a revision', submit: 'Save as next revision', html: offers('Second') });
    await expect(shown(2).getByRole('heading', { name: 'Second' })).toBeVisible();
    await expect(page.locator('[data-row]')).toHaveCount(0);

    await stopAll(ui.child);
    ui = await ui.restart();
    await page.goto(ui.base + link);
    await expect(page.getByText('The mockup has moved on since.')).toBeVisible({ timeout: 30_000 });
    await expect(page.locator('[data-returned]')).toContainText('Back as it was: the scene “Worker back”, the project, the release, the filters, the selected item, and the element “row 3”.');
    await expect(page.locator('[data-lost]')).toHaveText('Could not be brought back: the inspector.');
    await expect(shown(1).getByLabel('Filter')).toHaveValue('late work');

    // The same note again, after the person went elsewhere: nothing is claimed while it is checked, then the state is there.
    await shown(1).getByLabel('Filter').fill('elsewhere');
    await shown(1).getByRole('button', { name: 'Close task' }).click();
    await expect(shown(1).locator('#row')).toHaveText('nothing');
    let answer;
    const held = new Promise((done) => { answer = done; });
    await page.route('**/api/design-review/return?*', async (route) => { await held; await route.continue(); });
    await note.getByRole('link', { name: 'Open this state' }).click();
    await expect(page.getByText('Back as it was')).toHaveCount(0);
    answer();
    await expect(page.locator('[data-returned]')).toContainText('Back as it was: the scene “Worker back”');
    await expect(shown(1).getByLabel('Filter')).toHaveValue('late work');
    await expect(shown(1).locator('#row')).toHaveText('row 3');
    // Saving a note reads the library again. That is no visit, so the mockup stays as the person has it now.
    await shown(1).getByLabel('Filter').fill('mine');
    await page.getByRole('button', { name: 'Pin a note' }).click();
    await shown(1).locator('#row').click();
    await page.getByLabel(/What you want to say/).fill('a later thought');
    await page.getByRole('button', { name: 'Save note' }).click();
    await expect(page.locator('[data-row]', { hasText: 'a later thought' })).toBeVisible();
    await expect(shown(1).getByLabel('Filter')).toHaveValue('mine');

    written.length = 0;
    await bring(page, { title: 'Escapes', html: escapes(`http://127.0.0.1:${outside.address().port}`) });
    const body = shown(1).locator('body');
    for (const what of ['fetch', 'storage', 'top', 'navigate', 'popup', 'calls']) await expect(body).toHaveAttribute(`data-${what}`, 'refused');
    await shown(1).getByRole('button', { name: 'Approve' }).click();
    await page.waitForTimeout(500);
    await expect(page.getByLabel('New note')).toHaveCount(0);
    expect(reached).toEqual([]);
    expect(written.filter((path) => path !== '/api/desktop/access')).toEqual(['/api/design-review']);
    expect(page.url()).toContain(ui.base);

    // A page chosen for one mockup never ends up in the history of another one.
    const choice = (name) => page.getByRole('combobox', { name, exact: true });
    const next = { name: 'mockup.html', mimeType: 'text/html', buffer: Buffer.from(offers('Third')) };
    await choice('Mockup').selectOption({ label: 'Releases' });
    await page.getByRole('button', { name: 'Add a revision' }).click();
    await page.getByLabel('One HTML file').setInputFiles(next);
    await choice('Mockup').selectOption({ label: 'Escapes' });
    await expect(page.getByLabel('One HTML file')).toHaveCount(0);
    await choice('Mockup').selectOption({ label: 'Releases' });
    await expect(page.getByLabel('One HTML file')).toHaveCount(0);
    await bring(page, { open: 'Add a revision', submit: 'Save as next revision', html: offers('Third') });
    await expect(choice('Revision').locator('option')).toHaveText(['Revision 1', 'Revision 2', 'Revision 3 (latest)']);
    await choice('Mockup').selectOption({ label: 'Escapes' });
    await expect(choice('Revision').locator('option')).toHaveText(['Revision 1 (latest)']);
  } finally {
    await stopAll(ui?.child);
    outside.close();
    sandbox.remove();
  }
});
