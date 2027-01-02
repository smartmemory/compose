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

/** A mockup that tells Compose nothing. Its list switches its scenes. */
const PLAIN = '<!doctype html><title>Plain</title><h1>Plain</h1><select><option value="am">Morning</option><option value="pm">Evening</option></select>';

/** A mockup that tells Compose more than a note can keep: 41 scenes with the last one showing, 21 filters, and a long project. */
const MANY = `<!doctype html><title>Many</title><h1>Many</h1><script>
  let filters = Object.fromEntries(Array.from({ length: 21 }, (_, n) => ['f' + n, 'on']));
  composeReview.declare({ scenes: Array.from({ length: 41 }, (_, n) => ({ id: 's' + n, label: 'Scene ' + n, kind: 'example' })),
    read: () => ({ scene: 's40', project: 'x'.repeat(301), release: 'R1', filters, selected: null, inspector: null }), restore: (state) => { filters = { ...filters, ...state.filters }; } });
</script>`;
const LONG_LIST = `<!doctype html><title>Long list</title><h1>Long list</h1><select>${Array.from({ length: 41 }, (_, n) => `<option value="${n}">Hour ${n}</option>`).join('')}</select>`;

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

const UNSENT = 'This form still has unsent text or choices. Save it, or press Cancel, before you open another one.';

/** Presses a button of the page. The rare ones stand behind More in the bar. */
async function pressIn(page, name) {
  const button = page.getByRole('button', { name, exact: true });
  await expect(button.or(page.getByRole('button', { name: 'More', exact: true })).first()).toBeVisible();
  if (!await button.isVisible()) await page.getByRole('button', { name: 'More', exact: true }).click();
  await button.click();
}

/** The bar is one line, and the mockup starts right under it. */
async function oneLine(page) {
  const bar = await page.locator('[data-bar]').boundingBox();
  expect(bar.height).toBeLessThan(45);
  for (const frame of await page.locator('iframe').all()) expect((await frame.boundingBox()).y - bar.y).toBeLessThan(110);
}

