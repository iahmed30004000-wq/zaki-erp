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
| `GET /api/v1/erp/books` | ERP reads (scope `erp.books.read`) | `books.response` |
| `GET /api/v1/erp/books?store_id=` | ERP reads (scope `erp.books.read`) | `books-store.response` |
| `GET /api/v1/erp/books/movements?wallet_id=&after=&limit=` | ERP reads (scope `erp.books.read`) | `books-movements.response` |
| `POST /api/v1/erp/stock/apply` | ERP writes | `stock-apply.request`, `.200`, `.409` |
| `PUT /api/v1/erp/mirror` | ERP writes | `mirror.request`, `ok.response` |
| `PUT /api/v1/erp/warehouse-links` | ERP writes | `warehouse-links.request`, `ok.response` |
| `PUT /api/v1/erp/product-links` | ERP writes | `product-links.request`, `ok.response` |
| `PUT /api/v1/erp/reference-costs` | ERP writes | `reference-costs.request`, `ok.response` |
| `PUT /api/v1/erp/restock` | ERP writes | `restock.request`, `ok.response` |
| `GET /api/v1/ad-spend` | ERP reads, **existing OMS door** (scope `ads.spend.read`) | `ad-spend.response` |

The scopes for the ERP key are `erp.read`, `erp.write` and, for the two `books` doors, `erp.books.read`.

## What S23 added to the proposal

- **Registry paging.** Products come in pages ordered by id (`products_limit`, default 500, max 1000). `data.next_products_after` is the id to pass as `products_after` for the next page, or `null` on the last. **Every page carries every other list**, so each page validates on its own.
- **`seq` has no holes.** It is per company and gapless, and `seq` order is the order in which the events were numbered after they committed (S26a changed *how*: see «What S26a changed»). A plain `bigserial` would burn a number on every rollback, and the ERP stops at a hole by design. `key` is unique per company, default `oms:<type>:<seq>`.
- **Counters** answer an empty page (`{"items":[],"next_after_key":null}`) until S24.
- **`erp_item_id` / `erp_variant_id`** are `null` until the ERP pushes the links (`PUT /product-links`, S25).
- **A courier with no store** is listed once per country of the company; a product without a store is not listed.
- **Stock watch.** `data.stock_watch` (additive, optional) says per country the counter's mode and the result of the order system's hourly comparison of its counters with its shelves: `checked_at`, `clean_since` (the start of the unbroken run of clean comparisons; a day without one, a difference, or switching the country OFF ends it), `differences`, `problems`. The ERP counts the clean days before launch from it.
- **Removals are not announced.** Deleting or deactivating a product, store or courier writes no event, and the registry has no tombstones. The ERP reconciles by reading the whole registry (it does so on a schedule and on demand) and treating what is missing as gone; removal events can join the contract with S24 if that proves too slow.
- **The switch.** Nothing is written to the outbox until the company's `system_settings` row `erp.link:<companyId>` says `{"on":true}` (off by default; unreadable = off). `scripts/erp/erp-link-switch.ts status|on|off` changes it. The three read doors work with the switch off (the outbox is simply empty).
- **The key.** Made on the «رموز الأنظمة» screen: system «الإدارة العامة» (`erp`), scopes `erp.read` (+ `erp.write` for S24 on), 120 requests a minute. A key bound to one country or one store is refused.

## What S24 added

