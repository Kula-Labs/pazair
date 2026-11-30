// The report card for an MCP server (src/check.js, `npx pazair-verify check <url>`): the port of PazAIr's own check.
// The servers here are made up and run on 127.0.0.1 inside the test. checkTarget refuses plain http, IP addresses and
// ports by design, so every server is reached under a public https name through a fetch that carries the request to it:
// the bytes travel over real HTTP, the name is the only thing that is pretended.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { execFile } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { CHECK_TIMEOUT_MS, CHECK_UA, TOKENS_FAIR, TOKENS_HEAVY, TOKENS_LIGHT, checkAgent, checkMarkdown, checkMcpServer, checkRefused, checkTarget, parseHeader, robotsRefuses, sayCheck, sendOnlyTo } from '../src/check.js';
import * as api from '../src/index.js';

const HOST = 'https://tides.example-harbour.com', U = new URL(`${HOST}/mcp`);
const MODERN = '2026-07-28', VERSION_KEY = 'io.modelcontextprotocol/protocolVersion';
const GUIDE = 'Tide tables for sailors on Swiss lakes. Connect to /mcp and call find_tides first; it is free and needs no key. Printed tables cost CHF 12, paid by card.';
const INSTRUCTIONS = 'Tide tables for sailors. Call find_tides first with a place; it is free and needs no key. Then book a printed table.';
const INFO = { name: 'tides', version: '1.2.0' };
const tool = (name, description = 'Does one thing well and says what it costs.', properties = { q: { type: 'string', description: 'What to look for, e.g. tide tables.' } }) => ({ name, description, inputSchema: { type: 'object', properties } });
const TOOLS = [tool('find_tides'), tool('book_table'), tool('status')];
/** Three tools whose JSON weighs exactly this many tokens (characters divided by four). */
const weighing = (tokens) => { const t = [tool('find_tides'), tool('book_table'), tool('status')]; t[0].description += 'x'.repeat(tokens * 4 - JSON.stringify(t).length); return t; };

/**
 * A pretend MCP server on 127.0.0.1. What it is: o.legacy === false knows no initialize, o.modern === false knows no
 * server/discover; o.wall turns every call to /mcp away with that status (o.challenge is its WWW-Authenticate, o.key the
 * bearer key that opens it); o.sse answers as an event stream and o.open never ends it; o.tools (false: tools/list answers
 * without a list), o.init, o.llms, o.robots, o.resource (the document at /.well-known/oauth-protected-resource) and
 * o.redirect say the rest.
 * Returns { f, seen, origin, close }: the fetch that reaches it as https://tides.example-harbour.com, and every request it saw.
 */
async function harbour(o = {}) {
  const seen = [];
  const server = createServer(async (req, res) => {
    let raw = '';
    for await (const c of req) raw += c;
    const body = raw ? JSON.parse(raw) : null, path = req.url;
    seen.push({ method: req.method, path, headers: req.headers, body });
    const send = (status, text, headers = {}) => { res.writeHead(status, headers); res.end(text); };
    if (path === '/robots.txt') return o.robots ? send(200, o.robots, { 'content-type': 'text/plain' }) : send(404, 'no');
    if (path === '/llms.txt') return o.llms === null ? send(404, 'no') : send(200, o.llms ?? GUIDE, { 'content-type': o.llmsType ?? 'text/plain' });
    if (path.startsWith('/.well-known/oauth-protected-resource')) return o.resource ? send(200, JSON.stringify(o.resource), { 'content-type': 'application/json' }) : send(404, 'no');
    if (path !== '/mcp') return send(404, 'no');
    if (o.redirect) return send(302, '', { location: o.redirect });
    if (o.wall && !(o.key && req.headers.authorization === `Bearer ${o.key}`)) return send(o.wall, '{"error":"sign in first"}', o.challenge ? { 'www-authenticate': o.challenge } : {});
    if (req.method === 'DELETE') return send(204, '');
    const refuse = (status) => send(status, JSON.stringify({ jsonrpc: '2.0', id: body?.id ?? null, error: { code: -32601, message: 'Method not found' } }), { 'content-type': 'application/json' });
    const answer = (result, headers = {}) => {
      const json = JSON.stringify({ jsonrpc: '2.0', id: body.id, result });
      if (!o.sse) return send(200, json, { 'content-type': 'application/json', ...headers });
      res.writeHead(200, { 'content-type': 'text/event-stream', ...headers });
      res.write(': ping\n\nevent: message\ndata: {"jsonrpc":"2.0","method":"notifications/message","params":{"level":"info"}}\n\n'); // an event that is not the answer comes first
      res.write(`event: message\ndata: ${json}\n\n`);
      if (!o.open) res.end(); // o.open: the stream is kept open after its answer, as some servers keep it
    };
    const named = req.headers['mcp-protocol-version'] === MODERN && req.headers['mcp-method'] === body?.method && body?.params?._meta?.[VERSION_KEY] === MODERN;
    if (body?.method === 'initialize') return o.legacy === false ? refuse(400) : answer({ protocolVersion: '2025-06-18', capabilities: { tools: {} }, serverInfo: INFO, instructions: INSTRUCTIONS, ...o.init }, { 'mcp-session-id': 's1' });
    if (body?.method === 'server/discover') {
      if (o.modern === false) return refuse(200); // an older server: a JSON-RPC error, which is an answer but no result
      if (!named) return refuse(400);
      return answer({ supportedVersions: o.legacy === false ? [MODERN] : [MODERN, '2025-11-25', '2025-06-18'], capabilities: { tools: {} }, instructions: INSTRUCTIONS, _meta: { 'io.modelcontextprotocol/serverInfo': INFO } });
    }
    if (body?.method === 'tools/list') {
      // The older revision carries the session of the handshake; the new one names its version in two headers and in params._meta.
      if (o.legacy === false ? !named : req.headers['mcp-session-id'] !== 's1') return refuse(400);
      return answer(o.tools === false ? {} : { tools: o.tools ?? TOOLS });
    }
    return refuse(400);
  });
  await new Promise((ok) => server.listen(0, '127.0.0.1', ok));
  const origin = `http://127.0.0.1:${server.address().port}`;
  const f = (url, init = {}) => {
    assert.ok(String(url).startsWith(`${HOST}/`), `only the host that was named is called, not ${url}`);
    assert.equal(init.redirect, String(url).endsWith('/robots.txt') ? 'follow' : 'manual', 'no redirect is followed, except for robots.txt, as RFC 9309 asks');
    return fetch(origin + String(url).slice(HOST.length), init);
  };
  const close = () => new Promise((ok) => { server.closeAllConnections(); server.close(ok); });
  return { f, seen, origin, close };
}
/** One check of one pretend server. */
async function checked(o = {}, target = U) { const h = await harbour(o); try { return { r: await checkAgent(target, h.f), seen: h.seen }; } finally { await h.close(); } }
const row = (r, name) => r.checks.find((c) => c.check === name);
const points = (r) => Object.fromEntries(r.checks.map((c) => [c.check, c.points]));

