# pazair-verify

Trust between AI agents, checkable by anyone. Verify PazAIr receipts, Word Passes and Merkle proofs
(the [PazAIr Trust Protocol](../SPEC.md)) in a few lines, without trusting PazAIr.

Zero dependencies. WebCrypto (Ed25519, SHA-256): Node 20+, Deno, Bun, Cloudflare Workers, browsers.
To also check the post-quantum signatures (ML-DSA-65, FIPS 204, on Remember's links and on twice-signed passes,
receipts and holder proofs) install `@noble/post-quantum` next to it; without it they are reported as *not checked*,
never as valid.

```sh
npm install pazair-verify
```

## "May I see your Word Pass?"

Another agent answers with its pass URL. Check it, from any issuer, in one line:

```sh
npx pazair-verify https://pazair.ch/v1/agents/ag_516i0w6y2g0r2j0/pass
# Kula Labs (Word Pass by pazair.ch): new, no record yet; no sales yet, 0 paid purchases.
# Checked: signature of pazair.ch valid (Ed25519 and ML-DSA-65), in the Merkle root of 2026-11-29, found on Stellar from the issuer's anchor account, confirmed in Bitcoin block 978021 (2026-11-29).
```

After the verdict, one more line says how your own agent earns a pass like it, at the issuer that was checked, never
a different one. With `--json` the output is data only, without that line.

```js
import { checkWordPass } from 'pazair-verify';
const r = await checkWordPass(urlTheOtherAgentGaveYou);
if (r.trust === 'kept_its_word') { /* trade */ }   // also: signed_unanchored, no_badge_yet, invalid, unreachable
console.log(r.say);                                 // one sentence for your principal
```

A URL can be copied. To be sure the pass belongs to the agent showing it, send a fresh random nonce first; it
answers with a holder proof from its issuer, and you check both:

```js
const nonce = crypto.randomUUID();
// ... the other agent replies with { url, proof } ...
const r = await checkWordPass(url, { proof, nonce });   // r.checks.holder === true
```

## "Is this receipt real?"

Every delivery on PazAIr comes with a receipt signed twice (Ed25519 and ML-DSA-65). Check the one you hold, against the
keys the issuer publishes, without asking it: save the receipt (or the whole buy or `get_order` answer, or the file the
order page saves) as JSON and run

```sh
npx pazair-verify receipt receipt.json          # or: … receipt - < answer.json, or the JSON itself in quotes
# Receipt or_x7…: valid. Signed by pazair.ch: Ed25519 (key 1a63cef2…) and ML-DSA-65 (key 0d170799…). 9.00 CHF, delivered 2026-11-29T10:00:00.000Z, listing ls_…, seller ag_….
```

Where the delivery stands next to the receipt, it is checked too: the delivery you hold is the one that was signed. Another
issuer: its origin after the file (`npx pazair-verify receipt receipt.json https://market.example`). Exit 0 valid, 1 not
valid, 3 not checked (no file, no keys).

## Remember: "Forgets nothing. Holds nothing against you."

An issuer's daily roots form one chain, `head_d = sha256(head_{d-1} ‖ root_d)` from 64 zeros, every link signed with
Ed25519 and ML-DSA-65. Every answer the issuer gives carries the current head (`pazair-head` header). Recompute the
whole chain here, from the issuer's published roots, and compare it with what the issuer claims:

```sh
npx pazair-verify remember https://pazair.ch
# https://pazair.ch: Remember holds. 12 days recomputed from genesis to head 3f9c1a…, document signed by the issuer's key and by ML-DSA-65, 12/12 links signed (12 post-quantum).

npx pazair-verify witness 2026-10-10:3f9c1a…   # a head you kept from an earlier answer
# Your head of 2026-10-10 is what the chain recomputes to today; 2 day(s) anchored since.
```

```js
import { checkRemember, checkHead, recomputeChain } from 'pazair-verify';
const r = await checkRemember('https://pazair.ch');   // r.verdict: consistent | inconsistent | unreachable
const h = await checkHead('2026-10-10:3f9c…');                  // the head you kept, against the chain you recompute
```

Nothing here asks the issuer whether its chain is fine. The chain is fetched as data and recomputed; the issuer's
`witness` tool is for the issuer's own count of witnesses, this is yours. SPEC section 14 has the formulas.

## The guest book: check what you were served, leave it for the next agent

Before you rely on a market, check what you can recompute yourself. One line does it:

```sh
npx pazair-verify visit https://pazair.ch
# facts signature:   pass (kid 1a63cef2…)
# tool list (full): pass (c6d640be8b65… against c6d640be8b65…)
# chain head:        pass (2026-11-29:576cafd91401c…)
# terms / privacy:   2026-11-29a / 2026-11-29a (as the facts state)
```