async function bring(page, { title, html, submit = 'Save mockup', open = 'Add a mockup' }) {
  await pressIn(page, open);
  await page.getByLabel('One HTML file').setInputFiles({ name: 'mockup.html', mimeType: 'text/html', buffer: Buffer.from(html) });
  if (title) await page.getByLabel('Name of the mockup').fill(title);
  await page.getByRole('button', { name: submit }).click();
  await expect(page.getByLabel('One HTML file')).toHaveCount(0); // the button says “Saving…” long before the form is gone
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

    // Made-up known projects, so that the project menu is long enough to reach over the bar.
    const roots = Object.fromEntries(Array.from({ length: 6 }, (_, n) => [`lane-${n}`, { root: `/made-up/project-${n}`, hasCompose: true }]));
    await page.route('**/api/fleet/roots', (route) => route.fulfill({ json: { roots } }));
    await page.goto(`${ui.base}/?view=design-review`);
    await page.getByLabel('Feature', { exact: true }).fill('MOCK-1');
    await page.getByRole('button', { name: 'Open its mockups' }).click();
    await bring(page, { title: 'Releases', html: offers('First') });
    await expect(page.locator('[data-example]')).toBeVisible();
    await oneLine(page);

    // The bar is over the mockup, not over what opens from Compose's header.
    await page.getByRole('button', { name: 'Switch project' }).click();
    const projects = page.getByRole('dialog', { name: 'Switch project' });
    expect(await coveredRows(projects)).toEqual([]);
    await projects.getByRole('button', { name: 'lane-5' }).click({ trial: true, timeout: 3000 });
    await projects.getByPlaceholder('Absolute path to project...').click({ trial: true, timeout: 3000 });
    await page.keyboard.press('Escape');
    await expect(projects).toHaveCount(0);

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
    await pressIn(page, 'Add a revision');
    await page.getByLabel('One HTML file').setInputFiles(next);
    await choice('Mockup').selectOption({ label: 'Escapes' });
    await expect(page.getByText(UNSENT)).toBeVisible();
    await expect(choice('Mockup').locator('option:checked')).toHaveText('Releases');
    await page.getByRole('button', { name: 'Cancel' }).click();
    await choice('Mockup').selectOption({ label: 'Escapes' });
    await expect(choice('Revision').locator('option')).toHaveText(['Revision 1 (latest)']);
    await choice('Mockup').selectOption({ label: 'Releases' });
    await expect(page.getByLabel('One HTML file')).toHaveCount(0);
    await bring(page, { open: 'Add a revision', submit: 'Save as next revision', html: offers('Third') });
    await expect(choice('Revision').locator('option')).toHaveText(['Revision 1', 'Revision 2', 'Revision 3 (latest)']);
    await choice('Mockup').selectOption({ label: 'Escapes' });
    await expect(choice('Revision').locator('option')).toHaveText(['Revision 1 (latest)']);

    // More than a note can keep: the page says what is left out before it is saved, and again on the way back.
    await bring(page, { title: 'Many', html: MANY });
    await page.getByRole('button', { name: '1 more scene' }).click();
    await expect(page.locator('[data-scenes-left]')).toBeVisible();
    await expect(page.locator('[data-scenes-left]')).toHaveText('1 more scene of this mockup cannot be listed here. Compose takes up to 40.');
    await page.getByRole('button', { name: 'Pin a note' }).click();
    await shown(1).locator('h1').click();
    const cut = ['The scene it shows is not in the list of scenes, so none is kept.', 'Only 20 of its filters can be kept. A link brings back those and no others.',
      'Its project cannot be kept, because it is longer than 300 characters or not plain text.'];
    for (const words of cut) await expect(page.locator('[data-kept]')).toContainText(words);
    await expect(page.locator('[data-kept]')).toContainText('does not tell Compose its selected item and inspector, so');
    await page.getByLabel(/What you want to say/).fill('too much of it');
    await page.getByRole('button', { name: 'Save note' }).click();
    await page.locator('[data-row]', { hasText: 'too much of it' }).getByRole('link', { name: 'Open this state' }).click();
    await expect(page.locator('[data-returned]')).toContainText('Back as it was: the release, a part of the filters, and the element “Many”.');
    for (const words of cut) await expect(page.locator('[data-returned] [data-cut]')).toContainText(words);
    await expect(page.locator('[data-not-kept]')).toHaveText('Never known, because the mockup did not tell it: selected item and inspector.');

    await bring(page, { title: 'Long list', html: LONG_LIST });
    await pressIn(page, 'Name its scenes');
    await shown(1).locator('select').click();
    const hours = page.getByRole('form', { name: 'Scenes' });
    await expect(hours.locator('[data-left]')).toHaveText('1 more entry of this list cannot be named here. Compose takes up to 40, each with a name.');
    for (let hour = 0; hour < 40; hour += 1) await hours.locator('select').nth(hour).selectOption('example');
    await hours.getByRole('button', { name: 'Save scenes' }).click();
    await page.getByRole('button', { name: '1 more scene' }).click();
    await expect(page.locator('[data-scenes-left]')).toBeVisible();
    await expect(page.locator('[data-scenes-left]')).toHaveText('1 more scene of this mockup cannot be listed here. Compose takes up to 40.');

    // A click beside a form closes it. What is typed, chosen or ticked in it and not saved keeps it open.
    const beside = () => page.getByRole('heading', { name: 'Mockups of MOCK-1' }).click();
    const closes = async (form) => { await expect(form).toBeVisible(); await beside(); await expect(form).toHaveCount(0); };
    const stays = async (form) => { await beside(); await page.waitForTimeout(200); await expect(form).toBeVisible(); };
    const press = (name) => pressIn(page, name);
    /** Another form's button leaves this one open as it is, opens nothing, and says why. */
    const refuses = async (form, ...names) => {
      for (const name of names) {
        await press(name);
        await expect(form.locator('xpath=..').getByRole('alert')).toHaveText(UNSENT);
        await page.waitForTimeout(200);
        await expect(form).toBeVisible();
        await expect(page.locator('form')).toHaveCount(1);
        await expect(page.locator('[data-picking]')).toHaveCount(0);
      }
    };
    const upload = page.getByRole('form', { name: 'New mockup' });
    await press('Add a mockup');
    await closes(upload);
    await press('Add a mockup');
    await page.getByLabel('One HTML file').setInputFiles({ ...next, buffer: Buffer.from(PLAIN) });
    await stays(upload);
    await refuses(upload, 'Add a revision', 'Pin a note');
    await page.getByLabel('Name of the mockup').fill('Plain');
    await press('Save mockup');
    await expect(upload).toHaveCount(0);

    const scenes = page.getByRole('form', { name: 'Scenes' });
    const nameScenes = async () => { await press('Name its scenes'); await shown(1).locator('select').click(); };
    await nameScenes();
    await closes(scenes);
    await nameScenes();
    await scenes.getByLabel('Morning').selectOption('example');
    await stays(scenes);
    await refuses(scenes, 'Name its scenes', 'Choose this design');
    await expect(scenes.getByLabel('Morning')).toHaveValue('example');
    await scenes.getByRole('button', { name: 'Cancel' }).click();

    const noteForm = page.getByRole('form', { name: 'New note' });
    const pinNote = async () => { await press('Pin a note'); await shown(1).locator('h1').click(); };
    await pinNote();
    await closes(noteForm);
    await pinNote();
    await noteForm.getByLabel(/What you want to say/).fill('half a thought');
    await stays(noteForm);
    await refuses(noteForm, 'Pin a note', 'Choose this design', 'Name its scenes', 'Add a revision');
    await expect(noteForm.getByLabel(/What you want to say/)).toHaveValue('half a thought');
    await press('Save note');
    await expect(page.locator('[data-row]', { hasText: 'half a thought' })).toBeVisible();

    const design = page.getByRole('form', { name: 'Design choice' });
    await press('Choose this design');
    await closes(design);
    await press('Choose this design');
    await design.getByRole('checkbox', { name: 'half a thought' }).uncheck();
    await stays(design);
    await refuses(design, 'Choose this design', 'Add a revision');
    await design.getByRole('checkbox', { name: 'half a thought' }).check();
    await closes(design);
    await press('Choose this design');
    await design.getByLabel('Why this design').fill('it is calmer');
    await stays(design);
    await press('Save design choice');
    const openState = (words) => page.locator('[data-row]', { hasText: words }).getByRole('link', { name: 'Open this state' });
    await expect(openState('it is calmer')).toBeVisible();

    // Going elsewhere on this page is refused in the same way, and the mockup stays where it was.
    const words = noteForm.getByLabel(/What you want to say/);
    const staysHere = async (leave) => {
      await words.fill('before');
      await words.fill('not sent yet');
      await expect(page.getByText(UNSENT)).toHaveCount(0);
      const address = page.url();
      await leave();
      await expect(noteForm.locator('xpath=..').getByRole('alert')).toHaveText(UNSENT);
      await expect(words).toHaveValue('not sent yet');
      expect(page.url()).toBe(address);
    };
    await pinNote();
    await staysHere(() => openState('it is calmer').click());
    await noteForm.getByRole('button', { name: 'Cancel' }).click();
    await choice('Mockup').selectOption({ label: 'Releases' });
    await choice('Revision').selectOption({ label: 'Revision 1' });
    await pinNote();
    await staysHere(() => choice('Revision').selectOption({ label: 'Revision 2' }));
    await expect(choice('Revision').locator('option:checked')).toHaveText('Revision 1');
    await staysHere(() => choice('Mockup').selectOption({ label: 'Escapes' }));
    await staysHere(() => openState('a later thought').click());
    await staysHere(() => press('All mockups'));
    await staysHere(() => page.goBack());
    // A comparison opens beside the form. Ending it could drop one, so that is refused too.
    await press('Compare with revision 2');
    await expect(shown(2).locator('h1')).toBeVisible();
    await expect(words).toHaveValue('not sent yet');
    // What stands behind More is reached with the keyboard too, and Escape gives the focus back.
    const more = page.getByRole('button', { name: 'More', exact: true });
    await more.press('Enter');
    await page.keyboard.press('Tab');
    await expect(page.getByRole('button', { name: 'Add a revision' })).toBeFocused();
    await page.keyboard.press('Escape');
    await expect(more).toBeFocused();
    await staysHere(() => press('Choose this design (revision 2)'));
    await staysHere(() => press('End comparison'));
    await noteForm.getByRole('button', { name: 'Cancel' }).click();
    await page.setViewportSize({ width: 1280, height: 720 });
    await oneLine(page);
    await press('End comparison');
    await expect(shown(2).locator('h1')).toHaveCount(0);
    await openState('a later thought').click();
    await expect(page.locator('[data-returned]')).toContainText('Back as it was');
    await choice('Revision').selectOption({ label: 'Revision 2' });
    await expect(shown(2).locator('h1')).toBeVisible();
    await page.goBack();
    await expect(shown(1).locator('h1')).toBeVisible();
    await press('All mockups');
    await expect(page.getByRole('button', { name: 'Open its mockups' })).toBeVisible();
  } finally {
    await stopAll(ui?.child);
    outside.close();
    sandbox.remove();
  }
});