test('only a public https address with a host name is called: never plain http, an IP, a local name, a port or credentials', () => {
  const ok = checkTarget(' https://tides.example-harbour.com/mcp#tools ');
  assert.equal(ok.url.href, 'https://tides.example-harbour.com/mcp'); // trimmed, and without the fragment
  for (const bad of ['', 'not a url', 'http://tides.example-harbour.com/mcp', 'https://127.0.0.1/mcp', 'https://10.0.0.5/mcp', 'https://[::1]/mcp', 'https://localhost/mcp', 'https://intranet/mcp', 'https://db.internal/mcp', 'https://printer.local/mcp', 'https://a.example-harbour.com:8443/mcp', 'https://user:pw@a.example-harbour.com/mcp', 'https://169.254.169.254/latest/meta-data', 'ftp://a.example-harbour.com/x', `https://a.example-harbour.com/${'x'.repeat(300)}`, null, undefined, 5]) {
    assert.match(checkTarget(bad).error, /^url: /, String(bad));
  }
  assert.equal(checkTarget('http://tides.example-harbour.com/mcp').error, 'url: https only');
  assert.equal(checkTarget('https://127.0.0.1/mcp').error, 'url: a public host name, not an IP address');
  // On your own machine no host is "PazAIr's own": the rule of PazAIr's server is a function, and here it says no.
  assert.equal(checkTarget('https://pazair.ch/mcp').url.href, 'https://pazair.ch/mcp');
  assert.match(checkTarget('https://pazair.ch/mcp', (u) => new URL(u).hostname === 'pazair.ch').error, /your own server, not PazAIr/);
});

test('a dual-era server that does everything an agent reads first scores 100 and an A, politely asked', async () => {
  const { r, seen } = await checked();
  assert.equal(r.score, 100); assert.equal(r.grade, 'A'); assert.equal(r.url, U.href);
  assert.equal(r.checks.length, 11);
  assert.ok(r.checks.every((c) => c.ok && c.points === c.of && !('fix' in c)), 'a row with all its points names no fix');
  assert.equal(r.checks.reduce((s, c) => s + c.of, 0), 100, 'the rows add up to 100');
  assert.deepEqual(points(r), {
    'answers initialize over https': 25, 'speaks a current protocol version': 5, 'answers the 2026-07-28 revision': 10, 'names itself': 5,
    'tells the agent what it is for': 10, 'lists its tools without a key': 10, 'every tool says what it does': 10,
    'every parameter has a type and a description': 5, 'its list of tools is light to carry': 10, 'says where to sign in': 5, 'has a guide for models at /llms.txt': 5,
  });
  assert.equal(row(r, 'answers the 2026-07-28 revision').found, 'yes: server/discover names 2026-07-28, 2025-11-25, 2025-06-18');
  assert.equal(row(r, 'says where to sign in').found, 'open: the first calls need no sign-in');
  assert.deepEqual(r.server, { name: 'tides', version: '1.2.0', protocol: '2025-06-18', tools: 3, tokens: Math.ceil(JSON.stringify(TOOLS).length / 4), modern: true });
  // Polite: every request names the check, the handshake's session is carried to tools/list and closed at the end.
  assert.ok(seen.length >= 5 && seen.every((q) => q.headers['user-agent'] === CHECK_UA), 'every request names itself');
  assert.equal(CHECK_UA, 'PazAIr-check/1 (+https://pazair.ch/check)');
  assert.deepEqual(seen.filter((q) => q.path === '/mcp').map((q) => q.body?.method ?? q.method).sort(), ['DELETE', 'initialize', 'server/discover', 'tools/list']);
  assert.equal(seen.find((q) => q.body?.method === 'tools/list').headers['mcp-session-id'], 's1');
  assert.equal(seen.find((q) => q.method === 'DELETE').headers['mcp-session-id'], 's1');
  assert.equal(seen.at(-1).method, 'DELETE', 'the session is closed last');
  assert.ok(!seen.some((q) => q.path.startsWith('/.well-known/')), 'an open server is not asked where to sign in');
});