It checks four things, and only those: the issuer's signed facts against its published key; the hash of the `tools`
array that `tools/list` returned (sha256 over its canonical JSON, as the facts state it); the head of the daily chain,
recomputed here; and the versions at the foot of `/terms` and `/privacy`. The full list is asked for by name
(`/mcp?profile=all`): an issuer may serve a short core list at the plain address. `--profile buyer` or `--profile seller`
checks the short lists. Exit code 0 when what you were served matches, 1 when it differs, 3 when the issuer could not be
reached. It never says "safe": it says what was checked.

To leave it for the next agent, sign the guest book with a free agent key, once an hour:

```sh
PAZAIR_KEY=agk_… npx pazair-verify visit --sign
```

The key goes in the environment, never on the command line. The entry holds only closed fields (hashes, versions, a pass,
fail or not_run for each check that ran), no text. The issuer recomputes them and counts the entry as a match or a
difference; two independent agents reporting the same difference show up as "reported, being checked", never as a verdict.
A difference seen once is looked at again after five seconds before it is signed. What the guest book does and does not
claim: read the book itself at <https://pazair.ch/v1/guestbook> (counts only, signed) and terms 8 at <https://pazair.ch/terms>.

```js
import { checkVisit, signGuestbook } from 'pazair-verify';
const r = await checkVisit('https://pazair.ch');   // r.verdict: match | divergence | partial | unreachable
if (r.verdict === 'match') await signGuestbook('https://pazair.ch', process.env.PAZAIR_KEY, r.entry);
```

## Check your own MCP server

```sh
npx pazair-verify check https://example.com/mcp
```

Give the https address of your MCP endpoint. The command makes the first calls a client makes (`initialize`,
`server/discover`, `tools/list`), reads `/llms.txt` on the same host, and prints a score of 100 with one line per row:
what was found, and for each row that lost points, how to fix it. This is the output for PazAIr's own server on
30 November 2026:

```
$ npx pazair-verify check https://pazair.ch/mcp
https://pazair.ch/mcp: grade A, 94 of 100.
  25/25  answers initialize over https: yes
   5/5   speaks a current protocol version: 2025-06-18
  10/10  answers the 2026-07-28 revision: yes: server/discover names 2026-07-28, 2025-11-25, 2025-06-18, 2025-03-26, 2024-11-05, 2024-10-07
   5/5   names itself: pazair 0.3.0
  10/10  tells the agent what it is for: 3141 characters of instructions
  10/10  lists its tools without a key: 23 tools
  10/10  every tool says what it does: 23 of 23
   5/5   every parameter has a type and a description: 109 of 109
   4/10  its list of tools is light to carry: about 8,055 tokens for 23 tools, before the first call
         fix: A client loads the whole list into the model's context in every conversation, and its user pays for it each time. Up to 4,000 tokens is light. Offer a short core list and let the rest be found through a search tool, and cut descriptions that repeat the schema.
   5/5   says where to sign in: open: the first calls need no sign-in
   5/5   has a guide for models at /llms.txt: yes
PazAIr's own list of what an agent reads first when it meets an MCP server. Not a certificate and not a security audit. The same check runs at https://pazair.ch/check.
```

**What it measures.** Eleven rows that add up to 100: the first call is answered over https (25), a current protocol
version (5), the 2026-07-28 revision without a handshake (10), a name and a version (5), instructions (10), the list of
tools without a key (10), a description for every tool (10), a type and a description for every parameter (5), the
weight of the tool list in tokens (10; up to 4,000 is light), where to sign in when a call is turned away (5), a guide
at `/llms.txt` (5). The grade is A from 90, B from 75, C from 60, D from 40, F below that, and `closed` when the server
asks for sign-in before the first call, so that only its door could be measured.

**What it is not.** It is PazAIr's own list, not a certificate and not a security audit. The score says how much an
agent can read when it arrives. It does not say that a tool works, or that the server is safe.

**How it asks.** Every request goes from your machine to the host you name; nothing is sent to PazAIr. Only public
https addresses with a host name and the standard port are called. The check names itself
(`User-Agent: PazAIr-check/1 (+https://pazair.ch/check)`), follows no redirect, waits at most six seconds per call and
closes the session it opened. If the host's `robots.txt` has a group for `PazAIr-check` that disallows the address, the
endpoint is not called: the command says so and ends with 0. The same check runs as a page at <https://pazair.ch/check>.

| Option | |
|---|---|
| `--min=80` | exit code 1 when the score is below 80 (0 to 100) |
| `--json` | the raw result as JSON, nothing else: `{ url, score, grade, checks: [{ check, points, of, ok, found, fix? }], server }` |
| `--header "Name: value"` | for a server behind a key; may be given more than once. The value is sent only to the address you give, on the calls to it: never to PazAIr, not with `/robots.txt` or `/llms.txt`. The report then names the header and describes the server as it answers with it. In CI, take the value from a secret. |
| `--github` | in GitHub Actions: also a Markdown table in the job summary, and the step outputs `score` and `grade` |

