// OV-000: preconditions. The beaker is checked before any task is judged (an invalid setup allows only INVALID).
import { readFileSync } from 'node:fs';
import { expect, test } from '@playwright/test';
import { COCKPIT, SEED, efforts, main, seed, visit } from './helpers.js';

test('OV-000-a the efforts seed is valid under contracts/efforts.schema.json', async () => {
  const { default: Ajv } = await import('ajv/dist/2020.js');
  const validate = new Ajv({ strict: false, allErrors: true }).compile(JSON.parse(readFileSync(new URL('../../contracts/efforts.schema.json', import.meta.url), 'utf8')));
  expect(validate(efforts), JSON.stringify(validate.errors)).toBe(true);
});

test('OV-000-b the seed server serves exactly the fixture and answers 403 / drops the socket in the two failure scenarios', async () => {
  await seed('ok');
  expect(await (await fetch(SEED() + '/api/efforts')).json()).toEqual(efforts);
  await seed('denied');
  expect((await fetch(SEED() + '/api/efforts')).status).toBe(403);
  await seed('offline');
  await expect(fetch(SEED() + '/api/fleet')).rejects.toThrow();
  await seed('ok');
});

test('OV-000-c the cockpit under test talks only to loopback (no live host, no shared store)', async ({ page }) => {
  const hosts = new Set();
  page.on('request', (r) => { const u = new URL(r.url()); if (/^https?:$/.test(u.protocol)) hosts.add(u.hostname); });
  await visit(page, 'home');
  await expect(main(page)).toBeVisible();
  expect([...hosts].filter((h) => h !== '127.0.0.1' && h !== 'localhost')).toEqual([]);
  expect(new URL(COCKPIT()).port).not.toMatch(/^400[12]$/);
});