- **Counters are real.** `GET /api/v1/erp/counters` pages the counter rows in (warehouse, item, variant) order; `after_key` is an opaque cursor the door itself gave (`next_after_key`), anything else is `400 VALIDATION_FAILED`; `limit` default 200, max 1000; `warehouse_id` narrows to one warehouse. `last_seq` is the `seq` of the row's last counter event. A row exists only once a counter op or the backfill has written it; until then the page is empty. Read with the link switch off or on.
- **One writer.** The counters are written only by the order system's `applyCounterOp` (the ops of §3.3). Nothing calls it before S25 (the ERP's write door) and S26 (the order system's shadow writers); the tables and the writer are built and tested in S24.
- **The five order-system stock events** (`stock.reserved`, `stock.released`, `stock.shipped`, `stock.unshipped`, `stock.delivered`) are written by that writer into the outbox in the same transaction as the counter change, with `counter_seq` = the counter event's own `seq`; with the link switch off nothing is written. `stock.return_received` is not emitted by the writer: it carries the returns desk's figures and is written by the returns desk's own step (S27) beside its two counter steps.
- **The backfill writes no event.** The initial counter rows (`scripts/erp/backfill-counters.ts`, key `backfill:<run>:<row>`) are not announced; the ERP learns them from the counters door when it reconciles.
- **Bad filters are 400.** A `warehouse_id` that is not a plain id (over 80 characters, or with a NUL) is `400 VALIDATION_FAILED`; it is never widened to every warehouse.
- **Keys.** An idempotency key is unique per company: the same key with the same steps replays the first answer; the same key with other steps is refused (`KEY_REUSED`) and writes nothing. Backfill events carry the source `BACKFILL`.
- **A counter row is the sum of its events.** Each event carries the signed deltas of the three figures; DELIVER of a parcel that was never handed over falls back to reserved, then to available, and is marked for review; a refusal (`NOT_ENOUGH_AVAILABLE`, `RESERVED_TOO_LOW`, `SHIPPED_TOO_LOW`) changes nothing.

## What S25 added — the five write doors

All five: scope `erp.write`, header `Idempotency-Key` required (at most 120 characters), body JSON, a key bound to a country or a store is refused. The answer to a repeated request is the stored first answer (the idempotency record is `erp:<key>`, per company, with the fingerprint of method + path + the body **as sent, byte for byte** — a retry must resend the stored bytes, not re-serialise them; the same key with another body is `409 IDEMPOTENCY_CONFLICT`). A refused call (4xx) gives its key back, so the corrected call may use it. A body that does not fit is `422 VALIDATION_FAILED` naming the **fields** (`details.fields`), never the values; a semantic refusal (an id that is not the company's, …) is `422` naming the ERP's own ids. Nothing is written by a refused call: every door is one transaction. The answer of the four PUTs is `{ "ok": true }`.

- **`POST /stock/apply`** — `RECEIPT` and `ISSUE` carry a positive `qty`, `CORRECT` a signed non-zero one (at most 200 ops, each ≤ 1 000 000 000). All ops apply or none. `200 { applied:[…, seq] }` (one row per op, in order). `409 { code:"NOT_ENOUGH_AVAILABLE", rows:[…] }` — nothing changed — is answered but **not stored**: the same document may be sent again, under the same key, when the goods have come. A warehouse the company does not have is `422`. The counter events carry source `ERP` (never read from the body); `doc` is validated and bounded but not stored beside the event — the ERP's own key names the document on its side. The ERP's ops write **no outbox event** (the ERP does not need telling what it did).
- **`PUT /mirror`** — upsert by id, never delete. Countries and warehouses are rows the order system already has: the first touch stamps `erp_managed_at`; a country's `code` (two capital letters, lower case is read as capital), `currency`, `minor_unit` and `timezone` can never be changed (`422`: its orders are written in them), a warehouse never changes country, and a country code or a warehouse name already held by another row is refused. A row that is already as sent is not written at all (a nightly full mirror of unchanged rows takes no row lock); every real change of a country or a warehouse leaves one `ERP_MIRROR_CHANGED` audit row. Wallets (`erp_wallets`) and expense types (`erp_expense_types`) are new mirror tables; for a wallet the call names, its store list (`erp_wallet_stores`) is **replaced** by the list sent; a wallet the call leaves out is untouched and a stopped one arrives with `is_active:false`. A wallet's `currency` cannot be changed and must be its country's. An id that is taken (by another company, say) is refused with the same words for every cause; a race with another writer is `422`, never `500`.
- **`PUT /warehouse-links`** — replaces the store's list: the warehouses named are set (priority ≥ 1, active or not); the store's other links stay as rows and are made inactive. A store links only to warehouses of its own country; active links of one store have distinct priorities. Unknown store `404`.
- **`PUT /product-links`** — sets `products.erp_item_id` and `product_variants.erp_variant_id` for the ids named only. A variant must belong to the product named; at most 3 000 variants per call (a first full push is sent in several calls). A link that is moved to another item/variant is audited (`ERP_LINK_MOVED`).
- **`PUT /reference-costs`** — `amount` is a decimal string ≥ 0 (up to 12 decimals, rounded half-up to the four the figure is kept in), `currency` must be the store's own currency (no conversion happens here), the product must have a store. Written through the writer the products screen uses (`product-fixed-cost.ts`), so `unitCostsOf` and everything that reads it see it at once; one audit row `PRODUCT_FIXED_COST_SET` with `via:"erp"`; the same figure again writes nothing. No order is rewritten.
- **Not in S25:** `PUT /restock` (S32). The link switch `erp.link` does **not** gate these doors (they are structure, written by the ERP's own key); it only gates what the order system announces.

## What S26a changed — how the outbox is numbered (the contract's shapes are unchanged)

- **Writers stage, a sequencer numbers.** A writer of an event only inserts a row into `erp_outbox_pending` inside its own transaction; it no longer takes the company's counter row, so two stock writers never queue behind each other. Staged rows are numbered by a short transaction of their own (`sequenceErpOutbox`): it takes the counter row, moves the oldest staged rows into `erp_outbox` as `last_seq + 1, +2 …` in the order they were staged, and moves `last_seq`. A rolled-back writer leaves nothing staged, so there is still no hole and no burned number.
- **When it runs.** Before every answer of `GET /api/v1/erp/events` (so a page never misses what is already committed), and right before every poke (so `latest_seq` counts it). Nothing for the ERP to do: `seq` is still gapless from 1, `after` / `latest_seq` / `next_after` mean what they meant.
- **Order.** `seq` follows the order in which the sequencer numbered the rows: events committed before a numbering pass are numbered in the order they were staged; a transaction that commits later is numbered later, whatever its start time. The events door numbers what is staged before it answers (its only write, to its own company's outbox). Two events about one thing (a product saved twice) carry the later state in the later seq, because the writers that read the state back are serialised.
- **`at`** is the time the event was staged, so it is not monotonic in `seq`; read by `seq`, never by `at`.
- **A natural key** (`stock:<call key>:<step>`) written twice: refused while the first is still staged; dropped, never numbered twice, when the first already is. The ERP's idempotent replays are unchanged.
- **Nothing else moves.** Same types, same payloads, same schemas, same switch (`erp.link`, still off). The migration `20261211200000_erp_outbox_staging` only adds the table (`rollback.sql` refuses while rows are staged).

## What S26b changed — the first shadow writers (no door, shape or schema changes)

- **Nothing the ERP reads changes shape.** In a country whose switch `erp.counter.mode:<countryId>` is `SHADOW`, confirming an order (and adding a line through the same reserver) now also writes the counter op `RESERVE` and cancelling / un-confirming writes `RELEASE`, each with its `stock.reserved` / `stock.released` event (payloads and schemas as S24 defined them), in the same transaction as the order. With the switch `OFF` (the default) nothing is written. The switch is not turned on for any country.
- **`warehouse_id` of those events** is the warehouse chosen by 02 §3.4 (priority order of the store's links, the first that covers the whole order, else line by line, else priority 1) and is also stored on the order line (`reservedWarehouseId`). A hold made before the counters existed is released from the store's old-stock home.
- **The shadow never decides.** What it would have refused (an unlinked product, a counter that goes below zero in a country that forbids it, a counter row it could not lock within 0.4 seconds) is written as an audit row `SHADOW_DIFF` and the order proceeds exactly as before. A line the shadow could not put on a counter is marked `none` in `reservedWarehouseId` (release skips it; it is cleared when the line lets go) — S27 must read `none` as “held on no counter”.

## What S26c-2 changed — the shelf follows the order in SHADOW (no door or shape changes; one additive index)

- In a country whose switch is `SHADOW`, a parcel that the legacy rule (superseded by PR-6, below — `offTheShelfWhere`: waybill printed, shipped stamp, or a status that left the building) puts OFF the keeper's shelf moves its units on the counter from `reserved` to `shipped` (`SHIP`, event `stock.shipped`), and one that comes back moves them back (`UNSHIP`, `stock.unshipped`). It is ONE function, `shadowShelf(tx, orderId)`, called after their own write by every writer of those facts; a guard test lists every writer and fails for a new one that neither calls it nor says why not. Units move only for lines the legacy code still holds, and never more than it holds.
- `compare-counters` does not call it: the comparison stays read only, and a difference is how a forgotten writer is found.
- Migration `20261211210000_stock_counter_events_order_idx`: one index on `stock_counter_events (order_id, order_item_id)`; additive, with a rollback.
- Delivery, partial delivery, returns, replacement and write-off (`DELIVER`, `RETURN_SOUND`, `RETURN_LOST`) are S26c-3. Until then no country goes to SHADOW.

## What PR-6 changed — «shipped» on the counter begins at the HANDOVER, not at the waybill (a meaning change; no door, shape or schema changes; no migration)

- The question the shelf follower asks (S26c-2, above) is no longer the legacy `offTheShelfWhere` (waybill printed, shipped stamp, or a status that left the building). It is `handedToCourierWhere` — the owner's model of 13/12, the stock buckets' «مشحون»: the order carries the `shippedAt` stamp of the press «إغلاق الشحنة — سُلّمت للشركة», or a shipping status that left the building, or sits on a batch that press sealed (`SHIPPED` / `CLOSED`).
- So **a printed waybill alone no longer produces `SHIP` / `stock.shipped`**: the units stay `reserved` until the handover press; it is the press that `SHIP`s them, in its own transaction. A parcel taken off a shipment before the handover, or a cancel that clears the stamp, moves its units back with `UNSHIP` as before. The label press still calls the follower; it now finds nothing to move.
- The plan `compare-counters` compares the counters with (the backfill's `readBackfillFacts`) asks the same question, so plan and counters moved to the new meaning together, and the counter split `reserved` / `shipped` of a backfill now equals the stock screens' «محجوز» / «مشحون».
- The envelope, the payloads and the schemas of `stock.shipped` / `stock.unshipped` are unchanged; only WHEN they are written moves, from the waybill to the handover. With every country OFF (today) nothing is written and nothing live moves.
## What S26c-1 changed — the two jobs that watch the counters (no door, shape or schema changes)

- **`erp-sequence`** (every two minutes): numbers the staged events of every company that has any (`sequenceErpOutbox`, the same function the events page calls), and tells the company admin once per six hours when an event has waited more than ten minutes. With the link off nothing is staged and the job is one read. Nothing changes for the ERP: `seq` is still gapless and ordered.
- **`compare-counters`** (hourly): for each country whose counter switch is `SHADOW` or `ON`, recomputes what the counters should hold from today's shelves (the backfill's own plan) and compares, in a READ ONLY repeatable-read transaction; a difference is a notice to the company admin (once per six hours). A country that is OFF is not looked at. Today every country is OFF: both jobs are no-ops that cost one read.
- A transaction that releases and reserves again (a box reshape, an order edit) now takes the advisory locks of all its products first, in key order — the order the counters need (`product locks → counter rows → outbox`).

## What S26c-3b changed — a returned parcel on the counters in SHADOW (no door, shape or schema changes)

- In a country whose switch is `SHADOW`, the returns desk (the single door and «استلام الكل») and the write-off door now also write the counter ops for a parcel that did not reach the customer: the units the desk counted sound go back to a shelf (`RETURN_SOUND`: `shipped −= q` on the row the parcel left, `available += q` on the receiving warehouse's row), every other unit still owed back (damaged or missing) is lost (`RETURN_LOST`: `shipped −= q`); a write-off loses everything still owed back. A parcel the counter still held only as `reserved` is `SHIP`ped first in the same call. A receipt that completes a write-off (the parcel turned up) puts its sound units on the receiving shelf only. The return ops emit no event of their own here (`stock.return_received` carries the desk's figures and is S27's); the `stock.shipped` of a first SHIP is the contract's as always. With the switch `OFF` (the default) nothing is written. No switch is turned on.
- What is owed back is the legacy's own rule (`returning-units`): a line's units less what the customer kept; an add-on whole when nothing was kept.

## What S26c-3a changed — a delivery on the counters in SHADOW (no door, shape or schema changes)

- In a country whose switch is `SHADOW`, recording a delivery (the manual status, the courier statement, a partial delivery at the door) now also writes the counter op `DELIVER` — the units that reached the customer leave `shipped`; a partial delivery takes only `deliveredQty`, the refused units stay on `shipped` until the returns desk (S26c-3b). One `stock.delivered` event per row, as S24 defined it. A parcel the courier gives up on (write-off) and the parcel swap are not deliveries: they are S26c-3b. With the switch `OFF` (the default) nothing is written. No switch is turned on.
- A delivery of units that were not on `shipped` (a parcel delivered that was never handed over) is first SHIPped by the shelf follower; if even that did not apply, DELIVER falls back to the hold and the counter event is marked `review` (the event the ERP reads has no such flag).

## What the books doors added (2027-01-01) — the order system's own figures, to SHOW

- **Shown, never booked.** `GET /books` and `GET /books/movements` answer what the order system's own screens print: wallets, revenue, costs, expenses, net profit by month, partners, goods. The ERP displays them as the order system's figures. It stores none of them, posts none of them to its ledger and adds none of them to its own capital or profit.
- **No second calculation.** Each figure comes from the function its screen reads (`walletBalance`, `profitToDate`, `partnerStatement`, `getCompanyAnalytics`, `bucketsForProducts` × `unitCostsOf`). Answers are kept for a minute, like the order system's own reports.
- **Scope `erp.books.read`**, its own: a key made before it answers `403 SCOPE_MISSING` on these two doors and keeps working on all the others. A new key is made on «رموز الأنظمة» for «الإدارة العامة».
- **`GET /books`** lists the real stores (a bench store is left out) and every wallet: `opening + in − out = balance`, three decimals, in the wallet's own currency (which need not be its store's). `store_id` is null for a wallet with no store.
- **`GET /books?store_id=`** is one store, in its currency. `since` is the day its profit starts counting (null: from the beginning); `profit` is everything since then; `months` is the same calculation for each calendar month, oldest first, the last twelve at most. The newest month may be after today: an expense can carry a day that has not come. `orders` counts every order of the store, whatever its day. `partners.split` is false when the shares do not add up to 100, and then `entitlement` and `balance` are null; `partners.uncounted` is how many draws have no value in the store's currency. `goods.in_warehouse` includes `reserved`; `on_road` is what left the building and is neither delivered nor back. A store that is not the company's, or is a bench store, is `404`.
- **`GET /books/movements`**: newest registration first, `limit` default 50, max 200, `after` is the last id of the page before (`next_after`, null on the last page); an `after` of another wallet is `400`. `at` is the day the money really moved when it was typed, else the registration. A reversed movement and its reversal are both listed and marked. The party and the note are free text and are **never sent**.

## Events

`stock.reserved · stock.released · stock.shipped · stock.unshipped · stock.delivered · stock.return_received · order.facts · expense.recorded · expense.voided · statement.matched · statement.approved · statement.order_corrected · collection.recorded · payout.requested · ads.manual_spend · product.changed · store.changed · courier.changed`, and the poke `erp.events_available`.

## Sample data

The examples use made-up countries («بلد تجريبي أ»), made-up currency codes and made-up stores. They are not the owner's data and the stand-in tags what it serves as «عيّنة تجريبية».

## What S26c-3c changed — the rest of the flows on the counters in SHADOW (no door, shape or schema changes)

- A hold let go of while its parcel is off the shelf (cancel after handover, a swap's box, a reshaped box, a shipped line edited out) is now two ops in one call: UNSHIP then RELEASE. The ERP sees `stock.unshipped` then `stock.released` for the same order.
- A line edit that rewrites the lines is RELEASE then RESERVE (net zero when the quantity is kept).
- A swap: the box that goes away is UNSHIP + RELEASE, the order born delivered is RESERVE + SHIP + DELIVER; the available figure does not move, the shipped figure drops by the box.
- Historical orders: an order imported as «Legacy import» holds nothing and emits nothing; a migrated order follows the legacy shelf like any other.
- Nothing is on by default: the country switch stays OFF and `erp.link` stays off.

