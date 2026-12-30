// What looks like a key is masked, what a receipt has to name (a commit, a fingerprint, an address) is not.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { hideInFailures, maskAll, maskSecrets } from '../lib/mask-secrets.js';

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

test('each skipped reason is masked independently when serializing a batch reply', () => {
  const value = { skippedReasons: { 'A-1': 'parked', 'A-2': 'check APP_TOKEN=' + KEY }, skipped: ['A-1', 'A-2'] };
  assert.deepEqual(JSON.parse(JSON.stringify(value, hideInFailures)),
    { skippedReasons: { 'A-1': 'parked', 'A-2': 'check APP_TOKEN=***' }, skipped: value.skipped });
});

test('every way a key is written in a command or an answer is masked', () => {
  for (const text of HOLD) {
    assert.ok(!maskSecrets(text).includes(KEY), `not masked: number ${HOLD.indexOf(text)}`);
    assert.equal(maskSecrets(maskSecrets(text)), maskSecrets(text), 'masking twice changes nothing');
  }
});

// COMP-V2-ACCEPTANCE-FIXES-1 F-2: a value goes whole, also when it is a key without a known beginning or has several words.
const WORDS = 'made1up blue2horse four3this5test', LEFT = /made1up|blue2horse|four3this5test/;
const PEM = `-----BEGIN PRIVATE KEY-----\nmade1up\nblue2horse\n-----END PRIVATE KEY-----`;
const WHOLE = [
  `PRIVATE_KEY=${KEY} npm test`, `private-key: ${KEY}`, `deploy --private-key=${KEY}`, `deploy --private-key ${KEY}`, `ACCESS_KEY=${KEY}`, `PRIVATE_KEY_PEM=${KEY}`,
  `PRIVATE_KEY='${WORDS}' npm test`, `APP_PRIVATE_KEY="${WORDS}"`, `PRIVATE_KEY=$'${WORDS}'`, `PRIVATE_KEY="${PEM}"`, `PRIVATE_KEY=${PEM}`, PEM,
  `deploy --password '${WORDS}'`, `deploy --password "${WORDS}"`, `deploy --password="${WORDS}"`, `password: '${WORDS}'`, `deploy --password ${WORDS.replaceAll(' ', '\\ ')}`,
  `deploy --password "it's ${WORDS}"`, `deploy --password "a \\" ${WORDS}"`, `deploy --password '${WORDS}`, `env "PRIVATE_KEY=${WORDS}" deploy`,
  `curl -d "name=a&password=${WORDS}" x`, `curl -u 'name:${WORDS}' x`, `curl -u name:'${WORDS}' x`, `curl -H "X-Api-Key: ${WORDS}" x`, `curl -H 'Authorization: Own ${WORDS}' x`,
  JSON.stringify({ password: WORDS }), JSON.stringify({ password: `it's "${WORDS}"` }), JSON.stringify({ a: JSON.stringify({ password: `it's "${WORDS}"` }) }),
  JSON.stringify({ command: `deploy --password "${WORDS}"` }), `sh -c "PRIVATE_KEY='${WORDS}' npm test"`,
];
test('a named value is masked whole: a private key by its name alone, and every word inside the quotes', () => {
  const open = WHOLE.flatMap((text, number) => (maskSecrets(text).includes(KEY) || LEFT.test(maskSecrets(text)) ? [number] : []));
  assert.deepEqual(open, [], 'numbers of the shapes that are not masked');
  for (const text of WHOLE) assert.equal(maskSecrets(maskSecrets(text)), maskSecrets(text), 'masking twice changes nothing');
});

test('what stands beside a masked value stays', () => {
  assert.equal(maskSecrets(WHOLE[0]), 'PRIVATE_KEY=*** npm test');
  assert.equal(maskSecrets(WHOLE[6]), 'PRIVATE_KEY=*** npm test');
  assert.equal(maskSecrets(`sh -c "APP_TOKEN=${KEY} npm test"`), 'sh -c "APP_TOKEN=*** npm test"');
  assert.deepEqual(JSON.parse(maskSecrets(JSON.stringify({ password: `it's "${WORDS}"`, pass: 12 }))), { password: '***', pass: 12 });
});

test('a long text with open quotes is masked in a moment', () => {
  const began = Date.now();
  maskSecrets('password="' + '\\\\\\"'.repeat(20_000)); maskSecrets(`token='x `.repeat(5_000));
  assert.ok(Date.now() - began < 2_000);
});

test('commits, fingerprints, addresses and ordinary words stay', () => {
  for (const text of KEEP) assert.equal(maskSecrets(text), text);
  assert.deepEqual(maskAll({ a: [HOLD[7], 1, null], b: { c: true } }), { a: ['deploy --token ***', 1, null], b: { c: true } });
});
