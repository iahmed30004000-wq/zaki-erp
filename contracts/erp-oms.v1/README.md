# erp-oms.v1 — what the ERP answers the order system (OMS)

**Status: PROPOSED.** The ERP publishes this contract (02 §10.3); the order system reads it after the owner's gate (S20), in its own repository. Until then the ERP is proved with its own tests only; nothing here calls a live site.

| Door | Scope | Answer |
|---|---|---|
| `GET /api/v1/store-movements?store_id=&from=&to=&cursor=&limit=` | `oms.read` | `store-movements.response` — the store's own movements on the wallets linked to it, newest first, paged by `next_cursor`. Only lines tagged with that store; never another store's rows, never a balance. |
| `GET /api/v1/store-summary?store_id=&month=YYYY-MM` | `oms.read` | `store-summary.response` — the store's net for the month with its formula in words (the tile that replaces the order system's «صافي الربح الحقيقي»). |

## Rules

- `Authorization: Bearer <key>`; the key is typed once in the ERP's settings and stored sealed. A missing or wrong key is `401 {"code":"auth.bad_key"}` and says nothing more.
- **Money is a decimal string**, never a JSON number. `direction` is `IN` or `OUT` for the wallet; `amount` is never negative.
- **No customer field** and no balance of another store. `number` is the ledger entry's number, or `E-<seq>` when it has none.
- `tag` of a summary is `estimate` until the owner's profit rule (S16) answers it.
- The order system's own side of the money, the events it sends, is `oms-erp.v1` (`expense.recorded`, `expense.voided`, `statement.matched`, `statement.approved` — which may also carry the statement's orders when the order system never announced it as matched — `statement.order_corrected`, `collection.recorded`, `payout.requested`). `total` of a matched statement is the sum of its orders' `collected − courier_fee`; the ERP refuses a statement whose total disagrees with its orders.