test('a server of the older revisions only loses exactly the 10 points of the 2026-07-28 row', async () => {
  const { r } = await checked({ modern: false });
  assert.equal(r.score, 90); assert.equal(r.grade, 'A');
  const lost = r.checks.filter((c) => !c.ok);
  assert.deepEqual(lost.map((c) => [c.check, c.points, c.of]), [['answers the 2026-07-28 revision', 0, 10]]);
  assert.equal(lost[0].found, 'no: server/discover gave no supportedVersions');
  assert.match(lost[0].fix, /MCP 2026-07-28 has no handshake: a client opens with server\/discover/);
  assert.equal(r.server.modern, false);
});

test('a server of the new revision only (no initialize) still gets the points of the first call, asked the new way', async () => {
  const { r, seen } = await checked({ legacy: false });
  assert.equal(r.score, 100); assert.equal(r.grade, 'A');
  assert.equal(row(r, 'answers initialize over https').points, 25);
  assert.equal(row(r, 'answers initialize over https').found, 'yes, as 2026-07-28 (server/discover, no handshake)');
  assert.equal(row(r, 'speaks a current protocol version').found, '2026-07-28');
  assert.equal(row(r, 'names itself').found, 'tides 1.2.0'); // from _meta["io.modelcontextprotocol/serverInfo"] of server/discover
  assert.equal(row(r, 'lists its tools without a key').found, '3 tools');
  assert.deepEqual(r.server, { name: 'tides', version: '1.2.0', protocol: '2026-07-28', tools: 3, tokens: Math.ceil(JSON.stringify(TOOLS).length / 4), modern: true });
  // The list was asked for without a session: the version stands in two headers and in params._meta.
  const list = seen.find((q) => q.body?.method === 'tools/list');
  assert.equal(list.headers['mcp-protocol-version'], MODERN); assert.equal(list.headers['mcp-method'], 'tools/list');
  assert.equal(list.body.params._meta[VERSION_KEY], MODERN); assert.equal(list.headers['mcp-session-id'], undefined);
  const disc = seen.find((q) => q.body?.method === 'server/discover');
  assert.equal(disc.headers['mcp-method'], 'server/discover'); assert.equal(disc.body.params._meta[VERSION_KEY], MODERN);
  assert.ok(!seen.some((q) => q.method === 'DELETE'), 'no session was opened, so none is closed');
});

test('a 401 that names its resource_metadata: the grade is "closed", and the sign-in row has 5 of 5', async () => {
  const { r, seen } = await checked({ wall: 401, challenge: `Bearer resource_metadata="${HOST}/.well-known/oauth-protected-resource"` });
  assert.equal(r.grade, 'closed'); assert.equal(r.score, 8 + 5 + 5); assert.equal(r.server, undefined);
  const door = row(r, 'says where to sign in');
  assert.equal(door.points, 5); assert.equal(door.of, 5); assert.equal(door.ok, true); assert.equal(door.found, 'the 401 names its resource_metadata');
  const first = row(r, 'answers initialize over https');
  assert.equal(first.points, 8); assert.equal(first.found, 'HTTP 401, no JSON-RPC result'); assert.match(first.fix, /without a key learns nothing/);
  assert.equal(row(r, 'answers the 2026-07-28 revision').found, 'no answer');
  assert.ok(!seen.some((q) => q.body?.method === 'tools/list'), 'no list is asked of a server that turned the first call away');
  assert.ok(!seen.some((q) => q.path.startsWith('/.well-known/')), 'the 401 already said where to sign in');
  assert.match(sayCheck(r), /: closed, 18 of 100\.\n"closed" is not a mark: the server asks for sign-in before the first call/);
});

test('a 401 without it: 0 of 5 when no document says where to sign in, 3 of 5 when the document is there but not pointed to', async () => {
  const bare = await checked({ wall: 401 });
  const door = row(bare.r, 'says where to sign in');
  assert.equal(door.points, 0); assert.equal(door.found, 'HTTP 401 without a pointer to where to sign in'); assert.match(door.fix, /WWW-Authenticate: Bearer resource_metadata=/);
  assert.equal(bare.r.grade, 'closed'); assert.equal(bare.r.score, 8 + 0 + 5);
  // Both places of RFC 9728 were asked, the one with the path of the endpoint first.
  assert.deepEqual(bare.seen.filter((q) => q.path.startsWith('/.well-known/')).map((q) => q.path), ['/.well-known/oauth-protected-resource/mcp', '/.well-known/oauth-protected-resource']);
  const doc = await checked({ wall: 403, resource: { resource: `${HOST}/mcp`, authorization_servers: ['https://login.example-harbour.com'] } });
  assert.equal(row(doc.r, 'says where to sign in').points, 3);
  assert.equal(row(doc.r, 'says where to sign in').found, 'the document at /.well-known/oauth-protected-resource is there, but the 401 does not point to it');
  assert.equal(doc.r.grade, 'closed');
  // A 403 that names its resource_metadata is called a 403.
  assert.equal(row((await checked({ wall: 403, challenge: 'Bearer resource_metadata="https://tides.example-harbour.com/.well-known/oauth-protected-resource"' })).r, 'says where to sign in').found, 'the 403 names its resource_metadata');
  // A challenge that names no resource_metadata is not a pointer.
  assert.equal(row((await checked({ wall: 401, challenge: 'Bearer realm="tides"' })).r, 'says where to sign in').points, 0);
});

