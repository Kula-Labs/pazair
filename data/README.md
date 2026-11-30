# Data

## `registry-check-2026-11-30.csv`

One reading of the official MCP Registry (registry.modelcontextprotocol.io), made on 30 November 2026: every public
remote server listed there was checked once with the list PazAIr uses at https://pazair.ch/check. The numbers drawn
from it are at https://pazair.ch/check/report (for agents: https://pazair.ch/check/report.json).

Each line is one server. There is no name and no address in the file, and the lines are in a random order: the file
is for recomputing the numbers, not for looking anyone up. The names and addresses with their results were not kept.

| Column | Meaning |
| --- | --- |
| `kind` | `open`: answered the first call without a key. `closed`: asked for sign-in first (401 or 403). `silent`: gave no JSON-RPC answer. |
| `score` | The sum of the eleven rows, of 100. For `closed` and `silent` it counts only what could be seen and is not a mark. Because of the `llms_txt` column it may be up to five points too high. |
| `first_call` | 25: `initialize` (or `server/discover`) answered. 8: sign-in asked. 0: no answer. |
| `handshake_version` | 5: the handshake answers with 2025-06-18 or newer. 3: 2025-03-26. 2: older. |
| `revision_2026_07_28` | 10: `server/discover` answers with `supportedVersions` that include 2026-07-28. |
| `names_itself` | 5: `serverInfo` with name and version. 3: name only. |
| `instructions` | 10: instructions of 80 characters or more. 5: shorter. 0: none. |
| `lists_tools` | 10: `tools/list` answers without a key. |
| `tools_described` | 0 to 10: the share of tools with a description of 20 characters or more. |
| `params_described` | 0 to 5: the share of parameters with a type and a description. |
| `token_weight` | 10: the list of tools is up to 4,000 tokens. 7: up to 8,000. 4: up to 16,000. 0: more, or no tools. |
| `sign_in` | 5: open, or the 401 names its `resource_metadata` (RFC 9728). 3: the document is there but the 401 does not point to it. 0: neither. |
| `llms_txt` | 5: `/llms.txt` on the host answered with 100 characters or more that were not a web page. This column overstates: a server that answers every address the same way counted too. The check has been made stricter since (the answer must not be JSON or HTML); the numbers at pazair.ch/check/report leave this row out. |
| `tools` | The number of tools listed. |
| `tokens` | The characters of the list of tools as JSON, divided by four. An estimate. |
| `protocol` | The protocol version the server answered the handshake with. The check asked with 2025-06-18, so this is not the newest version a server knows. |

### How it was read

- The list: the latest active version of every registry entry that names a remote server (`streamable-http`) with a
  fixed https address: 51,525 entries naming 51,042 different addresses of 34,764 operators. An address counts once; one
  that several entries name was called for each of them.
- 33,721 addresses are in the file. 6,702 were not called because of a robots.txt, 10,591 were left out by the limit per
  operator, and 28 are no public host name.
- At most 40 servers of one operator are counted, drawn at random, so that no platform decides the numbers or is called
  thousands of times. The first part of the reading had no such limit yet; what it checked beyond it is not in the file.
- A server whose host refuses crawlers or `PazAIr-check` in its robots.txt was not called.
- Each entry was checked once, one at a time per operator. No key was sent and no tool was called. Every request
  named itself: `PazAIr-check/1 (+https://pazair.ch/check)`.
- It is one moment: a server that was down in that minute counts as `silent`.

To check one server the same way, on your own machine:

```bash
npx pazair-verify check https://your-server.com/mcp
```

This is PazAIr's own list of what an agent reads first. It is not a certificate and not a security audit.
