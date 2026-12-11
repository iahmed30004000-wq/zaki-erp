# STATE — where the build stands

Kept current after every step. Read this first in a new session, then `AGENTS.md`, then the step in `docs/plan/03-build-plan.md`.

## Now
- **Part one (S00–S19, the ERP by itself): done and merged.** CI green on every merge. The look pass before the gate is merged (PR 22). The three review subagents are in `.claude/agents/` (PR 23).
- **S20 (the gate):** the owner reviewed the stages built so far and said «كمّل» (10/12). The `gate-report` script was *not* built (the supervisor said not to).
- **S21 (baseline and compare, read-only): done.** It lives in the order system's repository: [zaki-ai-OSM#709](https://github.com/iahmed30004000-wq/zaki-ai-OSM/pull/709), squash `dd3bda5`; `scripts/erp/{baseline,compare}.ts`, how to run: `docs/erp-plan/baseline.md` there. Two things the plan's rule 15 asks and S21 did not do: the `crm-oms-guard` skill was not loaded and the PR has no discovery table (read-only step, no route, no migration); both are done from S22 on.
- **S22 (the test copy): done.** [zaki-ai-OSM#710](https://github.com/iahmed30004000-wq/zaki-ai-OSM/pull/710), squash `b3898dd` (merged by the coordinator after the written check). `scripts/erp/neutralise-test-copy.ts` + `docs/erp-plan/runbook-test-copy.md` there. The owner creates the marker table `_test_copy` on the copy by hand (ruled: stays his manual step); the copy gets its own encryption keys and staff 2FA is off on it. The DB tests (27) run only on a scratch Postgres with «test» in its name, not in CI (pure tests and the schema guard do).
- **S23 (the order system can be read): done.** [zaki-ai-OSM#711](https://github.com/iahmed30004000-wq/zaki-ai-OSM/pull/711), squash `bf9b535` (merged by the supervisor after the written check; the order system was redeployed by them). Three read doors `GET /api/v1/erp/{registry,events,counters}` (scope `erp.read`), the outbox `erp_outbox` + `erp_outbox_seq` (additive migration `20261211120000_erp_outbox`, `rollback.sql`), poke event `erp.events_available`, switch `erp.link:<companyId>` **off for every company, and turning it on is Ahmad's** (`scripts/erp/erp-link-switch.ts`). Ruled by the supervisor: `seq` is per company and gapless (locked counter row) instead of `bigserial`; revisit the lock with S24 (`BACKLOG_P2.md` of the order system, ERP-S23-2). `oms-erp.v1` is now owned by the order system; this repository holds a verbatim copy (PR 27, `3994219`). Counters answer an empty page until S24.
- **S24 (counters and the single writer): done.** [zaki-ai-OSM#712](https://github.com/iahmed30004000-wq/zaki-ai-OSM/pull/712), squash `5332b69` (merged by the supervisor after the written check). Additive migration `20261211140000_stock_counters` (`stock_counters`, `stock_counter_events` append-only, `store_warehouse_links` + four nullable columns, `rollback.sql` with a guard), the reducer and the one writer `applyCounterOp`, the real `GET /api/v1/erp/counters`, the backfill and compare scripts (`scripts/erp/`, dry run by default). **Nothing calls the writer yet** (S25, S26) and every country's counter mode is OFF. Ruled by the supervisor: (1) `available` stays as the plan says (pending exits/transfers are carved out), so **before any live cutover the pending exits/transfers are cleared first**; the cutover itself is Ahmad's; (2) extra event columns, `UNIQUE(company_id,key)`, source `BACKFILL`, `company_id` on `store_warehouse_links` stay; (3) in-transit units not counted and unsourced holds charged to the store's home warehouse stay; (4) **the outbox company-row lock is fixed as the first job of S26** (ERP-S24-8). Contract copy refreshed in this repository (S24 section).
- **S25 (the five write doors): done.** [zaki-ai-OSM#713](https://github.com/iahmed30004000-wq/zaki-ai-OSM/pull/713), squash `5e105ec` (merged by the coordinator after the written check; the order system was redeployed by them). `POST /api/v1/erp/stock/apply`, `PUT /api/v1/erp/{mirror,warehouse-links,product-links,reference-costs}` (scope `erp.write`, `Idempotency-Key`, one shared door `src/lib/erp/write-door.ts`); additive migration `20261211170000_erp_mirrors` (`erp_wallets`, `erp_wallet_stores`, `erp_expense_types`, `countries.erp_managed_at`, `warehouses.erp_managed_at`, `rollback.sql` with a guard). Ruled by the coordinator: (1) the four structure doors write **without** `erp.link` (it stays for the broadcasts only); (2) the ERP becomes master of the name and active flag of a country or warehouse it touches, **never** its currency, code or time zone; (3) moving a product link is allowed and audited, and the counter left under the old item key is handled in S26/S27. Contract copy refreshed in this repository (S25 section). The ERP's pushers (S13) can now be pointed at the real doors **only** when Ahmad turns `links.oms.pushCounters` on for the test copy.
- **S26a (the outbox lock fix, ERP-S24-8): done.** [zaki-ai-OSM#715](https://github.com/iahmed30004000-wq/zaki-ai-OSM/pull/715), squash `e4bfdee` (merged by the supervisor after the written check). A writer of an outbox event now only stages it in `erp_outbox_pending` (one insert, no lock on the company counter row); a sequencer (`sequenceErpOutbox`, `FOR UPDATE SKIP LOCKED`, nothing waits) numbers the committed ones into `erp_outbox`, before every `GET /api/v1/erp/events` answer and inside the poke after its 2-second coalescing. `seq` is still per company and gapless; its order is the sequencer's numbering order (accepted by the supervisor, written in the contract README «What S26a changed»; `at` is staging time, read by `seq` never by `at`). Additive migration `20261211200000_erp_outbox_staging` (+ guarded `rollback.sql`). Shapes, schemas and the switch are unchanged; `erp.link` and every counter mode stay off. Contract copy refreshed in this repository.
- **S26 is split (supervisor's ruling): each part its own PR and its own stop for the written check.** **S26b: shadow writers for reserve and release — done** ([zaki-ai-OSM#716](https://github.com/iahmed30004000-wq/zaki-ai-OSM/pull/716), squash `41574b9`, + the `guardedRead` fix [#719](https://github.com/iahmed30004000-wq/zaki-ai-OSM/pull/719), squash `dd29aaa`: a raw read that fails inside the order's transaction can no longer abort it, even with every country OFF). **S26c-1: done** ([#721](https://github.com/iahmed30004000-wq/zaki-ai-OSM/pull/721), squash `566ee36`): the jobs `erp-sequence` (every 2 min, numbers staged events, alerts on a stuck one) and `compare-counters` (hourly, read only, SHADOW/ON countries only), and the product locks of the doors that reserve twice. **S26c-2: done** ([#723](https://github.com/iahmed30004000-wq/zaki-ai-OSM/pull/723), squash `98c9f29`): `shadowShelf(tx, orderId)` is the one function, called by every writer of `labelPrintedAt` / `shippedAt` / `shippingStatus` after its own write; it moves SHIP / UNSHIP from the order's own facts, never fails or delays the order; a guard test lists every writer; additive index migration `20261211210000_stock_counter_events_order_idx` (+ `rollback.sql`). Nothing is switched on: `erp.link` and every country's counter mode stay off.
- **S26c-3 is split (coordinator's ruling, 11/12): 3a delivery · 3b returns · 3c replacement, parcel swap, line edits, migrated history.** **S26c-3a: done** ([zaki-ai-OSM#725](https://github.com/iahmed30004000-wq/zaki-ai-OSM/pull/725), squash `bd01a03`): `consumeOrderStock` — the one door of every delivery — calls `shadowDeliver` (DELIVER from the order's own counter events; a partial delivery takes `deliveredQty`, the refused units stay on `shipped`; a write-off is not a delivery); and ONE shadow budget per transaction (2.5 s, 50 savepoints that wrote). **S26c-3b: done** ([#727](https://github.com/iahmed30004000-wq/zaki-ai-OSM/pull/727), squash `f38a04f`): the returns desk and the write-off door call `shadowReturn` (RETURN_SOUND for the sound units, RETURN_LOST for the rest; a receipt that completes a write-off is found stock; the arithmetic is the pure `planReturn`, tested without a database). Both: shadow only, a country that is OFF costs one guarded read, no migration, nothing switched on (`erp.link` and every counter mode stay off). Contract copy refreshed here. Own mistake found and said: the S26c-2 migration `20261211210000_stock_counter_events_order_idx` was a silent no-op (S24 had already made an index of that name); nothing harmed, the schema line it added is removed (BACKLOG ERP-S26c-7g).
- **Next: S26c-3c** (replacement orders, the parcel swap, line edits, migrated historical orders; bulk prefetch and the OFF-mode cost in BACKLOG ERP-S26c-6/7/8). **No country goes to SHADOW before it** (BACKLOG ERP-S26b-1).

## Merged steps (this repository, squash PRs)
| Step | PR |
|---|---|
| A (plan, AGENTS.md, amendment of 10/12) | 1 |
| S00 shell, login, roles, layout, themes, guards, CI | 2 |
| S01 currencies and ledger | 3 |
| S02 registry | 4 |
| S03 the link, `oms-erp.v1`, the order-system stand-in | 5 |
| S04 items, variants, recipes, product links | 6 |
| S05 wallets, movements, transfers, daily closing | 7 |
| S06 expenses, store↔warehouse links | 8 |
| S07 partners and draws | 9 |
| S08 batches, FIFO, receiving | 10 |
| S09 assembly orders | 11 |
| S10 transfers between warehouses | 12 |
| S11 damage and receivables | 13 |
| S12 counts | 14 |
| S13 stock link, reconcile | 15 |
| S14 money link | 16 |
| S15 ads | 17 |
| S16 capital and profit | 18 |
| S17 analytics | 19 |
| S18 doors, task-system link, drafts, restock date | 20 |
| S19 assistant, providers, proposals | 21 |
| look pass before the gate | 22 |
| review subagents + the rule | 23 |
| STATE.md + Compact instructions | 24 |
| S21 (in `zaki-ai-OSM`) | OMS 709 |
| S22 (in `zaki-ai-OSM`) | OMS 710 |
| S23 (in `zaki-ai-OSM`) | OMS 711 (+ contract copy: 27) |
| S24 (in `zaki-ai-OSM`) | OMS 712 (+ contract copy: 29) |
| S25 (in `zaki-ai-OSM`) | OMS 713 (+ contract copy: 30) |
| S26a (in `zaki-ai-OSM`) | OMS 715 (+ contract copy: this PR) |

## Open items the owner or the supervisor should know
- The OpenAI-compatible provider shape and the `/api/mcp` wire format are **not verified against the vendors' docs** (the sandbox could not reach those hosts); proven only against stand-ins. Listed in `BACKLOG_P2.md` («From S19»). The supervisor ruled: no new network hosts, keep the stand-ins.
- Contracts to the other systems are **proposed** (`contracts/*/README`); they become agreed when the owner of each system accepts them.
- `BACKLOG_P2.md` holds everything noticed and not fixed, by step.

## Environment notes
- Four DB tests depend on the time of day (`analytics` «storage time», two in `links`, one in `money-link`): they failed on a run that straddled midnight UTC (PR 24) and passed on the rerun. If CI goes red near 00:00 UTC on a docs-only diff, rerun after 00:05 before looking elsewhere; fix them (inject the clock) when someone touches those files.
- Local checks need `DATABASE_URL`, `ENCRYPTION_KEY`, `BOOTSTRAP_TOKEN` (a local Postgres 16). Without a database the DB tests skip loudly.
- The stand-ins used by the browser tests: `tools/fake-oms` (4010), `tools/fake-workspace` (4011), `tools/fake-ai` (4012); each refuses to start without its `FAKE_*=yes`.