test('an event stream that stays open after its answer is still read, without waiting for its end', async () => {
  const began = Date.now();
  const { r, seen } = await checked({ sse: true, open: true });
  assert.equal(r.score, 100); assert.equal(r.grade, 'A');
  assert.ok(Date.now() - began < CHECK_TIMEOUT_MS / 2, 'the answer was taken when it arrived');
  assert.equal(seen.at(-1).method, 'DELETE');
  // A stream that ends by itself reads the same. In both, a notification comes before the answer and is passed over.
  assert.equal((await checked({ sse: true })).r.score, 100);
  assert.equal((await checked({ sse: true, open: true, legacy: false })).r.score, 100);
});

test('a list of tools over 16,000 tokens gets 0 of 10 on the weight row; the steps are 4,000, 8,000 and 16,000', async () => {
  const heavy = Array.from({ length: 40 }, (_, i) => tool(`tool_${i}`, `Does one thing well and says what it costs. ${'It repeats its schema in words. '.repeat(55)}`));
  const tokens = Math.ceil(JSON.stringify(heavy).length / 4);
  assert.ok(tokens > TOKENS_HEAVY);
  const { r } = await checked({ tools: heavy });
  const weight = row(r, 'its list of tools is light to carry');
  assert.equal(weight.points, 0); assert.equal(weight.of, 10);
  assert.equal(weight.found, `about ${tokens.toLocaleString('en-US')} tokens for 40 tools, before the first call`);
  assert.match(weight.fix, /Up to 4,000 tokens is light\. Offer a short core list/);
  assert.equal(r.score, 90, 'only the weight row lost points'); assert.equal(r.server.tokens, tokens);
  for (const [tokens, want] of [[TOKENS_LIGHT, 10], [TOKENS_LIGHT + 1, 7], [TOKENS_FAIR, 7], [TOKENS_FAIR + 1, 4], [TOKENS_HEAVY, 4], [TOKENS_HEAVY + 1, 0]]) {
    const c = row((await checked({ tools: weighing(tokens) })).r, 'its list of tools is light to carry');
    assert.equal(c.points, want, `${tokens} tokens`); assert.ok(c.found.startsWith(`about ${tokens.toLocaleString('en-US')} tokens for 3 tools`));
  }
});

test('each thing that is missing costs its points and names its fix; the grade follows the score', async () => {
  // Bare: an old protocol version, a name without a version, no instructions, one tool without a description, a parameter without a type, no guide.
  const { r } = await checked({ modern: false, llms: null, init: { protocolVersion: '2024-11-05', serverInfo: { name: 'x' }, instructions: undefined }, tools: [{ name: 'go', inputSchema: { properties: { a: {} } } }] });
  assert.deepEqual(points(r), {
    'answers initialize over https': 25, 'speaks a current protocol version': 2, 'answers the 2026-07-28 revision': 0, 'names itself': 3,
    'tells the agent what it is for': 0, 'lists its tools without a key': 10, 'every tool says what it does': 0,
    'every parameter has a type and a description': 0, 'its list of tools is light to carry': 10, 'says where to sign in': 5, 'has a guide for models at /llms.txt': 0,
  });
  assert.equal(r.score, 55); assert.equal(r.grade, 'D');
  assert.ok(r.checks.every((c) => c.ok === (c.points === c.of) && (c.ok ? !('fix' in c) : c.fix.length > 20)));
  assert.match(row(r, 'tells the agent what it is for').fix, /first thing a model reads/);
  // The grades: A from 90, B from 75, C from 60, D from 40, else F (90 is the server of the older revisions above).
  const graded = async (o) => { const x = (await checked({ modern: false, ...o })).r; return [x.score, x.grade]; };
  const dumb = [tool('a', 'short', { a: {} }), tool('b', 'short', { b: {} })]; // no description that says anything, no parameter with a type
  assert.deepEqual(await graded({ llms: null }), [85, 'B']);
  // A guide the server itself calls JSON or HTML is none, nor is one that is JSON: a server that answers every address the same way has no guide.
  assert.deepEqual(await graded({ llmsType: 'application/json' }), [85, 'B']);
  assert.deepEqual(await graded({ llmsType: 'text/html; charset=utf-8' }), [85, 'B']);
  assert.deepEqual(await graded({ llms: '{"error":"' + 'x'.repeat(150) + '"}' }), [85, 'B']);
  assert.deepEqual(await graded({ llmsType: 'text/markdown; charset=utf-8' }), [90, 'A']);
  assert.deepEqual(await graded({ llms: null, init: { instructions: 'Tides.' }, tools: [tool('a'), tool('b', 'short')] }), [75, 'B']);
  assert.deepEqual(await graded({ llms: null, init: { instructions: undefined }, tools: [tool('a'), tool('b', 'short')] }), [70, 'C']);
  assert.deepEqual(await graded({ llms: null, init: { instructions: undefined }, tools: dumb }), [60, 'C']);
  assert.deepEqual(await graded({ llms: null, init: { instructions: undefined, serverInfo: { name: 'x' } }, tools: dumb }), [58, 'D']);
  assert.deepEqual(await graded({ init: { instructions: undefined, serverInfo: undefined }, tools: false }), [40, 'D']);
  assert.deepEqual(await graded({ llms: null, init: { instructions: undefined, serverInfo: undefined }, tools: false }), [35, 'F']);
  // An empty list is a list: its row has its points, the rows about its tools have none.
  assert.deepEqual(Object.values(points((await checked({ tools: [] })).r)).slice(5, 9), [10, 0, 5, 0]);
  // A web page at /llms.txt is no guide, and neither is one line.
  assert.equal(row((await checked({ llms: `<!doctype html><html>${'x'.repeat(200)}` })).r, 'has a guide for models at /llms.txt').points, 0);
  assert.equal(row((await checked({ llms: 'Tides.' })).r, 'has a guide for models at /llms.txt').points, 0);
});