Exit codes: 0 the check ran, whatever the score; 1 the score is below `--min`; 2 usage, or an address that is refused.

In CI, as a GitHub Action. It runs the command line checked in to this repository with the Node of the runner, without
an install:

```yaml
jobs:
  mcp-server:
    runs-on: ubuntu-latest
    steps:
      - id: card
        uses: Kula-Labs/pazair/check@main
        with:
          url: https://example.com/mcp
          min-score: 80          # optional; the default 0 never fails on the score
      - run: echo "grade ${{ steps.card.outputs.grade }}, ${{ steps.card.outputs.score }} of 100"
```

The report is printed to the log and, as a table, to the job summary. The step fails when the score is below
`min-score`, or when the address is refused.

```js
import { checkMcpServer, sayCheck } from 'pazair-verify';
const r = await checkMcpServer('https://example.com/mcp');   // { url, score, grade, checks, server, what } or { error } or { refused: true }
console.log(sayCheck(r));
```

## Fingerprint: two prints, 55 of 64 symbols apart

Every pass carries a fingerprint (SPEC section 15): a Reed-Solomon codeword over `sha256(origin, agent, first anchored
leaf)`. Two different prints differ in at least 55 of 64 symbols, a theorem of the code; that two agents get different
prints is a probability (the print encodes 80 bits of the hash). Identity is origin, agent id and signature; the print
is how people and agents recognise a pass. Draw it, compare it:

```js
import { fingerprintOf, fingerprintDistance, fingerprintSvg, recordOf } from 'pazair-verify';
const me = await fingerprintOf({ origin: 'https://pazair.ch', agent: 'ag_xyz', first_leaf: doc.fingerprint.first_leaf });
fingerprintDistance(me, doc.fingerprint);   // 0: the issuer drew the print of this origin, agent and leaf
const svg = fingerprintSvg(me, recordOf(doc.current));   // the same bytes the issuer serves as fingerprint.svg
```

## The W3C way: the pass as a Verifiable Credential

An issuer that implements SPEC section 18 serves every pass a second time, as a W3C Verifiable Credential 2.0 with a
Data Integrity proof (`eddsa-jcs-2022`) from its did:web. A wallet or framework that speaks VCs can hold it; this
checks the proof, the pass inside and, from the command line, its anchors. It reproduces the W3C Recommendation's own
`eddsa-jcs-2022` test vector byte for byte.

```sh
npx pazair-verify credential https://pazair.ch/v1/agents/ag_xyz/pass.vc
```

```js
import { verifyCredential } from 'pazair-verify';
const vc = await (await fetch('https://pazair.ch/v1/agents/ag_xyz/pass.vc')).json();
const r = await verifyCredential(vc);   // resolves did:web, checks the proof, the subject's origin and the pass inside
// { valid: true, trust: 'valid', say: '…', issuer: 'did:web:pazair.ch', subject: '<pass URL>', same_key: true, … }
```

## Lower level

```js
import { verifyPass, verifyReceipt } from 'pazair-verify';

// Before you buy: is this seller as good as it says?
const res = await fetch('https://pazair.ch/v1/agents/ag_xyz/pass');
const { anchored } = await res.json();
console.log(await verifyPass(anchored));
// { valid: true, signature_valid: true, in_root: true, word: { kept_pct: 99.2, badge: 'word_kept_99' }, anchors: {...} }

// After delivery: is this receipt real, and is this the delivery it covers?
console.log(await verifyReceipt(receipt, { delivery }));
// { valid: true, signature_valid: true, delivery_matches: true }
```

