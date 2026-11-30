// pazair-verify/check: the report card of https://pazair.ch/check for a public MCP server, run from your own machine or CI.
// It makes the calls every client makes first (initialize, server/discover, tools/list), reads /llms.txt on the same host
// and answers with a score of 100, what was found for every row, and how to fix each row that lost points.
// The rows, points, thresholds and texts are the ones PazAIr's own check uses; this file is its port, kept identical.
// PazAIr's own list of what an agent reads first, not a certificate and not a security audit.
// Nothing goes to PazAIr: every request leaves from here to the host you name. Polite by construction: it names itself
// (CHECK_UA), follows no redirect, closes the session it opened, and keeps to a robots.txt group for PazAIr-check.
// Zero dependencies: global fetch, Node 20+.

export const CHECK_TIMEOUT_MS = 6000, CHECK_MAX_BYTES = 1_000_000;
export const CHECK_UA = 'PazAIr-check/1 (+https://pazair.ch/check)';
const CURRENT = ['2025-06-18', '2025-11-25'], PREVIOUS = '2025-03-26';
/** The revision without a handshake (current since July 2026) and where a request names it. */
const MODERN = '2026-07-28', VERSION_KEY = 'io.modelcontextprotocol/protocolVersion';
/** What a list of tools may weigh before it gets points taken off, in tokens (characters of the JSON divided by four). */
export const TOKENS_LIGHT = 4000, TOKENS_FAIR = 8000, TOKENS_HEAVY = 16000;
/** What every answer says about itself. */
export const CHECK_WHAT = 'PazAIr\'s own list of what an agent reads first when it meets an MCP server. Not a certificate and not a security audit.';

/**
 * The address as it will be called, or the reason it is refused: public https with a host name, the standard port, no
 * credentials in it. `own` names addresses that are never checked (PazAIr's server refuses itself); here nothing is.
 */
export function checkTarget(raw, own = () => false) {
  let u;
  try { u = new URL(String(raw ?? '').trim()); } catch { return { error: 'url: the full https address of the MCP endpoint, e.g. https://example.com/mcp' }; }
  if (u.protocol !== 'https:') return { error: 'url: https only' };
  if (u.username || u.password) return { error: 'url: without user name or password' };
  if (u.port && u.port !== '443') return { error: 'url: the standard https port only' };
  const h = u.hostname.toLowerCase();
  if (!/^[a-z0-9-]+(\.[a-z0-9-]+)+$/.test(h) || /^[0-9.]+$/.test(h) || h.includes(':')) return { error: 'url: a public host name, not an IP address' };
  if (/(^|\.)(localhost|local|internal|lan|home|corp|test|invalid|example|onion)$/.test(h)) return { error: 'url: a public host name' };
  if (own(u.href)) return { error: 'url: your own server, not PazAIr; PazAIr\'s tools are at /tools' };
  if (u.href.length > 300) return { error: 'url: at most 300 characters' };
  u.hash = '';
  return { url: u };
}

/** 'closed' is not a mark: the server asks for sign-in before the first call, so only its door could be measured. */
const grade = (s) => (s >= 90 ? 'A' : s >= 75 ? 'B' : s >= 60 ? 'C' : s >= 40 ? 'D' : 'F');

/** A JSON-RPC answer as plain JSON or as the first data line of an event stream that carries one. */
function rpcOf(text) {
  try { return JSON.parse(text); } catch { /* event stream */ }
  for (const l of text.split(/\r?\n/)) {
    if (!l.startsWith('data:')) continue;
    try { const j = JSON.parse(l.slice(5).trim()); if (j && (j.result !== undefined || j.error !== undefined)) return j; } catch { /* next */ }
  }
  return null;
}

/**
 * The body, at most CHECK_MAX_BYTES. An event stream is left as soon as it carried the answer: some servers keep it
 * open, and waiting for its end would turn a server that answered into one that did not.
 */