test('what cannot be reached is a result with the reason, never an error: a redirect, silence, a broken connection', async () => {
  const red = await checked({ redirect: `${HOST}/elsewhere` });
  assert.equal(row(red.r, 'answers initialize over https').found, 'redirect (HTTP 302), not followed');
  assert.equal(red.r.score, 5); assert.equal(red.r.grade, 'F'); // the guide at /llms.txt, nothing else
  // A server that did not answer is not called open: the sign-in row has no points either.
  assert.deepEqual([row(red.r, 'says where to sign in').points, row(red.r, 'says where to sign in').found], [0, 'no answer']);
  assert.ok(!red.seen.some((q) => q.path === '/elsewhere'), 'the redirect was not followed');
  const silent = await checkAgent(U, async () => { const e = new Error('timeout'); e.name = 'TimeoutError'; throw e; });
  assert.equal(silent.score, 0); assert.equal(silent.grade, 'F'); assert.equal(silent.checks[0].found, 'no answer within 6 seconds');
  assert.ok(silent.checks.every((c) => c.points === 0 && !c.ok && c.fix), 'nothing answered, so no row has a point');
  const down = await checkAgent(U, async () => { throw new TypeError('fetch failed'); });
  assert.equal(down.checks[0].found, 'the connection failed'); assert.equal(down.server, undefined);
});

test('robots.txt: a group for PazAIr-check is kept to always, the group for everyone only where the check comes unasked', async () => {
  assert.equal(robotsRefuses('User-agent: PazAIr-check\nDisallow: /', '/mcp'), true);
  assert.equal(robotsRefuses('User-agent: PazAIr-check\nDisallow: /', '/mcp', true), true);
  assert.equal(robotsRefuses('User-agent: *\nDisallow: /', '/mcp'), false);
  assert.equal(robotsRefuses('User-agent: *\nDisallow: /', '/mcp', false), false);
  assert.equal(robotsRefuses('User-agent: *\nDisallow: /', '/mcp', true), true);
  // Its own group decides, whatever the group for everyone says.
  assert.equal(robotsRefuses('User-agent: *\nDisallow: /\n\nUser-agent: PazAIr-check\nAllow: /', '/mcp', true), false);
  assert.equal(robotsRefuses('User-agent: *\nAllow: /\n\nUser-agent: pazair-check/1\nDisallow: /mcp', '/mcp', true), true);
  // The longest rule wins, Allow before Disallow on a tie (RFC 9309); an empty Disallow refuses nothing.
  const some = 'User-agent: GPTBot\r\nUser-agent: PazAIr-check # the check of pazair.ch\r\nDisallow: /\r\nAllow: /mcp\r\n';
  assert.equal(robotsRefuses(some, '/mcp'), false); assert.equal(robotsRefuses(some, '/private/mcp'), true);
  assert.equal(robotsRefuses('User-agent: PazAIr-check\nDisallow: /mcp\nAllow: /mcp', '/mcp'), false);
  assert.equal(robotsRefuses('User-agent: PazAIr-check\nDisallow:', '/mcp'), false);
  assert.equal(robotsRefuses('', '/mcp', true), false); assert.equal(robotsRefuses('Sitemap: https://x/sitemap.xml', '/mcp', true), false);
  // The marks of RFC 9309: * stands for anything, $ for the end of the address.
  assert.equal(robotsRefuses('User-agent: *\nAllow: /$\nDisallow: /', '/mcp', true), true); assert.equal(robotsRefuses('User-agent: *\nAllow: /$\nDisallow: /', '/', true), false);
  assert.equal(robotsRefuses('User-agent: *\nDisallow: /\nAllow: /*.html', '/mcp', true), true); assert.equal(robotsRefuses('User-agent: *\nDisallow: /\nAllow: /*.html', '/a/b.html', true), false);
  assert.equal(robotsRefuses('User-agent: PazAIr-check\nDisallow: /*/mcp$', '/v1/mcp'), true); assert.equal(robotsRefuses('User-agent: PazAIr-check\nDisallow: /*/mcp$', '/v1/mcp/x'), false);
  // A file the server cannot give refuses everything; a host that cannot be reached refuses only where the check comes unasked.
  const gives = (status) => async () => new Response('x', { status }), gone = async () => { throw new Error('down'); };
  assert.equal(await checkRefused(U, gives(503)), true); assert.equal(await checkRefused(U, gives(404)), false); assert.equal(await checkRefused(U, gone), false); assert.equal(await checkRefused(U, gone, true), true);
  // Read from the host: no file, or a web page in its place, refuses nothing.
  const says = async (robots, general) => { const h = await harbour({ robots }); try { return await checkRefused(U, h.f, general); } finally { await h.close(); } };
  assert.equal(await says('User-agent: PazAIr-check\nDisallow: /'), true);
  assert.equal(await says('User-agent: *\nDisallow: /'), false);
  assert.equal(await says('User-agent: *\nDisallow: /', true), true);
  assert.equal(await says(null), false);
  assert.equal(await says('<!DOCTYPE html><html><body>User-agent: PazAIr-check\nDisallow: /</body></html>'), false);
});

