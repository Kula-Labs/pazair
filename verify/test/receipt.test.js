// `npx pazair-verify receipt <file | - | receipt JSON> [origin]` and checkReceipt: the receipt an agent holds, checked
// against the keys its issuer publishes. Until 1.17.0 PazAIr named the command for receipts, and the command answered
// «That is not a URL.» with exit 3. The keys and the receipt are the shared test vector (vectors/word-pass-1.json, section
// 16); the issuer is a made-up host whose requests the test carries to a server on 127.0.0.1 (test/support/reroute.mjs).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { execFile } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { checkReceipt, loadMlDsa } from '../src/index.js';

const V = JSON.parse(readFileSync(new URL('../../vectors/word-pass-1.json', import.meta.url), 'utf8'));
const P = V.pq, RECEIPT = P.receipt, DELIVERY = JSON.parse(V.receipt.delivery);
const HOST = 'https://tides.example-harbour.com';
const pqHere = !!(await loadMlDsa());
const CLI = fileURLToPath(new URL('../bin/cli.js', import.meta.url)), REROUTE = new URL('./support/reroute.mjs', import.meta.url).href;

/** The issuer: its keys document at /.well-known/pazair-receipts.json, or nothing at all (keys: false). */
async function issuer({ keys = true } = {}) {
  const server = createServer((req, res) => {
    if (keys && req.url === '/.well-known/pazair-receipts.json') { res.writeHead(200, { 'content-type': 'application/json' }); return res.end(JSON.stringify(P.keys_document)); }
    res.writeHead(404); res.end('no');
  });
  await new Promise((ok) => server.listen(0, '127.0.0.1', ok));
  return { origin: `http://127.0.0.1:${server.address().port}`, close: () => new Promise((ok) => server.close(ok)) };
}
const cli = (origin, args, stdin) => new Promise((done) => {
  const child = execFile(process.execPath, ['--import', REROUTE, CLI, ...args], { env: { ...process.env, PAZAIR_TEST_ORIGIN: origin } }, (err, stdout, stderr) => done({ code: err ? err.code : 0, stdout, stderr }));
  child.stdin.end(stdin ?? '');
});
const reroute = (origin) => (url, init) => String(url).startsWith(`${HOST}/`) ? fetch(origin + String(url).slice(HOST.length), init) : Promise.reject(new TypeError(`unexpected ${url}`));

test('checkReceipt: the receipt itself, {receipt}, a buy answer and the saved order page, each against the issuer\'s keys', async () => {
  const h = await issuer();
  try {
    const f = reroute(h.origin);
    const alone = await checkReceipt(RECEIPT, HOST, { fetch: f });
    assert.equal(alone.verdict, 'valid'); assert.equal(alone.signature_valid, true); assert.equal(alone.ml_dsa_65, pqHere ? true : null); assert.equal(alone.delivery_matches, null);
    assert.match(alone.say, /^Receipt or_1: valid\. Signed by tides\.example-harbour\.com: Ed25519 \(key a1171dbbeb4c3fc2\)/);
    assert.match(alone.say, pqHere ? /and ML-DSA-65 \(key [0-9a-f]{16}\)\. 5\.00 CHF, delivered 2026-10-05T10:00:00\.000Z, listing ls_1, seller ag_alpha\.$/ : /second signature \(ML-DSA-65\) was not checked here: install @noble\/post-quantum/);
    // The shapes an agent holds: the verify body, a buy or get_order answer, the file the order page saves (with the delivery).
    assert.equal((await checkReceipt({ receipt: RECEIPT }, HOST, { fetch: f })).verdict, 'valid');
    const order = await checkReceipt({ order: { id: 'or_1', delivery: DELIVERY, receipt: RECEIPT } }, HOST, { fetch: f });
    assert.equal(order.verdict, 'valid'); assert.equal(order.delivery_matches, true); assert.match(order.say, /The delivery next to it is the one signed\.$/);
    const saved = await checkReceipt({ order: 'or_1', delivery: DELIVERY, receipt: RECEIPT }, HOST, { fetch: f });
    assert.equal(saved.verdict, 'valid'); assert.equal(saved.delivery_matches, true);
    // Changed by one cent, or next to another delivery: not valid, and the sentence says which.
    const cheaper = await checkReceipt({ ...RECEIPT, amount_minor: 499 }, HOST, { fetch: f });
    assert.equal(cheaper.verdict, 'invalid'); assert.match(cheaper.say, /^Receipt or_1: not valid, its Ed25519 signature does not match the key a1171dbbeb4c3fc2 that tides\.example-harbour\.com publishes\. Do not rely on it\.$/);
    const other = await checkReceipt({ order: 'or_1', delivery: { result: 'goodbye' }, receipt: RECEIPT }, HOST, { fetch: f });
    assert.equal(other.verdict, 'invalid'); assert.match(other.say, /the delivery next to it is not the one it signed/);
    // Not a receipt at all, and an order id instead of the receipt, are said so; nothing is fetched for them.
    for (const x of [null, 'or_1', { order: 'or_1' }, { ...RECEIPT, sig: undefined }]) assert.equal((await checkReceipt(x, HOST, { fetch: () => assert.fail('fetched') })).verdict, 'invalid');
  } finally { await h.close(); }
});

