# oms-erp.v1 — the contract between the order system (OMS) and the ERP

**Status: PROPOSED.** The ERP wrote this contract from `docs/plan/02-architecture.md` §10.1–10.5. The OMS side does not exist yet (it is built in the OMS repository, by its own owner, after this proposal is accepted). Until then the ERP is developed against `tools/fake-oms`, which answers exactly the examples in this folder.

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
| `GET /api/v1/erp/registry` | ERP reads | `registry.response` |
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

## Events

`stock.reserved · stock.released · stock.shipped · stock.unshipped · stock.delivered · stock.return_received · order.facts · expense.recorded · expense.voided · statement.matched · statement.approved · statement.order_corrected · collection.recorded · payout.requested · ads.manual_spend · product.changed · store.changed · courier.changed`, and the poke `erp.events_available`.

## Sample data

The examples use made-up countries («بلد تجريبي أ»), made-up currency codes and made-up stores. They are not the owner's data and the stand-in tags what it serves as «عيّنة تجريبية».