async function read(r, cut = false) {
  if (!r.body || (!cut && Number(r.headers.get('content-length') ?? 0) > CHECK_MAX_BYTES)) { await r.body?.cancel().catch(() => {}); return ''; }
  const stream = (r.headers.get('content-type') ?? '').includes('text/event-stream'), reader = r.body.getReader(), dec = new TextDecoder();
  let t = '', done = 0, answer = '';
  try {
    for (;;) {
      const { done: end, value } = await reader.read();
      if (end) break;
      t += dec.decode(value, { stream: true });
      if (t.length > CHECK_MAX_BYTES) { t = cut ? t.slice(0, CHECK_MAX_BYTES) : ''; break; }
      if (!stream) continue;
      // Each event is looked at once, as it completes: a stream that never carries the answer costs no more than its length.
      const sep = /\r?\n\r?\n/g; sep.lastIndex = done;
      for (let m = sep.exec(t); m; m = sep.exec(t)) { const event = t.slice(done, m.index); done = sep.lastIndex; if (rpcOf(event)) { answer = event; break; } }
      if (answer) break;
    }
  } catch { /* what arrived, counts */ }
  await reader.cancel().catch(() => {});
  return answer || t;
}

async function rpc(f, url, method, params, o = {}) {
  const r = await f(url, {
    method: 'POST', redirect: 'manual', signal: AbortSignal.timeout(CHECK_TIMEOUT_MS),
    headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream', 'user-agent': CHECK_UA, ...(o.session ? { 'mcp-session-id': o.session } : {}), ...(o.modern ? { 'mcp-protocol-version': MODERN, 'mcp-method': method } : {}) },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params: o.modern ? { ...params, _meta: { [VERSION_KEY]: MODERN } } : params }),
  });
  const ok = r.status >= 200 && r.status < 300;
  if (!ok) await r.body?.cancel().catch(() => {});
  return { status: r.status, session: r.headers.get('mcp-session-id'), auth: r.headers.get('www-authenticate') ?? '', body: ok ? rpcOf(await read(r)) : null };
}

/** A document by GET. `plain` asks for text: an answer the server itself calls JSON or HTML is not one (a server that answers every address with the same page has no guide). */
const text = async (f, url, accept, plain = false) => {
  try {
    const r = await f(url, { redirect: 'manual', signal: AbortSignal.timeout(CHECK_TIMEOUT_MS), headers: { accept, 'user-agent': CHECK_UA } });
    if (r.status !== 200 || (plain && /json|html|xml/i.test(r.headers.get('content-type') ?? ''))) { await r.body?.cancel().catch(() => {}); return ''; }
    return (await read(r)).trim();
  } catch { return ''; }
};