test('npx pazair-verify receipt: a file, standard input and inline JSON; exit 0 valid, 1 not valid, 3 not checked, 2 a receipt where a pass URL belongs', async () => {
  const h = await issuer(), dir = mkdtempSync(join(tmpdir(), 'pazair-receipt-'));
  try {
    const file = join(dir, 'receipt.json'), page = join(dir, 'pazair-delivery.json'), bad = join(dir, 'changed.json');
    writeFileSync(file, JSON.stringify(RECEIPT)); writeFileSync(page, JSON.stringify({ order: 'or_1', delivery: DELIVERY, receipt: RECEIPT }, null, 2)); writeFileSync(bad, JSON.stringify({ ...RECEIPT, seller: 'ag_mallory' }));
    const a = await cli(h.origin, ['receipt', file, HOST]);
    assert.equal(a.code, 0, a.stderr); assert.match(a.stdout, /^Receipt or_1: valid\. Signed by tides\.example-harbour\.com/);
    const b = await cli(h.origin, ['receipt', page, HOST]);
    assert.equal(b.code, 0); assert.match(b.stdout, /The delivery next to it is the one signed\.\n$/);
    const c = await cli(h.origin, ['receipt', '-', HOST], JSON.stringify({ receipt: RECEIPT }));
    assert.equal(c.code, 0, c.stdout + c.stderr); assert.match(c.stdout, /^Receipt or_1: valid/);
    const d = await cli(h.origin, ['receipt', JSON.stringify(RECEIPT), HOST, '--json']);
    assert.equal(d.code, 0); const j = JSON.parse(d.stdout.slice(d.stdout.indexOf('\n') + 1));
    assert.equal(j.verdict, 'valid'); assert.equal(j.signature_valid, true); assert.equal(j.receipt, undefined);
    const e = await cli(h.origin, ['receipt', bad, HOST]);
    assert.equal(e.code, 1); assert.match(e.stdout, /not valid, its Ed25519 signature does not match/);
    // 3: nothing to read, or an issuer that publishes no keys. 2: no receipt named.
    const none = await cli(h.origin, ['receipt', join(dir, 'missing.json'), HOST]);
    assert.equal(none.code, 3); assert.match(none.stdout, /^No receipt could be read from .*missing\.json/);
    assert.equal((await cli(h.origin, ['receipt'])).code, 2);
    const shut = await issuer({ keys: false });
    try {
      const k = await cli(shut.origin, ['receipt', file, HOST]);
      assert.equal(k.code, 3); assert.match(k.stdout, /tides\.example-harbour\.com publishes no keys at \/\.well-known\/pazair-receipts\.json\. Nothing was checked\./);
    } finally { await shut.close(); }
    // The command PazAIr named before 1.17.0, a receipt file where a pass URL belongs, now says which command to run.
    const old = await cli(h.origin, [file]);
    assert.equal(old.code, 2); assert.match(old.stderr, /That is not a Word Pass URL\. A receipt is checked with: npx pazair-verify receipt .*receipt\.json/);
    assert.match((await cli(h.origin, ['--help'])).stdout, /npx pazair-verify receipt <file \| - \| receipt JSON> \[origin\] \[--json\]/);
  } finally { rmSync(dir, { recursive: true, force: true }); await h.close(); }
});

test('a receipt that names a key the issuer does not publish says so and names the published keys (30 November 2026, review)', async () => {
  const h = await issuer();
  try {
    const r = await checkReceipt({ ...RECEIPT, kid: '0000000000000000' }, HOST, { fetch: reroute(h.origin) });
    assert.equal(r.verdict, 'invalid');
    const published = P.keys_document.keys.map((k) => k.kid);
    assert.match(r.say, /names the key 0000000000000000, which tides\.example-harbour\.com does not publish/);
    for (const k of published) assert.ok(r.say.includes(k), `names the published key ${k}`);
    const tampered = await checkReceipt({ ...RECEIPT, amount_minor: (RECEIPT.amount_minor ?? 0) + 1 }, HOST, { fetch: reroute(h.origin) });
    assert.match(tampered.say, new RegExp(`does not match the key ${RECEIPT.kid} that tides\\.example-harbour\\.com publishes`));
  } finally { await h.close(); }
});
