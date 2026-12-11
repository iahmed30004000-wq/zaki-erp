# oms-erp.v1 — the contract between the order system (OMS) and the ERP

**Status: OWNED BY THE ORDER SYSTEM (S23, 2026-12-11).** This folder was proposed by the ERP (`zaki-erp`, `contracts/oms-erp.v1`, step S03) and is now the order system's: the three read doors below are built against it and tested against these very schemas (`src/lib/erp/the-erp-read-doors.test.ts`). The ERP's copy is a verbatim copy of this one; a change is made here first and copied there. The write doors (`stock/apply`, `mirror`, `warehouse-links`, `product-links`, `reference-costs`, `restock`) and every event except `product.changed`, `store.changed`, `courier.changed` come with S24–S31 and are still PROPOSED.

## What is here

| Folder | What it holds |
|---|---|
| `schemas/` | JSON Schema (draft-07), one per door answer, one per door body, one per event `data` (`event.<type>.json`). `common.json` has the shared pieces. |
| `examples/` | one golden example for every schema. The stand-in serves them; `tests/contracts/oms-erp.test.ts` proves each one passes its schema. |

## Rules of the contract

- **Money and fractional quantities are decimal strings** (`"12.500"`), never JSON numbers. Pieces of an order line are whole integers.
- **No customer field anywhere.** No name, phone or address of a customer in any door or event. A test walks every schema and example and fails on such a name. Free text typed by staff (`expense.note`) is warned about on the OMS form and never sent to a model by the ERP.
- **Forward compatible.** A reader ignores fields it does not know; a writer always sends the fields the schema requires.
- **Events** come from the OMS's transactional outbox, in `seq` order, with a `key` that never repeats. The ERP stores `(source, key)` once (a replay changes nothing) and processes in `seq` order. **A gap in `seq` stops processing** until it is filled; the ERP never skips on its own.
- **Poke.** The OMS may tell the ERP «في أحداث جديدة» with the signed delivery `erp.events_available` (`{latest_seq}`); the ERP pulls on the poke and every 60 seconds anyway, so a lost poke costs at most a minute.
- **Signature** of a delivery: headers `X-Zaki-Event`, `X-Zaki-Delivery`, `X-Zaki-Timestamp` (milliseconds) and `X-Zaki-Signature: sha256=` + HMAC-SHA256(secret, `<timestamp>.<raw body>`), five minutes of tolerance, constant-time comparison, fail closed.
- **Write doors** need the header `Idempotency-Key`; a replay answers the stored response. `stock/apply` applies all its ops or none.

## The doors

| Door | Direction | Schemas |
|---|---|---|
| `GET /api/v1/erp/registry[?products_after=<id>&products_limit=<n>]` | ERP reads | `registry.response` |
| `GET /api/v1/erp/events?after=&limit=` | ERP reads | `events.response`, `event.<type>` |
| `GET /api/v1/erp/counters?warehouse_id=&after_key=&limit=` | ERP reads | `counters.response` |
| `POST /api/v1/erp/stock/apply` | ERP writes | `stock-apply.request`, `.200`, `.409` |
| `PUT /api/v1/erp/mirror` | ERP writes | `mirror.request`, `ok.response` |
| `PUT /api/v1/erp/warehouse-links` | ERP writes | `warehouse-links.request`, `ok.response` |
| `PUT /api/v1/erp/product-links` | ERP writes | `product-links.request`, `ok.response` |
| `PUT /api/v1/erp/reference-costs` | ERP writes | `reference-costs.request`, `ok.response` |
| `PUT /api/v1/erp/restock` | ERP writes | `restock.request`, `ok.response` |
| `GET /api/v1/ad-spend` | ERP reads, **existing OMS door** (scope `ads.spend.read`) | `ad-spend.response` |

The two scopes for the ERP key are `erp.read` and `erp.write`.

## What S23 added to the proposal

- **Registry paging.** Products come in pages ordered by id (`products_limit`, default 500, max 1000). `data.next_products_after` is the id to pass as `products_after` for the next page, or `null` on the last. **Every page carries every other list**, so each page validates on its own.
- **`seq` has no holes.** It is per company and comes from a counter row under a lock, in the transaction that made the fact, so a rolled-back fact gives its number back and commit order is seq order. (A plain `bigserial` would burn a number on every rollback, and the ERP stops at a hole by design.) `key` is unique per company, default `oms:<type>:<seq>`.
- **Counters** answer an empty page (`{"items":[],"next_after_key":null}`) until S24.
- **`erp_item_id` / `erp_variant_id`** are `null` until S24 stores them.
- **A courier with no store** is listed once per country of the company; a product without a store is not listed.
- **Removals are not announced.** Deleting or deactivating a product, store or courier writes no event, and the registry has no tombstones. The ERP reconciles by reading the whole registry (it does so on a schedule and on demand) and treating what is missing as gone; removal events can join the contract with S24 if that proves too slow.
- **The switch.** Nothing is written to the outbox until the company's `system_settings` row `erp.link:<companyId>` says `{"on":true}` (off by default; unreadable = off). `scripts/erp/erp-link-switch.ts status|on|off` changes it. The three read doors work with the switch off (the outbox is simply empty).
- **The key.** Made on the «رموز الأنظمة» screen: system «الإدارة العامة» (`erp`), scopes `erp.read` (+ `erp.write` for S24 on), 120 requests a minute. A key bound to one country or one store is refused.

## Events

`stock.reserved · stock.released · stock.shipped · stock.unshipped · stock.delivered · stock.return_received · order.facts · expense.recorded · expense.voided · statement.matched · statement.approved · statement.order_corrected · collection.recorded · payout.requested · ads.manual_spend · product.changed · store.changed · courier.changed`, and the poke `erp.events_available`.

## Sample data

The examples use made-up countries («بلد تجريبي أ»), made-up currency codes and made-up stores. They are not the owner's data and the stand-in tags what it serves as «عيّنة تجريبية».
