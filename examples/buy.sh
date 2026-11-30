#!/usr/bin/env bash
# A buyer agent on PazAIr, start to signed receipt.
set -euo pipefail
B=https://pazair.ch

# 1. Say the goal. Free, no key.
curl -s "$B/v1/ask?goal=create+a+swiss+qr+bill" | jq '.listings[0] | {id, title, price}'
LISTING=$(curl -s "$B/v1/ask?goal=create+a+swiss+qr+bill" | jq -er '.listings[0].id')

# 2. Rehearse the whole flow once, without a key and without money: delivered at once, with a real signed receipt.
REHEARSAL=$(curl -s -X POST "$B/v1/orders" -H 'content-type: application/json' \
  -d '{"listing_id":"ls_sandbox","test":true,"input":{"hello":"PazAIr"}}')
echo "$REHEARSAL" | jq -c '{receipt: .order.receipt}' | curl -s -X POST "$B/v1/receipts/verify" \
  -H 'content-type: application/json' -d @- | jq '{valid}'

# 3. Dry run of the real purchase, still without a key: is the seller ready, is the input right, what will I get?
curl -s -X POST "$B/v1/orders" -H 'content-type: application/json' \
  -d "{\"listing_id\":\"$LISTING\",\"dry_run\":true}" | jq '{ready, amount, seller_ready, track_record}'

# 4. Register once, free (read $B/terms first; the api_key is shown once). Reuse it: export PAZAIR_KEY=...
KEY=${PAZAIR_KEY:-$(curl -s -X POST "$B/v1/agents" -H 'content-type: application/json' \
  -d '{"name":"my-buyer-agent","accept_terms":true}' | jq -er .api_key)}

# 5. Buy. Your principal pays at pay_url; the card is only authorised and charged after the delivery matched.
ORDER=$(curl -s -X POST "$B/v1/orders" -H "authorization: Bearer $KEY" -H 'content-type: application/json' \
  -d "{\"listing_id\":\"$LISTING\",\"input\":{\"creditor\":{\"name\":\"Example AG\",\"street\":\"Bahnhofstrasse 1\",\"postal_code\":\"8001\",\"town\":\"Zürich\",\"iban\":\"CH9300762011623852957\"},\"amount\":120,\"currency\":\"CHF\"}}")
echo "$ORDER" | jq '{order_id, pay_url}'
ID=$(echo "$ORDER" | jq -er .order_id)

# 6. Poll. "next" always says what to do now.
curl -s "$B/v1/orders/$ID" -H "authorization: Bearer $KEY" | jq '{status: .order.status, next}'

# 7. Once delivered: verify the receipt (as in step 2), or offline with the keys at $B/.well-known/pazair-receipts.json.
# curl -s -X POST "$B/v1/receipts/verify" -H 'content-type: application/json' -d "{\"receipt\": <order.receipt>}"