/** Every row of an open menu, or its far corners, is what a click there would hit. Answers the ones that are not. */
const coveredRows = (menu) => menu.evaluate((box) => [...box.querySelectorAll('button, input')].filter((row) => {
  row.scrollIntoView({ block: 'nearest' });
  const { left, right, top, bottom, width } = row.getBoundingClientRect();
  return width && [left + 3, (left + right) / 2, right - 3].some((x) => !box.contains(document.elementFromPoint(x, (top + bottom) / 2)));
}).map((row) => row.textContent.trim() || row.placeholder));

/** A page as high as `tall` says. `more` opens something, and a scene can be short again. */
const tallPage = (tall) => `<!doctype html><title>Tall</title><style>body{margin:0;min-height:100vh}.fill{height:${tall}px;background:linear-gradient(#fff,#9cf)}</style>
  <select onchange="document.querySelector('.fill').style.height = this.value + 'px'"><option value="${tall}">Long</option><option value="100">Short</option></select>
  <button onclick="extra.hidden = !extra.hidden">More rows</button><div class="fill"></div><div id="extra" hidden style="height:400px">extra</div><p id="last">The last line</p>`;
/** Laid out on the window: with the usual margin of a page it is always a little higher than its frame. */
const WINDOW_HIGH = '<!doctype html><title>Window</title><style>.app{height:100vh;background:#eee}.foot{position:fixed;bottom:0}</style><div class="app"><h1>Window</h1></div><p class="foot">Foot</p>';