/** A rule of a robots.txt as a pattern: `*` stands for any characters, `$` at the end for the end of the address (RFC 9309). */
const robotsRule = (rule) => {
  if (rule.length > 200 || rule.split('*').length > 8) return null;
  const end = rule.endsWith('$'), body = (end ? rule.slice(0, -1) : rule).split('*').map(x => x.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('.*');
  try { return new RegExp('^' + body + (end ? '$' : '')); } catch { return null; }
};

/**
 * Does the host ask not to be called? Its robots.txt is the place a host says so by itself, without writing to anyone:
 * a group for PazAIr-check is kept to always; the group for everyone (*) only where the check comes unasked (`general`).
 * Longest match wins, Allow before Disallow on a tie (RFC 9309).
 */
export function robotsRefuses(robots, path, general = false) {
  const groups = [];
  let g = null, open = false;
  for (const raw of robots.replace(/^﻿/, '').split(/\r?\n/)) {
    const line = raw.replace(/#.*$/, '').trim(), i = line.indexOf(':');
    if (i < 1) continue;
    const k = line.slice(0, i).trim().toLowerCase(), v = line.slice(i + 1).trim();
    if (k === 'user-agent') { if (!g || !open) { g = { agents: [], rules: [] }; groups.push(g); open = true; } g.agents.push(v.toLowerCase()); }
    else if ((k === 'disallow' || k === 'allow') && g) { open = false; if (v) g.rules.push([k === 'allow', v]); }
  }
  const mine = groups.filter(x => x.agents.some(a => a.replace(/\/.*$/, '') === 'pazair-check'));
  const use = mine.length ? mine : general ? groups.filter(x => x.agents.includes('*')) : [];
  let best = -1, allow = true;
  for (const x of use) for (const [ok, rule] of x.rules) { const r = robotsRule(rule); if (r?.test(path) && (rule.length > best || (rule.length === best && ok))) { best = rule.length; allow = ok; } }
  return !allow;
}

/**
 * Read the host's robots.txt and say whether it refuses this address. Redirects of the file are followed; no file
 * refuses nothing; a file the server cannot give (a server error) refuses everything, as RFC 9309 asks. A host that
 * cannot be reached at all refuses only where the check comes unasked: asked for by its owner, the check itself will
 * say that the server does not answer.
 */
export async function checkRefused(target, f = fetch, general = false) {
  let r;
  try { r = await f(`${target.origin}/robots.txt`, { redirect: 'follow', signal: AbortSignal.timeout(CHECK_TIMEOUT_MS), headers: { accept: 'text/plain', 'user-agent': CHECK_UA } }); } catch { return general; }
  if (r.status >= 500) { await r.body?.cancel().catch(() => {}); return true; }
  if (r.status !== 200 || /json|html|xml/i.test(r.headers.get('content-type') ?? '')) { await r.body?.cancel().catch(() => {}); return false; }
  const t = (await read(r, true)).trim();
  return !!t && !/^[<{[]/.test(t) && robotsRefuses(t, (target.pathname || '/') + target.search, general);
}

/**
 * The check itself. Never throws: what cannot be reached is a failed row with the reason.
 * Returns { url, score, grade: 'A' | 'B' | 'C' | 'D' | 'F' | 'closed', checks: [{ check, points, of, ok, found, fix? }], server? }.
 */
export async function checkAgent(target, f = fetch) {
  const rows = [];
  const add = (check, of, points, found, fix) => rows.push({ check, of, points, ok: points === of, found, ...(points === of ? {} : { fix }) });
  const url = target.href;
  let init = null, status = 0, session = null, why = '', auth = '';
  // The handshake, the question of the revision without one, and the guide are asked at the same time: they do not depend on each other.
  const [, disc, guide] = await Promise.all([
    rpc(f, url, 'initialize', { protocolVersion: CURRENT[0], capabilities: {}, clientInfo: { name: 'pazair-check', version: '1' } }).then((r) => { status = r.status; session = r.session; auth = r.auth; init = r.body?.result ?? null; }, (e) => { why = e?.name === 'TimeoutError' ? `no answer within ${CHECK_TIMEOUT_MS / 1000} seconds` : 'the connection failed'; }),
    rpc(f, url, 'server/discover', {}, { modern: true }).then((r) => { const res = r.body?.result; return res && Array.isArray(res.supportedVersions) ? { result: res, speaks: res.supportedVersions.includes(MODERN) } : null; }, () => null),
    text(f, `${target.origin}/llms.txt`, 'text/plain, text/markdown', true),
  ]);
  const modern = !!disc?.speaks, onlyModern = !init && modern, first = init ?? (modern ? disc.result : null), wall = status === 401 || status === 403;
  add('answers initialize over https', 25, first ? 25 : wall ? 8 : 0, init ? 'yes' : onlyModern ? `yes, as ${MODERN} (server/discover, no handshake)` : why || (status >= 300 && status < 400 ? `redirect (HTTP ${status}), not followed` : `HTTP ${status}, no JSON-RPC result`), wall ? 'An agent that arrives without a key learns nothing. Let initialize and tools/list answer without one and ask for the key only when a tool is called.' : 'The address must answer a JSON-RPC initialize by POST with a result, as JSON or as an event stream (Streamable HTTP). Give the endpoint itself, not the website.');
  // What a server says about itself is cut to what it can be: a date.
  const pv = String(init?.protocolVersion ?? '').slice(0, 20), dated = /^\d{4}-\d{2}-\d{2}$/.test(pv);
  add('speaks a current protocol version', 5, onlyModern ? 5 : !init ? 0 : dated && pv >= CURRENT[0] ? 5 : pv === PREVIOUS ? 3 : 2, onlyModern ? MODERN : pv || 'none', `Answer initialize with protocolVersion ${CURRENT[0]} or newer.`);
  add(`answers the ${MODERN} revision`, 10, modern ? 10 : 0, modern ? `yes: server/discover names ${disc.result.supportedVersions.slice(0, 6).map((v) => String(v).slice(0, 10)).join(', ')}` : first ? 'no: server/discover gave no supportedVersions' : 'no answer', `MCP ${MODERN} has no handshake: a client opens with server/discover and names the version in the MCP-Protocol-Version header and in params._meta. Answer it with supportedVersions, next to initialize for older clients (a "dual-era" server). A client of the new revision that meets only the handshake has to fall back, and some do not.`);
  const si = init?.serverInfo ?? first?._meta?.['io.modelcontextprotocol/serverInfo'] ?? first?.serverInfo ?? {};
  add('names itself', 5, si.name && si.version ? 5 : si.name ? 3 : 0, si.name ? `${String(si.name).slice(0, 60)}${si.version ? ' ' + String(si.version).slice(0, 20) : ''}` : 'no serverInfo', 'Return serverInfo with name and version, so a client can tell which server and which release it reached.');
  const ins = typeof first?.instructions === 'string' ? first.instructions.trim() : '';
  add('tells the agent what it is for', 10, ins.length >= 80 ? 10 : ins.length ? 5 : 0, ins ? `${ins.length} characters of instructions` : 'no instructions', 'Return instructions in initialize: two or three sentences on what the server is for and which tool to call first. It is the first thing a model reads.');
  let tools = null, weight = 0;
  if (first) {
    try {
      const t = await rpc(f, url, 'tools/list', {}, init ? { session } : { modern: true });
      if (Array.isArray(t.body?.result?.tools)) { weight = Math.ceil(JSON.stringify(t.body.result.tools).length / 4); tools = t.body.result.tools.slice(0, 500); }
    } catch { tools = null; }
  }
  const n = tools?.length ?? 0;
  add('lists its tools without a key', 10, tools ? 10 : 0, tools ? `${n} tools` : 'tools/list gave no list', 'Let tools/list answer without a key. An agent decides from the list whether to come back with one.');
  const described = (tools ?? []).filter((t) => typeof t?.description === 'string' && t.description.trim().length >= 20).length;
  add('every tool says what it does', 10, n && described === n ? 10 : n ? Math.floor(10 * described / n) : 0, n ? `${described} of ${n}` : 'no tools', 'Give every tool a description of a sentence or more: what it does, what it costs, when to call it.');
  let params = 0, good = 0;
  for (const t of tools ?? []) for (const p of Object.values(t?.inputSchema?.properties ?? {})) {
    params++;
    if (p && typeof p === 'object' && (p.type || p.enum || p.anyOf || p.oneOf) && typeof p.description === 'string' && p.description.trim()) good++;
  }
  add('every parameter has a type and a description', 5, !tools ? 0 : params === 0 || good === params ? 5 : Math.floor(5 * good / params), tools ? (params ? `${good} of ${params}` : 'no parameters') : 'no tools', 'Give every parameter a type and a description with an example. A model fills in what it understands and guesses the rest.');
  add('its list of tools is light to carry', 10, !n ? 0 : weight <= TOKENS_LIGHT ? 10 : weight <= TOKENS_FAIR ? 7 : weight <= TOKENS_HEAVY ? 4 : 0, n ? `about ${weight.toLocaleString('en-US')} tokens for ${n} tools, before the first call` : 'no tools', `A client loads the whole list into the model's context in every conversation, and its user pays for it each time. Up to ${TOKENS_LIGHT.toLocaleString('en-US')} tokens is light. Offer a short core list and let the rest be found through a search tool, and cut descriptions that repeat the schema.`);
  // Where to sign in: only asked of a server that turned the first call away.
  let door = wall ? (/resource_metadata\s*=/.test(auth) ? 5 : 0) : first ? 5 : 0, doorFound = wall ? (door ? `the ${status} names its resource_metadata` : '') : first ? 'open: the first calls need no sign-in' : 'no answer';
  if (wall && !door) {
    const path = target.pathname.replace(/\/$/, '');
    let doc = '';
    for (const u of [`${target.origin}/.well-known/oauth-protected-resource${path}`, `${target.origin}/.well-known/oauth-protected-resource`]) { doc = await text(f, u, 'application/json'); if (doc) break; }
    let named = false;
    try { named = Array.isArray(JSON.parse(doc).authorization_servers); } catch { named = false; }
    door = named ? 3 : 0;
    doorFound = named ? 'the document at /.well-known/oauth-protected-resource is there, but the 401 does not point to it' : `HTTP ${status} without a pointer to where to sign in`;
  }
  add('says where to sign in', 5, door, doorFound, 'Answer a call without a key with 401 and WWW-Authenticate: Bearer resource_metadata="https://your-host/.well-known/oauth-protected-resource", and serve that document with authorization_servers (RFC 9728). A client then finds the sign-in by itself instead of asking its user for a key.');
  const llms = guide.length >= 100 && !/^[<{[]/.test(guide);
  add('has a guide for models at /llms.txt', 5, llms ? 5 : 0, llms ? 'yes' : 'not found', 'Serve a plain text guide at /llms.txt on the same host: what the service does, how to connect, what it costs.');
  if (session) await f(url, { method: 'DELETE', redirect: 'manual', signal: AbortSignal.timeout(3000), headers: { 'mcp-session-id': session, 'user-agent': CHECK_UA } }).then((r) => r.body?.cancel(), () => {}).catch(() => {});
  const score = rows.reduce((s, r) => s + r.points, 0);
  return { url, score, grade: wall && !first ? 'closed' : grade(score), checks: rows, ...(first ? { server: { ...(si.name ? { name: String(si.name).slice(0, 60) } : {}), ...(si.version ? { version: String(si.version).slice(0, 20) } : {}), ...(pv || onlyModern ? { protocol: (pv || MODERN).slice(0, 20) } : {}), tools: n, ...(n ? { tokens: weight } : {}), modern } } : {}) };
}

// ---- What a command line needs around the check: an owner's own headers, one call for everything, the result as text ----

/** The headers the check sets itself. An owner's header may not replace them: the check names itself and speaks for itself. */
const OWN_HEADERS = new Set(['content-type', 'content-length', 'accept', 'user-agent', 'host', 'mcp-session-id', 'mcp-protocol-version', 'mcp-method']);

/** "Name: value" as one header, or the reason it is refused. The name is lower-cased; the value is kept as given. */
export function parseHeader(line) {
  const s = String(line ?? ''), i = s.indexOf(':');
  const name = i > 0 ? s.slice(0, i).trim().toLowerCase() : '', value = i > 0 ? s.slice(i + 1).trim() : '';
  if (!name || !value) return { error: 'header: "Name: value", e.g. "Authorization: Bearer <your key>"' };
  if (!/^[a-z0-9!#$%&'*+.^_`|~-]+$/.test(name)) return { error: 'header: the name is not a header name' };
  if (/[^\t\x20-\x7e\x80-\xff]/.test(value)) return { error: 'header: the value has a character a header cannot carry' };
  if (OWN_HEADERS.has(name)) return { error: `header: ${name} is set by the check itself` };
  return { name, value };
}

/**
 * A fetch that adds the owner's headers to requests for one address and to no other. A key for the endpoint is sent to
 * the endpoint: not with /robots.txt, /llms.txt or the well-known document, and, because no redirect is followed, not
 * to wherever the endpoint points.
 */
export const sendOnlyTo = (f, href, headers) => (url, init = {}) => f(url, String(url) === href ? { ...init, headers: { ...headers, ...init.headers } } : init);

/**
 * Everything `npx pazair-verify check <url>` does, as one call: the address is checked, the host's robots.txt is asked,
 * then the check runs. Returns { error } for an address that is refused (nothing was called), { url, refused: true, say }
 * when the host asks not to be checked (only its robots.txt was read), or the result of checkAgent with `what`, and with
 * `sent_headers` (names only) when headers were sent.
 */
export async function checkMcpServer(raw, { fetch: f = fetch, headers = {}, own = () => false, general = false } = {}) {
  const t = checkTarget(raw, own);
  if ('error' in t) return t;
  const sent = {}; // the owner's headers under the same rule as on the command line, before anything is called
  for (const [k, v] of Object.entries(headers ?? {})) { const h = parseHeader(`${k}: ${v}`); if (h.error) return { error: h.error }; sent[h.name] = h.value; }
  const target = t.url, url = target.href;
  if (await checkRefused(target, f, general)) return { url, refused: true, what: CHECK_WHAT, say: `${url}: not checked. The robots.txt of ${target.host} asks PazAIr-check not to call this address, so nothing but that file was read.` };
  const names = Object.keys(sent);
  const r = await checkAgent(target, names.length ? sendOnlyTo(f, url, sent) : f);
  return { ...r, what: CHECK_WHAT, ...(names.length ? { sent_headers: names } : {}) };
}

/** Text from a server is data: no control character of it reaches a terminal or a log, and no line of it runs on for ever. */
const plain = (s, max = 240) => { const t = String(s ?? '').replace(/[\u0000-\u001f\u007f-\u009f\u2028\u2029]+/g, ' ').trim(); return t.length > max ? `${t.slice(0, max)}…` : t; };
const CLOSED = '"closed" is not a mark: the server asks for sign-in before the first call, so only its door could be measured.';
const keyed = (r) => (r.sent_headers?.length ? `Sent with every call to the address: ${r.sent_headers.join(', ')}. The rows say how the server answers with ${r.sent_headers.length > 1 ? 'these headers' : 'that header'}, not how it answers an agent that comes without.` : '');
export const CHECK_PAGE = 'https://pazair.ch/check';

/** The result for a person: the grade, the score of 100, one line per row, and the fix under every row that lost points. */
export function sayCheck(r) {
  if (r?.error) return plain(r.error);
  if (r?.refused) return plain(r.say, 600);
  const lines = [`${plain(r.url, 300)}: ${r.grade === 'closed' ? 'closed' : `grade ${r.grade}`}, ${r.score} of 100.`];
  if (r.grade === 'closed') lines.push(CLOSED);
  for (const c of r.checks) {
    lines.push(`${String(c.points).padStart(4)}/${String(c.of).padEnd(2)}  ${c.check}: ${plain(c.found)}`);
    if (c.fix) lines.push(`         fix: ${plain(c.fix, 600)}`);
  }
  if (keyed(r)) lines.push(plain(keyed(r), 600));
  lines.push(`${CHECK_WHAT} The same check runs at ${CHECK_PAGE}.`);
  return lines.join('\n');
}

/** A table cell of our own words, and one of what a server said: the second is shown as code, so nothing in it is a link or markup. */
const cell = (s) => plain(s, 600).replace(/[\\|`*_~<>[\]]/g, '\\$&');
const code = (s, max) => { const t = plain(s, max).replace(/`/g, '\'').replace(/\|/g, '\\|'); return t ? `\`${t}\`` : ''; };

/** The same result as a Markdown table, for a job summary or a pull request comment. */
export function checkMarkdown(r) {
  if (r?.error) return `### PazAIr check\n\n${cell(r.error)}\n`;
  if (r?.refused) return `### PazAIr check: not checked\n\n${code(r.url, 300)}\n\nThe robots.txt of this host asks PazAIr-check not to call this address. Nothing but that file was read.\n`;
  const out = [`### PazAIr check: ${r.grade === 'closed' ? 'closed' : `grade ${r.grade}`}, ${r.score} of 100`, '', code(r.url, 300), ''];
  if (r.grade === 'closed') out.push(cell(CLOSED), '');
  out.push('| Check | Points | Found | How to fix |', '|---|---|---|---|');
  for (const c of r.checks) out.push(`| ${cell(c.check)} | ${c.points}/${c.of} | ${code(c.found)} | ${c.fix ? cell(c.fix) : ''} |`);
  out.push('');
  if (keyed(r)) out.push(cell(keyed(r)), '');
  out.push(`${CHECK_WHAT} The same check runs at <${CHECK_PAGE}>.`, '');
  return out.join('\n');
}
