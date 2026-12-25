// What looks like a key is masked, what a receipt has to name (a commit, a fingerprint, an address) is not.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { maskAll, maskSecrets } from '../lib/mask-secrets.js';

const KEY = 'made1up2value3for4this5test';
const HOLD = [
  `curl -H "Authorization: Bearer ${KEY}" https://app.example.test`, `curl -H 'authorization: Basic ${KEY}'`, `Bearer ${KEY}`,
  `curl -u name:${KEY} https://app.example.test`, `curl --user name:${KEY} x`, `git clone https://name:${KEY}@example.test/x.git`,
  `git clone https://${KEY}@example.test/x.git`, `deploy --token ${KEY}`, `deploy --token=${KEY}`, `deploy --password '${KEY}'`,
  `APP_API_KEY=${KEY} deploy`, JSON.stringify({ token: KEY }), JSON.stringify({ a: JSON.stringify({ password: KEY }) }), `X-Api-Key: ${KEY}`,
  `Cookie: a=1; session=${KEY}`, `https://app.example.test/?api_key=${KEY}&x=1`,
];
const KEEP = [
  `live: ${'0a1b2c3d'.repeat(5)}`, JSON.stringify({ commit: '0a1b2c3d'.repeat(5), fingerprint: 'ab12'.repeat(16) }), 'curl http://127.0.0.1:4001/api/health',
  'https://app.example.test:8080/x@y', 'git push -u origin main', 'git@example.test:team/repo.git', 'node --test test/secret-files.test.js',
  'deploy --token-file /made/up/path', 'bearer authentication works', '# pass 12',
];

test('every way a key is written in a command or an answer is masked', () => {
  for (const text of HOLD) {
    assert.ok(!maskSecrets(text).includes(KEY), `not masked: number ${HOLD.indexOf(text)}`);
    assert.equal(maskSecrets(maskSecrets(text)), maskSecrets(text), 'masking twice changes nothing');
  }
});

test('commits, fingerprints, addresses and ordinary words stay', () => {
  for (const text of KEEP) assert.equal(maskSecrets(text), text);
  assert.deepEqual(maskAll({ a: [HOLD[7], 1, null], b: { c: true } }), { a: ['deploy --token ***', 1, null], b: { c: true } });
});
