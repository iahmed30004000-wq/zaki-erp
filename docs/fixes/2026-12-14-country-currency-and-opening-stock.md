# Two fixes asked by Ahmad (14/12): each country works in its own currency · opening stock without a wallet

Status: PLAN ONLY — nothing is built. Written after reading the code. Both touch money arithmetic, so every build PR is a DRAFT («بيستنى أحمد»); the first one needs a migration, which stops for the owner.

## What the code does today (read, not guessed)
- **One base currency (USD) for every figure.** `post()` (`src/core/ledger/post.ts`) gives each line `rate` and `amountBase = round6(amount × rate)`; a currency with no rate for the entry's day is refused (`RATE_REQUIRED`: «ما في سعر صرف لـJOD بتاريخ …»). The database repeats it: the trigger `journal_entry_must_balance` (migration 0002) requires Σ `amountBase` of an entry = 0. The same refusal sits in `stock/receive.ts` (preview), `expenses`, `wallets/transfers`, `damage/settle`, `statements/*`, `capital`.
- **About 15 tables carry a NOT NULL base figure** (`journal_line.amountBase`, `batch.valueBase`, moves, cost lines, assembly, damage, statements…): 40 source files read `amountBase`, 37 read `valueBase`. A batch's value, its FIFO cost, COGS, capital and profit are all in base.
- **Why a JOD receipt is refused:** a cost line is `STOCK ← WALLET` in the wallet's currency (JOD); the stock line needs a JOD→USD rate for that day, and the owner never typed one.
- **Opening stock already exists, but only in the base currency:** the opening count (`counts/approve.ts`, mode OPENING) posts `STOCK_* ← EQUITY_OPENING` with no wallet, from an approver-typed unit cost. It needs two people (count + second hand) and the price is typed in USD. Nothing on the receipt screen offers it.

## What works TODAY with no code (for Ahmad, unblocks him now)
1. «أسعار الصرف» → type a manual rate for JOD (the day's rate, once; it stays valid for the days after until another is typed). The receipt then saves in JOD and the base figure is frozen at that rate.
2. For goods paid for before the system: the opening count with the price typed in USD.
Both are the old behaviour he called wrong; they are only the bridge.

## Fix 1 — each country in its own currency (design)
Goal: a movement in its country's currency saves with no exchange rate; conversion happens only on «كل البلدان» screens; a missing rate shows «— بده سعر صرف» and never blocks a save.

Recommended design («unrated lines»), smallest that is honest:
1. **Migration (additive, needs Ahmad):** `rate` and `amountBase` of `journal_line` (and the base figures of the tables a receipt/expense/transfer writes) become NULLABLE = «unrated»; the balance trigger balances **per currency** for an entry that has an unrated line (Σ amount per currency = 0) and in base otherwise; one narrow rule lets a NULL base be written ONCE (never changed after) so a rate typed later can rate old lines without editing history. `rollback.sql` with a guard.
2. **`post()`:** a line whose currency has no rate for the day is written unrated instead of refused; an entry is allowed only if it balances (per currency when unrated). A rate typed later for that day/currency rates every unrated line of it once (a pass, append-only in spirit, audited).
3. **Batches:** a receipt with an unrated cost line keeps the line's own-currency amount and the batch is `costPending` (the existing flag: outside every cost figure and capital until priced) until the rate exists; then the existing late-pricing path (`stock/pricing.ts`) values it. No new concept.
4. **Readers:** every total that adds base figures counts rated lines only and says «N حركة بدها سعر صرف» next to the figure (never zero, never a guess): wallets totals, capital, profit, analytics, expenses allocation.
5. **A country's wallets, expenses, transfers, receipts, damage** save in the country's currency — the screens already show the wallet's own currency; what changes is that the rate is no longer a precondition.
Alternative (not recommended): a second book per country. It doubles every report and breaks FIFO/profit continuity.

Build order (one draft PR each, `بيستنى أحمد`): 1a migration + trigger + `post()` unrated + tests (balance per currency, rating once, replays) · 1b receipt/cost line/preview + `costPending` hand-over · 1c expenses, transfers, damage, statements · 1d readers: totals with «— بده سعر صرف» · 1e the rating pass when a rate is typed.

## Fix 2 — «رصيد افتتاحي» when receiving a batch (design)
- On «استلام دفعة» a cost line may name **«رصيد افتتاحي»** instead of a wallet: posts `STOCK_* ← EQUITY_OPENING` in the country's currency, raises the stock and its value in capital, and takes nothing from any wallet. It needs a price (not the «بدون سعر» path), the proof/reason rule stays, and it is audited as an opening receipt. It reuses `postCostLine` with a source of «opening» — no new table, no migration by itself (`EQUITY_OPENING` exists). In JOD it needs Fix 1; until then it works in the base currency only.
- **The wallet «رصيد افتتاحي — الأردن»** that was made only to open the button: never deleted. Once Fix 2 is live and it holds no entry, the owner presses «أوقف» (`wallet.stop`: it leaves every list, keeps its history). If any entry was posted on it, it stays and is explained on its page.
- The 10 materials (ITM-000001..010) wait for their batches: they are received through Fix 2 (or today through the opening count at a USD price).

## Questions for the coordinator
1. Fix 1 needs a migration (nullable base figures + a changed balance trigger): confirm Ahmad is asked, or choose the bridge (type a JOD rate) for now.
2. Is it right that a receipt in a currency with no rate is `costPending` (outside capital) until rated, rather than valued at a guessed rate?
3. Fix 2 alone (base currency, no migration) can ship first; the JOD part follows Fix 1. Start with it?