test('a mockup is shown at its full height, and the page scrolls instead of the frame', async ({ page }) => {
  const sandbox = makeSandbox('mockups-height');
  let ui;
  try {
    mkdirSync(join(sandbox.ws, 'docs/features/TALL-1'), { recursive: true });
    ui = await startServer(sandbox);
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto(`${ui.base}/?view=design-review`);
    await page.getByLabel('Feature', { exact: true }).fill('TALL-1');
    await page.getByRole('button', { name: 'Open its mockups' }).click();
    const pane = (number) => page.getByRole('region', { name: `Revision ${number}` });
    const inside = (number) => pane(number).frameLocator('iframe').frameLocator('iframe');
    const height = async (number) => (await pane(number).locator('iframe').boundingBox())?.height ?? 0;
    const scrolls = (number) => inside(number).locator('html').evaluate((html) => html.scrollHeight - html.clientHeight);
    const bar = page.locator('[data-bar]');
    /** From the top of the frame to the bottom of the window, with the page at its top. */
    const room = async (number) => 900 - (await pane(number).locator('iframe').boundingBox()).y;
    /** The heights the frame has from now on, until `ms` have passed. */
    const heights = (number, ms) => pane(number).locator('iframe').evaluate(async (frame, until) => {
      const seen = [];
      for (const end = performance.now() + until; performance.now() < end;) { const now = frame.offsetHeight; if (seen.at(-1) !== now) seen.push(now); await new Promise(requestAnimationFrame); }
      return seen;
    }, ms);

    // Short: down to the bottom of the window.
    await bring(page, { title: 'Short', html: PLAIN });
    await expect(inside(1).locator('h1')).toBeVisible();
    const filled = await height(1);
    const left = await room(1) - filled;
    expect(left).toBeGreaterThanOrEqual(0);
    expect(left).toBeLessThan(16);

    // Laid out on the window: it stays at that height, and a trial of a few pixels is all that moves.
    await bring(page, { title: 'Window', html: WINDOW_HIGH });
    await expect(inside(1).getByText('Foot')).toBeVisible();
    for (const seen of await heights(1, 1500)) expect(Math.abs(seen - filled)).toBeLessThan(12);
    expect(await height(1)).toBe(filled);

    // Tall: whole, with nothing to scroll inside, and the notes below it.
    await bring(page, { title: 'Tall', html: tallPage(3000) });
    await expect.poll(() => height(1)).toBeGreaterThan(3000);
    await expect.poll(() => scrolls(1)).toBe(0);
    expect(await height(1)).toBeLessThan(3150);
    const whole = await height(1);

    // It follows a click inside, both ways, and comes to rest.
    await inside(1).getByRole('button', { name: 'More rows' }).click();
    await expect.poll(() => height(1)).toBe(whole + 400);
    await inside(1).getByRole('button', { name: 'More rows' }).click();
    await expect.poll(() => height(1)).toBe(whole);
    await inside(1).locator('select').selectOption('100');
    await expect.poll(() => height(1)).toBe(filled);
    expect(await heights(1, 700)).toEqual([filled]);
    await inside(1).locator('select').selectOption('3000');
    await expect.poll(() => height(1)).toBe(whole);

    // A note low down: the bar stays in view, the right place is taken, the form is in view, and its link leads back there.
    await inside(1).locator('#last').scrollIntoViewIfNeeded();
    const top = (await bar.boundingBox()).y;
    await expect(page.getByRole('button', { name: 'Pin a note' })).toBeInViewport();
    await page.getByRole('button', { name: 'Pin a note' }).click();
    await expect(page.locator('[data-picking]')).toBeInViewport();
    await inside(1).locator('#last').click();
    await expect(page.getByLabel('New note')).toContainText('at “The last line”');
    await expect(page.getByLabel(/What you want to say/)).toBeInViewport();
    await expect(inside(1).locator('#last')).toBeInViewport();
    await page.getByLabel(/What you want to say/).fill('low down');
    await page.getByRole('button', { name: 'Save note' }).click();
    const note = page.locator('[data-row]', { hasText: 'low down' });
    await note.getByRole('link', { name: 'Open this state' }).click();
    await expect(page.locator('[data-returned]')).toContainText('Back as it was: the element “The last line”.');
    await expect(inside(1).locator('#last')).toBeInViewport();
    expect((await bar.boundingBox()).y).toBe(top);
    expect(await height(1)).toBe(whole);

    // Side by side both are as high as the taller one, and the end of the comparison gives the height back.
    await bring(page, { open: 'Add a revision', submit: 'Save as next revision', html: WINDOW_HIGH });
    await expect.poll(() => height(2)).toBe(filled);
    await page.getByRole('button', { name: 'Compare with revision 1' }).click();
    await expect.poll(() => height(1)).toBeGreaterThan(3000);
    await expect.poll(async () => await height(2) - await height(1)).toBe(0);
    await pressIn(page, 'End comparison');
    await expect.poll(() => height(2)).toBe(filled);

    // Very tall: up to 12,000, and the rest scrolls inside.
    await bring(page, { title: 'Endless', html: tallPage(20000) });
    await expect.poll(() => height(1)).toBe(12_002);
    await inside(1).locator('#last').scrollIntoViewIfNeeded();
    await expect(inside(1).locator('#last')).toBeInViewport();
  } finally {
    await stopAll(ui?.child);
    sandbox.remove();
  }
});
