# workspace-erp.v1 — what the task system sends the ERP

**Status: PROPOSED.** Nothing here is live; the task system implements it in its own repository after the owner's gate (S20).

## `approval.approved` → `POST /api/hooks/workspace`
Signed like every delivery of the ecosystem: `X-Zaki-Timestamp` (seconds or milliseconds) and `X-Zaki-Signature = sha256=HMAC(secret, "<timestamp>.<raw body>")`, the secret typed on «الربط» (sealed). Without it, or with a wrong signature, the answer is `401` and nothing happens.

`data`: `request_id`, `purpose` (`expense` or `transfer` — a word, never free text), `amount_minor` (an integer of the currency's smallest unit), `currency`, `box`, `decided_at`. No title, no free text, no person.

What the ERP does: opens ONE draft per `request_id` — «مصروف بانتظار التسجيل» for an `expense`, and for a `transfer` a draft that only reminds the person to register it on the transfers screen (a repeat changes nothing); the wallet is taken from the box through the owner's map, or left for the person to choose. **It never posts money.** A person who holds `expenses.create` saves the draft, and only then one expense is recorded, marked «من طلب بتيم ذكي».

## Manufacturing export (proposed)
The task system's manufacturing board may export its finished runs to the ERP's assembly orders; the ERP's own assembly order stays the document of record. Not built until the task system offers it.