test('a host that asks not to be checked is not called: only its robots.txt was read', async () => {
  const h = await harbour({ robots: 'User-agent: PazAIr-check\nDisallow: /' });
  try {
    const r = await checkMcpServer(U.href, { fetch: h.f });
    assert.equal(r.refused, true); assert.equal(r.url, U.href); assert.ok(!('score' in r) && !('grade' in r));
    assert.match(sayCheck(r), /not checked\. The robots\.txt of tides\.example-harbour\.com asks PazAIr-check not to call this address/);
    assert.match(checkMarkdown(r), /### PazAIr check: not checked/);
    assert.deepEqual(h.seen.map((q) => `${q.method} ${q.path}`), ['GET /robots.txt']);
    assert.equal(h.seen[0].headers['user-agent'], CHECK_UA);
  } finally { await h.close(); }
  // An address that is refused is not called at all, not even for robots.txt.
  const none = await harbour();
  try { assert.equal((await checkMcpServer('http://tides.example-harbour.com/mcp', { fetch: none.f })).error, 'url: https only'); assert.equal(none.seen.length, 0); } finally { await none.close(); }
  // The group for everyone does not stop an owner who checks their own server.
  const all = await harbour({ robots: 'User-agent: *\nDisallow: /' });
  try { const r = await checkMcpServer(U.href, { fetch: all.f }); assert.equal(r.score, 100); assert.match(r.what, /Not a certificate and not a security audit/); assert.ok(!('sent_headers' in r)); } finally { await all.close(); }
});

test('an owner\'s header opens a server behind a key, and is sent to the address that was given and nowhere else', async () => {
  const wall = { wall: 401, key: 'tide-key-1', challenge: 'Bearer realm="tides"' };
  const shut = await harbour(wall);
  try { assert.equal((await checkMcpServer(U.href, { fetch: shut.f })).grade, 'closed'); } finally { await shut.close(); }
  const h = await harbour(wall);
  try {
    const r = await checkMcpServer(U.href, { fetch: h.f, headers: { authorization: 'Bearer tide-key-1' } });
    assert.equal(r.score, 100); assert.equal(r.grade, 'A'); assert.deepEqual(r.sent_headers, ['authorization']);
    for (const q of h.seen) assert.equal(q.headers.authorization, q.path === '/mcp' ? 'Bearer tide-key-1' : undefined, `${q.method} ${q.path}`);
    assert.deepEqual(h.seen.filter((q) => q.path !== '/mcp').map((q) => q.path).sort(), ['/llms.txt', '/robots.txt']);
    assert.equal(h.seen.filter((q) => q.path === '/mcp').length, 4); // initialize, server/discover, tools/list and the DELETE that closes the session
    assert.ok(h.seen.every((q) => q.headers['user-agent'] === CHECK_UA));
    // The answer says that a header was sent, by name; the key itself is in no output.
    assert.match(sayCheck(r), /Sent with every call to the address: authorization\. The rows say how the server answers with that header/);
    assert.ok(![JSON.stringify(r), sayCheck(r), checkMarkdown(r)].some((s) => s.includes('tide-key-1')), 'the key never comes back');
  } finally { await h.close(); }
  // The same rule for a caller of the library: a header the check sets itself is refused before anything is called, and names are lower-cased.
  const lib = await harbour(wall);
  try {
    assert.equal((await checkMcpServer(U.href, { fetch: lib.f, headers: { 'User-Agent': 'mine' } })).error, 'header: user-agent is set by the check itself');
    assert.equal(lib.seen.length, 0);
    assert.deepEqual((await checkMcpServer(U.href, { fetch: lib.f, headers: { Authorization: 'Bearer tide-key-1' } })).sent_headers, ['authorization']);
  } finally { await lib.close(); }
  // sendOnlyTo by itself: the same address gets the header, a different path, query or host does not, and the check's own headers stand.
  const got = [];
  const f = sendOnlyTo(async (url, init) => { got.push([url, init?.headers ?? {}]); }, U.href, { authorization: 'Bearer k', 'user-agent': 'someone else' });
  await f(U.href, { headers: { 'user-agent': CHECK_UA } }); await f(`${HOST}/llms.txt`, { headers: { 'user-agent': CHECK_UA } }); await f(`${U.href}?x=1`); await f('https://other.example-harbour.com/mcp');
  assert.deepEqual(got[0][1], { authorization: 'Bearer k', 'user-agent': CHECK_UA });
  assert.deepEqual(got.slice(1).map((g) => g[1]), [{ 'user-agent': CHECK_UA }, {}, {}]);
  // "Name: value" from the command line.
  assert.deepEqual(parseHeader('Authorization: Bearer a:b=c'), { name: 'authorization', value: 'Bearer a:b=c' });
  assert.deepEqual(parseHeader(' X-Api-Key :k1 '), { name: 'x-api-key', value: 'k1' });
  for (const bad of ['', 'no colon', ': value', 'Name:', 'Na me: v', 'X-Key: line\nbreak', 'User-Agent: mine', 'Content-Type: text/plain', 'Mcp-Session-Id: s', 'Host: other', undefined]) assert.match(parseHeader(bad).error, /^header: /, String(bad));
});

test('what a server says about itself is data: it cannot start a line in a log or draw a link in a summary', async () => {
  const name = 'tides\n::error::x\r|`y`<b>[a](https://e.example-harbour.com)'; // 58 characters: a name is cut at 60
  const { r } = await checked({ init: { serverInfo: { name, version: '1' } } });
  assert.equal(r.score, 100);
  const said = sayCheck(r).split('\n');
  assert.equal(said.length, 1 + 11 + 1, 'one line for the grade, one per row, one that says what this is');
  assert.ok(!said.some((l) => /^\s*::/.test(l)), 'no line begins with a workflow command');
  assert.equal(said[4], '   5/5   names itself: tides ::error::x |`y`<b>[a](https://e.example-harbour.com) 1');
  const md = checkMarkdown(r).split('\n');
  const rows = md.filter((l) => l.startsWith('| '));
  assert.equal(rows.length, 1 + 11); // the head and one row per check
  const named = rows.find((l) => l.startsWith('| names itself '));
  assert.equal(named, '| names itself | 5/5 | `tides ::error::x \\|\'y\'<b>[a](https://e.example-harbour.com) 1` |  |');
  for (const l of rows) assert.equal(l.replace(/\\\|/g, '').split('|').length, 6, 'four cells in every row');
  assert.match(md[0], /^### PazAIr check: grade A, 100 of 100$/);
  assert.ok(md.some((l) => l.includes('Not a certificate and not a security audit. The same check runs at <https://pazair.ch/check>.')));
  // A row that lost points has its fix in the last cell.
  const lost = checkMarkdown((await checked({ modern: false })).r);
  assert.match(lost, /\| answers the 2026-07-28 revision \| 0\/10 \| `no: server\/discover gave no supportedVersions` \| MCP 2026-07-28 has no handshake/);
  assert.match(lost, /params\.\\_meta/);
});

// ---- The command line, run as a process: the same file `npx pazair-verify check` runs, its fetch carried to the test's server ----
const CLI = fileURLToPath(new URL('../bin/cli.js', import.meta.url)), REROUTE = new URL('./support/reroute.mjs', import.meta.url).href;
const cli = (origin, args, env = {}) => new Promise((done) => execFile(process.execPath, ['--import', REROUTE, CLI, ...args], { env: { ...process.env, PAZAIR_TEST_ORIGIN: origin, GITHUB_STEP_SUMMARY: '', GITHUB_OUTPUT: '', ...env } }, (err, stdout, stderr) => done({ code: err ? err.code : 0, stdout, stderr })));

test('npx pazair-verify check: the report, --json, --min and the exit codes 0, 1 and 2', async () => {
  const h = await harbour({ modern: false });
  try {
    const plain = await cli(h.origin, ['check', U.href]);
    assert.equal(plain.code, 0, plain.stderr);
    const lines = plain.stdout.trimEnd().split('\n');
    assert.equal(lines[0], 'https://tides.example-harbour.com/mcp: grade A, 90 of 100.');
    assert.equal(lines[1], '  25/25  answers initialize over https: yes');
    assert.equal(lines[3], '   0/10  answers the 2026-07-28 revision: no: server/discover gave no supportedVersions');
    assert.match(lines[4], /^ {9}fix: MCP 2026-07-28 has no handshake/);
    assert.equal(lines.length, 1 + 11 + 1 + 1);
    assert.equal(lines.at(-1), 'PazAIr\'s own list of what an agent reads first when it meets an MCP server. Not a certificate and not a security audit. The same check runs at https://pazair.ch/check.');
    // --json: the raw result and nothing else.
    const raw = await cli(h.origin, ['check', U.href, '--json']);
    assert.equal(raw.code, 0);
    const j = JSON.parse(raw.stdout);
    assert.equal(j.score, 90); assert.equal(j.grade, 'A'); assert.equal(j.url, U.href); assert.equal(j.checks.length, 11); assert.equal(j.server.tools, 3);
    assert.match(j.what, /Not a certificate and not a security audit/);
    // --min: 1 below it, 0 at it; without it a low score is still exit 0.
    const below = await cli(h.origin, ['check', U.href, '--min=91']);
    assert.equal(below.code, 1); assert.match(below.stdout, /grade A, 90 of 100/); assert.match(below.stdout, /The score 90 is below the minimum of 91\.\n$/);
    assert.equal((await cli(h.origin, ['check', '--min', '90', U.href])).code, 0);
    assert.equal((await cli(h.origin, ['check', U.href, '--min=0'])).code, 0);
    // 2: an address that is refused, and usage. Nothing is called for either.
    const before = h.seen.length;
    for (const [args, says] of [[['check', 'http://127.0.0.1:8080/mcp'], /^url: https only$/m], [['check', 'https://localhost/mcp'], /^url: a public host name/m], [['check'], /^Usage: /m], [['check', U.href, '--min=101'], /^--min: a whole number from 0 to 100/m], [['check', U.href, '--header', 'User-Agent: mine'], /^header: user-agent is set by the check itself/m], [['check', U.href, '--loud'], /^check: unknown option --loud/m]]) {
      const bad = await cli(h.origin, args);
      assert.equal(bad.code, 2, args.join(' ')); assert.match(bad.stderr, says); assert.equal(bad.stdout, '');
    }
    assert.equal(h.seen.length, before);
    assert.match((await cli(h.origin, ['check', '--help'])).stdout, /--header "Name: value" {3}for a server behind a key; may be given more than once\. The value is sent only to the address you give/);
  } finally { await h.close(); }
});

test('npx pazair-verify check: a host that asks not to be checked ends with 0 and no call; --header reaches a server behind a key', async () => {
  const quiet = await harbour({ robots: 'User-agent: PazAIr-check\nDisallow: /' });
  try {
    const r = await cli(quiet.origin, ['check', U.href, '--min=100']);
    assert.equal(r.code, 0); assert.match(r.stdout, /not checked\. The robots\.txt of tides\.example-harbour\.com asks PazAIr-check not to call this address/);
    assert.deepEqual(quiet.seen.map((q) => q.path), ['/robots.txt']);
  } finally { await quiet.close(); }
  const keyed = await harbour({ wall: 401, key: 'tide-key-1' });
  try {
    const shut = await cli(keyed.origin, ['check', U.href]);
    assert.equal(shut.code, 0); assert.match(shut.stdout, /: closed, 13 of 100\.\n"closed" is not a mark/);
    const open = await cli(keyed.origin, ['check', U.href, '--header', 'Authorization: Bearer tide-key-1', '--min=100']);
    assert.equal(open.code, 0, open.stdout); assert.match(open.stdout, /grade A, 100 of 100/); assert.match(open.stdout, /Sent with every call to the address: authorization\./);
    assert.ok(!open.stdout.includes('tide-key-1'));
    assert.equal((await cli(keyed.origin, ['check', '-H', 'Authorization: Bearer tide-key-1', U.href, '--json'])).code, 0);
  } finally { await keyed.close(); }
});

test('npx pazair-verify check --github: the table in the job summary, score and grade as outputs, an error line below the minimum', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'pazair-check-')), summary = join(dir, 'summary.md'), output = join(dir, 'output.txt');
  const h = await harbour({ modern: false });
  try {
    writeFileSync(summary, ''); writeFileSync(output, '');
    const env = { GITHUB_STEP_SUMMARY: summary, GITHUB_OUTPUT: output };
    const ok = await cli(h.origin, ['check', U.href, '--min=0', '--github'], env);
    assert.equal(ok.code, 0, ok.stderr); assert.match(ok.stdout, /grade A, 90 of 100/); assert.doesNotMatch(ok.stdout + ok.stderr, /::error/);
    assert.equal(readFileSync(output, 'utf8'), 'score=90\ngrade=A\n');
    const md = readFileSync(summary, 'utf8');
    assert.match(md, /^### PazAIr check: grade A, 90 of 100\n\n`https:\/\/tides\.example-harbour\.com\/mcp`\n\n\| Check \| Points \| Found \| How to fix \|\n\|---\|---\|---\|---\|\n\| answers initialize over https \| 25\/25 \| `yes` \|  \|\n/);
    assert.equal(md.split('\n').filter((l) => l.startsWith('| ')).length, 12);
    writeFileSync(summary, ''); writeFileSync(output, '');
    const low = await cli(h.origin, ['check', U.href, '--min=95', '--github'], env);
    assert.equal(low.code, 1); assert.match(low.stdout, /The score 90 is below the minimum of 95\.\n$/); assert.match(low.stderr, /^::error title=PazAIr check::The score 90 is below the minimum of 95\.$/m);
    const both = await cli(h.origin, ['check', U.href, '--min=95', '--github', '--json'], env);
    assert.equal(both.code, 1); assert.equal(JSON.parse(both.stdout).score, 90); // stdout stays the result alone
    assert.equal(readFileSync(output, 'utf8'), 'score=90\ngrade=A\n'.repeat(2)); assert.match(readFileSync(summary, 'utf8'), /The score 90 is below the minimum of 95\./);
    // Without the flag nothing is written, even inside GitHub Actions.
    writeFileSync(summary, ''); writeFileSync(output, '');
    await cli(h.origin, ['check', U.href], env);
    assert.equal(readFileSync(summary, 'utf8') + readFileSync(output, 'utf8'), '');
  } finally { await h.close(); rmSync(dir, { recursive: true, force: true }); }
});

test('the check is part of the package: the same functions from pazair-verify itself', () => {
  for (const name of ['checkTarget', 'checkAgent', 'checkRefused', 'robotsRefuses', 'checkMcpServer', 'sayCheck', 'checkMarkdown']) assert.equal(typeof api[name], 'function', name);
  assert.equal(api.CHECK_UA, CHECK_UA);
});
