# The order system's money swap — impact table and ordered prompts (for the order-system session)

Written 16/12 by the ERP session, by Ahmad's order (via the coordinator, 15/12 22:18): the ERP is linked to the order system in full — orders and stock, matching, returns, and wallets. This file is what the order system's session needs; **the ERP repository is the only one this session touched.** The coordinator hands this file over.

## What is already linked (nothing to do)
| Domain | ERP side | Order-system side |
|---|---|---|
| Stock, reservations, shipping, delivery, returns (`stock.reserved … stock.return_received`) | built (S13, handlers registered) | built S24–S26 (counters + shadow writers); Jordan stays OFF until «طنين» is counted |
| Order facts (`order.facts`), products, stores, couriers | built | built |
| Statement matching, approval, corrections, collections (`statement.*`, `collection.recorded`) | built (S14 consumers; a no-rate day waits «عالق» in the inbox and applies on the next pull) | **NOT built** — S30 below |
| Store expenses (`expense.recorded/voided`) | built (S14) | **NOT built** — S29 below |
| Staff payouts (`payout.requested`) | built (S14) | **NOT built** — S31 below |
| Wallets and expense types to the order system (`PUT api/v1/erp/mirror`: `wallets`, `expense_types`) | built 16/12 (PR on `zaki-erp`, wallets with their whole store list; a wallet whose currency is not its country's goes with `country_id: null`) | the door accepts them since S25; **nothing reads the mirror tables yet** — S29 below |
| Store's own movements (`GET {erp}/api/v1/store-movements`, `store-summary`) | built | not read yet — S29 below |

The key of each system is typed on its «الربط» screen and stored sealed; no server variable is used. The contract only grows by optional fields (`contracts/oms-erp.v1`, `erp-oms.v1`).

## Impact table
| Step | Repo | Touches | Migration | Money | Switch |
|---|---|---|---|---|---|
| S29 store expense + wallet picker + «حركات المتجر» | order system | `api/finance/route.ts`, `lib/erp/money-mode.ts` (new), `lib/erp/erp-client.ts` (new, server-side call of `erp-oms.v1`), `StoreExpenseForm`, `StoreMovementsScreen`, `bench-book.ts` | yes, additive: nullable `expenses.erp_wallet_id`, `erp_type_id`, `commission_amount`, `sync_state` + `rollback.sql` | yes | per-country «money mode» OFF · SHADOW · ON, OFF by default |
| S30 statement money | order system | the statement doors (`match`, `decisions`, `resolve/link/swap/order-action`, `[id]` approval, `receipts`), `statement-close`, `settle-clean`, `partial-delivery`, «صلّح الطلب», `tracking/collect` | none planned | yes | same switch |
| S31 payouts + partners card leaves | order system | `finance/commission/payout`, `payroll/payslip`, `finance/partners/**`, `PartnersCard`, `PartnersSection` | none | yes | same switch |

Order: S29 → S30 → S31. One PR each, each behind the per-country switch, OFF everywhere on merge; the switch is turned on first on the test copy. Nothing here touches the ERP repository.

## Prompt S29 — store expense and wallets (order-system session)
Do exactly `docs/plan/03-build-plan.md` S29 (copied in the ERP repository, `docs/plan/`). In short:
1. Read `erp_wallets`/`erp_wallet_stores`/`erp_expense_types` (already filled by the ERP's mirror) for the form: النوع, المبلغ والعملة, المحفظة (only wallets linked to the store), عمولة (optional), التاريخ, ملاحظة (no customer names).
2. Money mode ON for a country: save the expense row and write `expense.recorded` into the outbox **in the same transaction**; do not call `pay-from-wallet`; cancelling writes `expense.voided`. SHADOW writes both. OFF = today, byte-identical (golden test).
3. «حركات المتجر»: read `GET {erp}/api/v1/store-movements` (read key from «الربط»), show the store's movements with a wallet filter, never a whole-wallet balance to a store role; ERP unreachable → the last page with «آخر تحديث …».
4. A hand-written bench ad spend emits `ads.manual_spend`.
5. Events carry ids, amounts, currency, store, wallet and type ids, day. **No customer name, phone or address** (`pii-guard`). Idempotency key includes the company.
6. Tests: ON writes no `wallet_movements` row and one outbox row · a wallet not linked to the store is refused · OFF unchanged · SHADOW both. Migration additive with `rollback.sql`. Never accept a database reset.

## Prompt S30 — statement money
Do S30 of the same plan: emit `statement.matched` the first time no line is undecided, `statement.approved` on approval (ON: **no** local `recordMovement`), `statement.order_corrected` on a later change, `collection.recorded` on collect; the receipts door's wallet picker = the store's `erp_wallets`. Events carry per-order figures and delivered pieces and no customer field. The ERP side turns them into a receivable, then a wallet movement, split across products by pieces; with no exchange rate the ERP leaves the event «عالق» and applies it after the rate is typed — the order system sends it once and does nothing about it. Tests: ON approval writes no wallet movement and emits once; a second approval is refused (`ALREADY_APPROVED`); OFF golden unchanged; the matching tests untouched.

## Prompt S31 — payouts and partners
Do S31: ON → the commission and payslip payout pickers show `erp_wallets`, emit `payout.requested` once carrying the **role, never a name**, and write no local movement; the partners doors answer `MOVED_TO_ERP` for an ON country (banner + link) and are unchanged for OFF.

## Rules that do not bend
No push to `main`; one agent per branch; every PR starts with its DEFINITION OF DONE; migrations additive and hand-written with `rollback.sql`; money steps merge only on green CI; a merge is not a deploy (Ahmad's «Redeploy»); the Jordan counter stays OFF until «طنين» arrives and is counted.