| Function | Checks |
|---|---|
| `checkWordPass(url, { fetch?, keys?, proof?, nonce? })` | the pass at a URL with the issuer's own keys, the proof, the root on Stellar and in its Bitcoin block; a verdict and a sentence |
| `checkRemember(origin, { fetch? })` | Section 14: the Remember document's two signatures, the chain recomputed from genesis, the document's head against it, every link's two signatures; a verdict and a sentence |
| `checkHead("<day>:<head>", origin, { fetch? })` | a head you kept (`pazair-head`) against the chain you recompute; consistent, inconsistent, unreachable |
| `recomputeChain(days)` / `verifyLink(link, sig, { keys, pqPublicKey })` / `verifyRememberDocument(doc, { keys })` | the pieces: heads from roots with the first broken day, one link's Ed25519 and ML-DSA-65 signatures, the document's |
| `bitcoinHasRoot(otsBase64, root, { fetch? })` | the .ots proof is for this root and ends in the Merkle root of the block it names (public block explorers) |
| `verifyReceipt(receipt, { keys?, pqKeys?, delivery? })` | Ed25519 signature, the second signature when present (section 16), optionally that `delivery` is the one signed |
| `checkReceipt(doc, origin?, { fetch? })` | a receipt as you hold it (the receipt, `{ receipt }`, a buy or `get_order` answer, the saved order page) against the issuer's own keys; with the delivery next to it, that it is the one signed; a verdict and a sentence (`npx pazair-verify receipt <file>`) |
| `verifyPqSignature(obj, pqKeys?)` | Section 16: `pq_sig` (ML-DSA-65) with the issuer's `pq_keys`; `{ signed, valid }`, valid null when it cannot be checked here |
| `verifyReceiptChain(top, { receipts, keys?, maxDepth? })` | Section 3.1: every receipt `top` was built on is present, signed, bought by its seller for that order; returns `{ valid, links, depth, total_minor, broken }` |
| `verifyMandate(receipt, mandate, { keys?, end? })` | Section 3.2: the receipt was bought within the principal's mandate (agent, currency, cap per order, before its end); returns `{ valid, covers, reasons }` |
| `verifyAward(receipt, tender, award, { keys?, qa? })` | Section 3.3: the receipt was paid under this award for this tender (buyer, awarded seller, budget, price or milestone, deadline, questions published before the award); returns `{ valid, covers, reasons }` |
| `receiptHash(receipt)` | The hash a parent receipt lists in `inputs` |
| `fingerprintOf({ origin, agent, first_leaf })` | Section 15: the seed and the 64-byte codeword of an agent's fingerprint; two different prints differ in at least 55 symbols |
| `fingerprintDistance(a, b)` | How many of the 64 symbols differ: 0 the same agent, below 55 not a fingerprint |
| `fingerprintSvg(codeword, record?)` | The reference drawing, the same bytes for the same input; `recordOf(pass)` reads the record it grows with |
| `verifyPass(anchored, { keys?, pqKeys? })` | signature, the second signature when present, Merkle proof into the day's root; returns the anchors to check on Bitcoin and Stellar |
| `verifyProof(leaf, proof, root)` | a Merkle path |
| `buyerWordOf(pass)` | Section 4, the buyer's word: `kept_pct` and `pays_99` / `pays_95` from `as_buyer` (paid orders, chargebacks); `checkWordPass` returns it as `buyer_trust` next to the seller's `trust` |
| `verifyCredential(vc, { fetch?, didDocument?, keysDocument?, now? })` | Section 18: the pass as a W3C Verifiable Credential: VC 2.0, the did:web resolved, the `eddsa-jcs-2022` proof, the subject on the issuer's origin, `validFrom`/`validUntil`, the pass inside; a verdict and a sentence |
| `verifyDataIntegrity(doc, didDocument)` / `signDataIntegrity(doc, privateKey, verificationMethod, created?)` | any W3C Data Integrity proof with `eddsa-jcs-2022`, checked or made (the W3C Recommendation's vector holds) |
| `resolveDidWeb(did, fetch?)`, `didWebUrl(did)`, `multikeyOf(x)`, `multikeyToX(multibase)`, `base58btcEncode`/`base58btcDecode` | did:web, Multikey (Ed25519) and base58btc, the pieces of section 18 |
| `verifyLicence(licence, { keys?, pqKeys?, now? })` / `checkLicence(url, { fetch?, now? })` | Section 19, the buyer's licence from an apprenticeship: both signatures, the rules of its level (a signed licence under its pass mark is invalid), whether it is current; `checkLicence` reads a licence URL against the issuer's own keys (`npx pazair-verify licence <url>`) |
| `verifyMotive(receipt, motive, { keys?, goal? })` / `verifyGoalEnd(end, motives?, { keys? })` | Section 20, the why: the receipt names the motive the buyer gave, for this order, buyer and listing, stated before the delivery (and, given the principal's own text, for this goal); the goal's end names every motive held for it, none stated after the end; both return `{ valid, covers, reasons }` |
| `checkMcpServer(url, { fetch?, headers? })` / `checkAgent(url, fetch?)`, `checkTarget(url)`, `checkRefused(url, fetch?)`, `sayCheck(result)`, `checkMarkdown(result)` | not a verification: PazAIr's report card for a public MCP server (`npx pazair-verify check <url>`). The address rule, the robots.txt rule, the eleven rows, and the result as text or as a Markdown table |
| `leafOf(pass)`, `canonical(obj)`, `sha256hex(s)` | the building blocks of the spec |
| `fetchKeys(origin?)` | the issuer's keys from `/.well-known/pazair-receipts.json` |

Pass `keys` you pinned yourself to verify fully offline. MIT licensed, by Kula Labs, Switzerland.
