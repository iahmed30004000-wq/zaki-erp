# BACKLOG_P2 — noticed outside the step in hand

Each line: what · where it was seen · why it was not done now.

## من المراجعات

- **Login throttle for unknown emails.** Failures are counted on the user row, so a guess at an email that does not exist is not throttled per account (the answer and its cost are the same as for a wrong password). A per-address limiter belongs with the reverse-proxy setup (S35, deploy), not in the app. · S00 · needs the deploy topology.
- **TOTP screens.** `src/core/auth/totp.ts` and the login second step exist and are tested; the screen where a person turns the second step on («أمان حسابي») is not in S00's list. · S00 · offered to the owner after the gate.
- **User scopes (country / warehouse).** `UserScope` is in the schema; the screen that fills it needs countries and warehouses, which arrive in S02. · S00 → S02.
- **«Remix Icon License 1.0» text.** Not in the npm package and never written from memory; `licences-travel.test.ts` carries a TODO until the supervisor supplies it as `packages/zaki-ui/REMIX-ICON-LICENSE.txt`. · S00.
- **Standalone output and `next start`.** The e2e run uses `next start`, which warns that `output: 'standalone'` prefers `node .next/standalone/server.js`. It works; switching the e2e to the standalone server would also test the Docker path. · S00.

## From S01 (money, rates, ledger)
- **The daily rates fetch has no scheduler yet.** It runs once a day when the first person opens «أسعار الصرف» (`after()` on that page; the 24-hour gate lives in `rates.attemptedAt`), plus the «جيب الأسعار هلق» button. A real nightly runner arrives with the jobs of S16 (`src/jobs`), which should call `refreshRates` too.
- **«دفتر القيود» shows the document type as its identifier** (`docType`) until each document step (S05 onwards) gives its documents an Arabic name; the lines already show Arabic account names.
- **Done 26/12 (decision 6):** a day with no rate reads the last known rate of `rates.carryMaxDays` days before it («سعر قديم»), read-only in `rateFor`. **Not built:** a mark on the journal line itself (which lines used a carried rate is not kept once a real rate arrives for that day); whether manual-only currencies (typed by the owner every day) should carry on a working day before he types is his call — today they do.
- **Money in the ledger is limited to three decimal places per line** (the column type); a caller with more places must round first (the refusal says so). Check against any currency with a smaller minor unit when wallets arrive (S05).

## From S02 (the registry)
- **S08 must register the warehouse stock counter** (`registerStockCounter` in `src/core/registry/holds.ts`). Until then a warehouse is protected from being stopped by the ledger value of its stock accounts only; units come with the batch tables. The test «a warehouse that holds units cannot be stopped» already proves the seam.
- **The seven list pages share one route `/general/[list]`** (the plan names seven page files; one dynamic page with the lists described as data serves them all and a new field is one edit).
- **Supplier contact is a free-text `contact` field**, not `phone`: the plan's model had `phone`, but the public-repo rule «no phone anywhere» is simpler to keep with one text field the owner fills in his own database.
- **Stores, store↔warehouse links and a keeper's scope (`UserScope` screen)** belong to S03 (the link) and are not in S02: no store exists in the ERP before the order system is linked.
- **Seeds are in the migration** (`0003_registry`) rather than a TypeScript seed file, so every database — including ones set up before S02 — gets the labelled defaults once, and nothing re-creates a row the owner renamed or stopped. Expense-type default levels and splits are labelled samples for the owner to confirm.

## From S03 (the link)
- **Store↔warehouse links and a keeper's scope screen** (`UserScope`) are still unbuilt: S03 mirrors the stores read-only; the warehouse links (`PUT /erp/warehouse-links`) need the product screens of S04 and are queued there.
- **One extra table, `registry_snapshot`.** The plan lists five tables for S03; the last full registry read (products, couriers, campaigns) is kept whole in a sixth so S04 (items linked to products) can read it without calling the order system again. Rollback drops it with the others.
- **The background runner lives in the web process** (`src/instrumentation.ts` → `src/jobs/runner.ts`, one loop, every `links.pullEverySeconds`). If the deploy ever runs several replicas the inbox lock and the Idempotency-Keys keep that correct, but a separate worker container would be cleaner (S35, deploy).
- **A held event type is replayed when its handler arrives.** Every contract type without a handler (stock, money…) is stored `HELD`; the cursor passes over it. The step that adds the handler calls `registerHandler`; the runner's `releaseHeld` + `processInbox` then replays the held rows in `seq` order. S08/S13/S15 must each add a test of that replay for their own types.
- **The mirror push is queued only when the link is on**, plus one full push when it is switched on and the button «ابعت البلدان والمخازن». Wallets and expense types join the mirror in S05/S13.
- **Sample data can never be imported.** «استيراد أولي» refuses when the last registry came from the stand-in; a real order system answers without the `X-Stand-In` header.
- **The stand-in's reducer ignores per-country negative-stock rules** (it always allows RESERVE below zero, as the sample country does). The real counter (S23) enforces them.
- **Poke** (`/api/hooks/oms`) triggers a pass in the same process only; with several replicas the other ones pull at their next minute.

## From S04 (items, variants and product links)
- **Product links are stored here and pushed to the order system by S13.** S04 does not enqueue `PUT /erp/product-links`; the stand-in's `erp_item_id` stays empty until S13 (the push needs the cost and stock figures that step adds).
- **The warehouse filter of the items list is left out** until stock exists (phase 3); the «الكل / متاح» figures on a card show «—» for the same reason, not a made-up zero.
- **Keyboard on a component:** Space puts it on the product at once (the pointer path is the only one with a drop position). A mistake is one «تراجع» or one drag out.
- **Items made from the stand-in are tagged `isSample`** (from the store's flag) and shown «عيّنة تجريبية»; a store product marked test makes a «تجريبي» item hidden from the owner's day unless the chip is on.
- **A product with a null `source_type` becomes «جاهز»** (READY); the owner changes it in «عدّل». The contract gained an optional `source_type` and `data.pairs` (both optional, v1 stays compatible); the order system's owner must confirm them.
- **If the automatic linking fails** (it runs after a registry read and after each product event, outside their transaction on a read) the products simply stay in «منتجات بلا ربط» and the button there can be used; nothing is lost.
- **Store↔warehouse links** (and the keeper's scope screen) are still pending, see S03.

## From S05 (wallets, movements, transfers, daily closing)
- **«حركة جديدة» opens only «داخل آخر» (money in).** The expense and the partner's draw are written by their own screens (S06, S07) through their own documents; they land on the same WALLET lines and show on the wallet page. A hand money-out has no type until then.
- **The 11 wallets of `05-migration-golive.md` §3 are typed by the owner** (their names are not in this public repo): on erp-test through «محفظة جديدة» (name, currency, kind, country, stores), on launch day through the wizard of S34. S05 ships no seed of wallet names.
- **No `src/app/api/money/**` door yet.** The screens use server actions and server pages; the read door the order system uses (`GET /api/v1/store-movements`) and the wallets mirror (`PUT /erp/mirror` with wallets) are S14's job, over the same ledger lines.
- **A wallet may go below zero** (decision 5 of 26/12: stays allowed, red figure, «تحت الصفر» chip and a note on its page). **Not built:** a warning in the sheet at the moment a money-out takes a wallet below zero, and a card on the home screen.
- **A movement's running balance is computed from the whole wallet history on each page view** (one query, sorted in memory). Fine for thousands of lines; a stored running column is a P2 if a wallet reaches hundreds of thousands.
- **FX_DIFF line of a transfer** is written as ±0.001 at the rate that gives the exact six-place base difference, because a line's amount keeps three places and its base six; reports read `amountBase`, which is exact.
- **Closing: no «blocking» of the next day.** The OMS blocked a day when yesterday's difference was unexplained; here the explanation is required when the closing is recorded, so no unexplained row can exist. An unapproved closing does not block either (it only waits).
- **Totals of the wallets screen are in the base currency at each line's frozen rate**, labelled so; a revaluation at today's rate is the capital screen's job (S16).

## From S06 (expenses and the store↔warehouse links)
- **BY_ORDERS and BY_SALES have nothing to read yet.** They weigh a store by the month's delivered orders and net sales, which `OrderRef` (S13) and `StatementShare` (S14) fill. Until then `loadBasis` returns an empty basis, so the split falls back to EQUAL and «كيف انقسم؟» says so for each line (`fellBack`). S13/S14 replace the one reader, `src/core/expenses/basis.ts`; the nightly pass then moves the current month's shares.
- **Past months are frozen.** A link change and the nightly pass rebuild only the current month; a month that is over keeps the split it was given when its expenses were typed. A late order or a corrected link in an old month does not move it (a reversing entry for the expense, then a new one, is the way to restate it).
- **The «بانتظار التسجيل» tab** (expenses the Team or the order system asked for) waits for S15/S18; the OMS `expense.recorded` handler comes with S14 (sources `STORE`, `ADS`, `PAYROLL`, `TEAM` are already in the table, unique on `(source, sourceRef)`).
- **Rounding.** Each expense is rounded once to `expenses.allocationPlaces` (default 2) and every split keeps the shares adding up to it, the leftover going to the biggest share, the first on a tie; so a sum of many small expenses can differ by a cent or two from splitting their total once. This is the owner's example's own rule.
- **PERCENT tables apply to the children of the expense's own level only.** Below that the split follows the sales (equal until there are sales). A table is typed per expense; a saved table per expense type is a P2 if the owner repeats the same percentages.
- **A warehouse with no store linked stops the split there** (the amount stays on the warehouse, with a line saying so); a country with no warehouse goes straight to its stores. The «ربط المتاجر بالمخازن» screen is where that is fixed; the push of the same links to the order system (`PUT /erp/warehouse-links`) is S13's.
- **«كلفة كل مكان» is for the current month only** in this step; a month picker and the per-product view come with the profit screens (S15–S17).
- **The list reads «عام» as «كل البلدان»** and a voided expense stays on it marked «ملغي»; an expense is never edited, the fix is «ألغِ» and a new one.
- **A wallet in a currency with no rate for the day** refuses the expense with the ledger's own sentence; the owner types the rate from «أسعار الصرف».

## From S07 (partners and draws)
- **The entitlement shows «—» until S16.** «نصيبه» is `share × the real profit since the launch`; the real profit is computed by the profit step. `statementOf(client, netProfit)` takes it as an argument and the page passes `null` for now, so nothing is invented, no one is shown «مكسور عليه», and the draws are counted from today. S16 passes the number and the same screen fills in.
- **The statement counts draws from the ledger, not from `partner_move`.** It sums each partner's `EQUITY_PARTNER` lines, so a draw in kind written by the stock steps (S12, «سحب شريك» out of stock) lands in his statement by the same door with no change here. Money draws and injections are in the statement in the base currency at the rate frozen when each was posted.
- **The share rules are the owner's of 13/11, ported with their sentences** (names ≥ 2 characters, not twice, shares in (0, 100] with two decimals, active shares exactly 100.00); the arithmetic is rewritten in Decimal.
- **Partners are never deleted, only stopped.** A stopped partner keeps his name on his draws and is listed only while his draws stand; he is out of the split (shares are today's shares for all history). A new draw for him is refused.
- **Part-moves of a draw** are not built, by decision 8 of 26/12: a draw is written on the company as a whole and never moves a store's profit (a test locks it).
- **`PartnerMove.reversalOfId` of the plan is not a column:** a reversal is the ledger's own reversing entry, and «معكوس» is read from it, like an expense's.
- **The wallet's page calls the new documents by name** («سحب شريك», «إيداع شريك», «مصروف») and offers no «عكس» for them there: they are reversed from their own screens.

## From S08 (batches, FIFO, receiving)
- **Only `PURCHASE` batches are received here.** The `OPENING` kind (counting the stock the owner already holds on the first day) belongs to the migration step, and the `ASSEMBLY` kind is made by S09–S10 when an order finishes; the table already holds `kind`, `sourceBatchId`, `assemblyOrderId` for them.
- **A new item cannot be created inside the receive page.** The owner picks an existing item; «صنف جديد» is on the items screen. An inline «+ جديد» for items needs the item sheet to travel into a second sheet.
- **A price written late reaches only what is left.** The first price and every correction give the units still in the batch their share; the share of units that already left is booked as `EXPENSE ← STOCK` under the expense type named by the setting `stock.priceDifferenceType` (a finished order keeps the cost it was frozen with). Open assembly orders are re-priced by S09, which reads the batch's value at the moment it pulls.
- **FIFO order is `(fifoAt, receivedAt, id)`.** `fifoAt` equals the receipt moment for a purchase; an assembly output batch is new goods and takes the moment of «جاهز» (S09). A transfer or a return keeps the original `fifoAt` (S10).
- **`issueFifo` posts no ledger entry.** It lowers the batch (count, variant count, value) and writes the negative moves; the document that calls it (assembly pull, damage, shipping) posts its own entry from the pieces it gets back, so that each taker chooses its accounts.
- **The photo of a receipt lives in the database** (`proof_file`, `bytea`, capped by `stock.proofMaxKb`, default 4096 KB, served only to `items.view`). It is fine for the first months; a bucket and a thumbnail are P2 if the table grows. Body limit of server actions is 8 MB in `next.config.ts`.
- **`CounterMirror` is created and unused** until S13 (the order system's counters).
- **Commission and currency per line.** A cost line's currency is its wallet's; to pay one freight bill from two wallets, add two lines. A commission rides on the line and is part of the item's cost, flagged in the ledger.
- **The «متاح» chip on the item is the same as «الكل» for now:** nothing is reserved until S09 (assembly orders reserve).
- **The moves list is read-only and paged by sequence number** (`stock.pageSize`, default 40); an export is P2.

## From S09 (assembly orders)
- **The output batch is created at «جاهز», not at the first pull.** The order carries the WIP until then; `Batch.status IN_ASSEMBLY` is therefore never used for assembly output (the column value stays for a later need). A batch's receipt fields are write-once by trigger, so a zero-count batch could not be completed later.
- **Stock value moves post at six places.** `post()` gained an optional `baseAmount` on a base-currency line (the three-place `amount` must be within 0.001 of it): a unit's share of a batch is not a whole number of thousandths, and rounding each pull would leave dust in `STOCK_MATERIALS`. Cost lines from a wallet are untouched.
- **A lot priced after it was pulled** (`reprice.ts`): the share of the units the order took goes to the WIP (open order) or to the finished batch (done order: what is still there carries it, the part already gone is booked as a price difference); `costPending` of the output clears when no lot of the order is unpriced. A price **correction** (not the first price) never reaches a finished order, by the plan's rule.
- **Materials with colours and sizes cannot be pulled** (refused with a sentence): the recipe and the picker treat a component as one count. Say if the owner assembles from coloured components.
- **A cost added to an order cannot be taken back** (no reversal screen); an order with a cost cannot be cancelled. A mistaken cost is a P2: a reversing `assembly_cost` row and entry.
- **Cancelling** is only for an order that holds nothing (every pull returned, no cost): «ألغِ الأمر الفاضي».
- **REWORK orders** (component damage, S11) reuse the same tables with `kind = REWORK`; the screen for them comes with S11.
- **The waste note** (`wasteNote`) is stored but has no field on «جاهز» yet; waste the owner wants to see is an إتلاف on the WIP (S11).
- **The new-order screen remembers no «last warehouse»;** it starts on the first active one and the chip changes it. The same for «the person's last choice».
- **«اربطه بـ{المنتج}»** needs `items.manage`; a person without it sees the component but no link button.
- **The OMS counter** (ISSUE for a sellable component before pulling, RECEIPT for the output) is S13's; until then the ERP is the only writer.

## From S10 (transfers between warehouses)
- **A shortfall leaves its value in «بالطريق» (TRANSIT)** until S11. The line keeps both numbers (`qtySent`, `qtyReceived`) and the ledger keeps the value of the missing units on `TRANSIT` for that transfer. S11 opens the PENDING damage document for every transfer line with `qtyReceived < qtySent` (`02 §4.6`) and its approval moves the value to `LOSS_DAMAGE` or a receivable. Until then the lost value stays inside capital as «بالطريق بين المخازن».
- **Receiving takes no second hand** unless the count differs (decision 7 of 26/12): a shortfall opens a damage order a second person decides; the receiver cannot type more than was sent.
- **Sellable goods and the order system's counter** (ISSUE before sending, RECEIPT on arrival, the state «بانتظار العدّاد») are S13's. The state exists and has its word; nothing sets it yet.
- **A lot with no price cannot be sent** (refused with its batch number): a move would hide a price that is still to come. Price it first (`priceBatch`), then send.
- **Cancelling on the road reverses the paid costs too** (the wallets get their money back as reversing entries). If the shipper was really paid, the owner records that as an expense after the cancel.
- **Costs after the receiving** belong to the arrival batch («أضف كلفة» of the batch), not to the transfer.
- **No keeper scope yet:** `transfers.send` / `transfers.receive` are not narrowed to the warehouses a person keeps (user scopes exist since S00; narrowing arrives with the keeper screens).
- **The old S03 test clock** (`tests/db/links.test.ts`) was a fixed 10/12 08:00 and went stale once the real clock passed it; it now starts at the real minute.

## From S11 (damage «إتلاف», receivables)
- Damage on a component that sits inside an OPEN assembly's WIP, and on units already shipped to the courier (`SHIPPED_LOT`), are not offered yet; the first needs the pull-return flow of S09, the second the shipping flow of S13.
- The previews that list free units (`componentsFor`, `transferable`, `previewTransfer`) do not subtract units a waiting damage request holds; only the real take (`issueFifo`, the damage approval) refuses them, with the usual «المتوفر … بس» sentence. A preview can therefore promise units a second person is about to write off.
- The `EXPENSE` outcome posts one `EXPENSE` line with the expense type; it does not go through the S06 allocation (level/split) yet, so it lands on the group level only.
- A reworked batch's component breakdown (`BatchComponent`) covers only what is pulled into the rework order: the product itself (the old units) and the new pulls, not the original recipe parts.
- Shortfalls of transfers received before S11 (S10 merged without the opening of a damage order) were not back-filled.
- Receivables are only opened from damage («معوَّض»); a manual claim (a courier owing for something else) is for a later step.
- (found in CI during S11) Outbox order was `(createdAt, id)`: two messages of one key written in the same millisecond could swap. `enqueue` now stamps a message after the newest of its key; a database sequence column would be the sturdier fix.

## From S12 (counts «جرد»)
- A count does not freeze the warehouse: the books' figure is read at submit, and approval applies counted − expected. A shortage larger than the units still free at approval (they moved or are held by a waiting damage) is refused with a sentence to open a new sheet; a surplus is always entered.
- «Last unit cost» of a surplus is read from the newest priced batch (its remaining value ÷ units, or what its moves added ÷ units made); downward price corrections of a fully used batch are not subtracted.
- The opening mode proposes no cost: the approver types it. The reference list of 05 §4 (the owner's known costs, the OMS batch costs) is not loaded yet; it belongs with the migration step (S34+).
- The count door for the order system («CORRECT» to the OMS counter for sellable items) and the reconciliation that fills `ReconRun`/`ReconDiff` come with S13; the tables exist now.
- A sheet cannot have a line removed, only counted as zero; an item added by mistake stays as a line.

## From S13 (stock link, orders, reconcile)
- **Units priced late** (`costPending` returns / lots) are not re-valued into `ShipLot` rows once the batch gets its price; the correction goes through the usual price-correction row of the batch only.
- **Alerts for reconcile differences** (dashboard badge, a task in the Workspace, a Telegram notice) are not built; the differences live on `/stock/reconcile` and the nightly run only writes them.
- **First counter fill for an item newly linked with existing stock**: linking pushes the product/warehouse links, and later receipts push RECEIPT; the opening quantity of already-held units is not pushed by itself (a count `CORRECT` or the first reconcile shows it).
- The two-step ISSUE call is made at the end of the document's database transaction (all ERP rules already passed); if the process dies between the OMS 200 and the commit, the replay uses the same key so the OMS does not issue twice, but the document waits (`CounterWait`) until the job retries it.
- No separate `jobs/deliver-outbox.ts`: S03's runner already delivers; `retryCounterWaits` runs just before it.
- The setting `links.oms.pushCounters` ('auto' / 'on' / 'off') has no screen yet; it is read by the code and edited as data.
- The S03 test of held event types now uses `statement.matched` (stock events have handlers since S13); S14 gives statements handlers, so that test must pick another held type then.

## From S14 (money link)
- **The door key has no screen yet.** `erp-oms.v1` answers a Bearer key stored sealed as `door.oms.read`; the screen that makes, shows once and rotates keys comes with the doors of S18 (tests write the secret directly).
- **Rates at clearing:** a receipt clears the receivable at the day's rate of its own day, not at the rate it was booked at; with a rate that moved between «مطابق» and «معتمد» a small FX residue stays on the courier receivable. A clearing at the booked rate with an explicit `FX_DIFF` line is the exact fix.
- **A receipt's currency must be the wallet's and the statement's;** a mixed one stops the line with a sentence (no guessed conversion).
- **Corrections after approval** open a receivable of their own (negative = owed back to the courier). A negative one is paid from a wallet («سدّ المستحق السالب», #67) or taken off the courier's next statement («اخصمه من كشف جاي», decision 9 of 26/12).
- **`order.facts`** is still held: the delivered-pieces basis comes from the statements' shares, which is what BY_SALES and BY_ORDERS need. Its handler (order states for the alerts) belongs with S17.
- **The expense allocations of the current month are rebuilt nightly** (and when an expense is typed), not at every statement; BY_SALES / BY_ORDERS therefore see a new statement at the next rebuild.
- The stand-in's `playStatement` uses its own ids (`item-1`, `item-2`, `wal-1`, `wal-2`, `store-a1`); on `erp-test` those must exist for the scripted statement to be booked, otherwise the line stops and says which id is unknown.

## From S15 (ads)
- The pull sums the order system's ad-spend door per (day, campaign, currency); a campaign that changes currency mid-day becomes two rows. Fine for now; revisit if a real feed does it.
- «اعتمد المحدد» approves rows one by one in one request; a very long list (hundreds of days) could be batched with progress.
- Commission spread is rebuilt per month and ad wallet each time a day is approved; a month with no approved spend keeps its commission as a plain expense without product tags.
- No chart of spend per product yet (S17 analytics).

## From S16 (capital and profit)
- «مسلَّم ولسا ما إجا كشفه» expects the order's `total` (what the customer pays) before the courier's fee: the contract's `delivery_fee` is not clearly the courier's. Ask the order system's owner which field is the expected net, then subtract it.
- The nightly proof compares each night's kept capital with the ledger as it stood when it was written (posted-at stamp) and checks the identity from lines. It does not yet compare the stock accounts with the batches' remaining value (batches in assembly and unpriced receipts make a clean rule non-trivial); the figure is a good candidate for P2.
- The profit screen's by-store / by-product / by-country rows are the day-to-day profit (income at the statement, cost at delivery); the real profit above differs from them by goods shipped and not yet paid for. A bridge row «بضاعة مشحونة» between the two would make that visible.
- Profit has no country/store filter on the three-term real profit yet (the period is the only filter); the by-node rows cover those.
- A warehouse filter on capital attributes goods on the road to the warehouse they left from.

## From S17 (analytics)
- «مواد قرّبت تخلص» (the Workspace's low-stock report) is not ported: an item has no low-stock threshold in the ERP yet. It needs one field on the item (and its edit sheet) — a P2 step of its own.
- A store linked to two warehouses is read at the warehouse level through the store's whole expense (the split between its warehouses is not apportioned back); exact for the usual one-warehouse-per-store case.
- Profit per product leaves out damage losses (the plan's formula has none); they show on the waste tab. A bridge line on the product table would show both.
- The tables are lists of rows (one per line, phone first); a CSV export of each tab is not built.

## From S18 (doors and clients for the other systems)
- «حد التنبيه» per item exists now (`ItemAlert`, edited on `/links/workspace`); the item sheet itself does not show it yet, and the low-stock report of S17's backlog can read it.
- The restock date is `day the assembly order opened + restock.leadDays` (a setting), because the ERP has no purchase order or expected date of its own. A planned date on the assembly order (and on a purchase draft, S19) would make it exact.
- The draft of an approved request opens with the first wallet of the request's currency when its box is not mapped; the person sees it and can change it, but there is no empty «اختر المحفظة» option in the form yet (the list says it).
- A key made on «رموز الأنظمة» cannot be edited (scopes, cost mark): the owner makes a new one and revokes the old, like the task system's own tokens. No expiry date on a key yet.
- Cards cover two events (a transfer received, an assembly order done). Which events deserve a card, and in which topic each lands, is the owner's to decide after he sees them on `erp-test`.
- The «جرد دوري» task opens for every active warehouse each period even when a count is open; it does not look at the counts screen yet.
- `deliverOutbox` accepts `200–204`; the order system answers `200`, the task system `201`. If a system answers a different success code, it is added there, never guessed.
- `workspace-erp.v1` has only `approval.approved` built on the ERP's side; the manufacturing export (S32, Workspace's repository) is described in its README as proposed and not built.

## From S19 (assistant, providers, proposals)
- **The OpenAI-compatible adapter is NOT verified against the vendor's documentation.** The sandbox this was built in could not reach the vendors' documentation hosts (OpenAI, Google AI), so `src/core/ai/providers/openai-compat.ts` implements the common chat-completions shape (`POST {base}/chat/completions`, Bearer key, tools as functions, JSON-string arguments) and is proven only against a stand-in. Verify against the real docs (or a real local server) before the owner relies on it. The Anthropic adapter was checked against the provider's own documentation.
- **The connector door `/api/mcp` follows the public MCP wire format from memory** (JSON-RPC 2.0 over POST: `initialize`, `notifications/*` → 202, `ping`, `tools/list`, `tools/call`). Check against the current spec before wiring a real chat app to it; no streaming/SSE, no sessions, no resources/prompts.
- A purchase draft (`PURCHASE_DRAFT`) is a reminder row only — there is no list screen for it yet; the owner sees it through the inbox history. A screen (and a «حوّلها لدفعة» step) belongs with the buying flow.
- `ADS_APPROVE` and `EXPENSE_VOID` have no «تراجع» (their services have no reverse by design; an expense is cancelled again from its own screen). The card says so before «وافق».
- The order of providers is set with up/down buttons, not by dragging.
- «تسجيل دخول» instead of a key is only a sentence for now: no provider offers it officially for API use as far as this build could check; add a provider card for it when one does.
- Budgets count tokens (thousands), not money: the price of a token differs per provider and is not hard-coded. A money view of AI spend needs a price per provider typed by the owner.
- The proposal sentence of a kind uses names from the day it is read, not from the day it was made; an item renamed in between reads with the new name.

## From S21 (noticed, not fixed)
- Four DB tests read the wall clock (`tests/db/analytics.test.ts` storage time, `tests/db/links.test.ts` ×2, `tests/db/money-link.test.ts`): red when a run straddles midnight UTC. Inject the clock.

## From Fix 1d (15/12, the owner's word via the coordinator)
- **Profit per piece, item by item.** `profit_per_piece_30d` of `items-economics` is `null` («—») for EVERY product while any unrated line exists in the period/scope — a missing figure beats a short one (ruled). Later: group the unrated count by `itemId` so only the products that hold an unrated line go blank (the expense-share note stays global).
- Capital: `TRANSIT` lines with no warehouse are counted in every warehouse's note, and the grey `SHIPPED_OUT` line sits in the note though outside the total (both conservative). A warehouse with unrated stock lines that net to zero is still refused «stop / move country» until they are rated.
- 1e must handle the saved capital snapshot (`SNAPSHOT_CHANGED` after a line is rated).

## From Fix 1e (15/12)
- **Snapshots and 1c — done in 1c-1 (migration 0024):** `ratedAt` is stamped by the guard (and refused on insert), `checkIntegrity` reads each night «as of the night», and `takeSnapshot` takes the rating pass's lock (try, then retry) so a pass in flight finishes before the night is read. Lines the 1e pass rated BEFORE 0024 have no stamp (they were all receipt pairs: stock and wallet, net zero, so no night moved).
- **Rounding residue.** An unrated entry with three or more lines in one currency can add up to ±0.000001 after rating; the pass leaves it unrated and reports it (`skipped`). A rule for where the residue goes (an explicit FX line posted by the pass) is the owner's to choose if it ever happens; the receipt entries (pairs) never do.
- The pass finds waiting lines through a partial index (0023). Pricing a batch by rate needs only `rates.manage` (the rates are deterministic and audited); hand pricing needs `batches.add_cost` — say so if the owner wants the pass to require both.
- **A typed rate far from the last one.** A typo (×10) rates every waiting line at once and for good. Show «هالسعر بيخلّص N حركة / M دفعة» before saving, or refuse a typed rate far from the last known one for that currency.
- **The daily fetch rates waiting lines at the fetched rate** (a currency that is typed-only, like the country's own, is never fetched). A setting «سعّر المنتظر من السعر التلقائي» (off by default) is the switch if the owner wants only his own typed rates to count.
- Entries left unrated on purpose (`skipped`) are looked at again by every broad run: more than ~5000 of them would starve newer ones (the cursor protects one run, not the next).
- `rateWaitingSafely` takes the client it is given: pass `db`, never an open transaction (a swallowed database error would leave that transaction aborted).
- `journal_line_unrated_idx` (0023) is a partial index Prisma's schema cannot declare; the migration linter accepts it, and `CREATE INDEX` is not `CONCURRENTLY` (a brief write lock on a table that is small today).

- **For Ahmad — transfer between two currencies with no rate (proposal, no code):** one intermediate (clearing) account per currency, so each currency balances by itself: wallet A −X SYP ↔ clearing +X SYP, and wallet B +Y JOD ↔ clearing −Y JOD; the clearing accounts net out when the rate is typed.
- **From 1c-2 (noticed, not fixed):** the ads approval's `spreadCommission` still refuses an unrated commission; a waiting expense is outside allocation-based totals until rated (it is noted, never guessed); the same «ما في سعر» refusal remains on damage/settlement, statements and cross-currency transfers (next pieces, after Ahmad's word).
- **From 1c-2 review (noticed, not fixed):** `expense_allocation` has no unique key (the month rebuild is now serialized by an advisory lock instead); `rebuildAllocations` is N+1 on `amountBaseOf` (one query per expense); `ExpenseCode.NO_RATE` is no longer thrown by `createExpense` (kept for the other callers' wording); no test yet that `approveSpend`/`on-oms-expense` save instead of throwing.
- **From 1c-3 review:** the damage/receivables screens do not yet show `pendingRate` (returned by `settleReceivable`); a claim settled with no rate books its gap under «فرق صرف» (FX_DIFF) while a rated one books it under LOSS_DAMAGE / INCOME_OTHER — decide if a rate typed later should reclass it.
- **For the order-system session:** `docs/links/oms-money-swap-prompts.md` (S29 store expense + wallet pickers, S30 statement money, S31 payouts) — the ERP side is built; nothing there reads the wallet mirror yet.
- **From 1c-4 review:** `TransferRow` has no «بينتظر سعر الصرف» flag yet (a waiting transfer looks complete on the transfers screen); an ad top-up WITH a commission is refused until the from-currency has a rate (the commission spread needs it), a plain top-up waits like any transfer.
- **Done (16/12):** a typed rate far from the last known one (setting `rates.confirmJumpPercent`, default 30, 0 = off) asks «أكّد وسجّل» first (`rates/jump.ts`).
- **Done (16/12):** the damage sheet and the receivables sheet say «بينتظر سعر الصرف» after saving (`pendingRate` → `note`).
- **Done (16/12):** the transfers screen now says «بينتظر سعر الصرف» (`TransferRow.ratePending`).

- **Done 16/12:** the ad commission now rates with its top-up (#61); `expense_allocation` has its unique key (#62, migration 0025, not for ITEM rows: a store linked to two warehouses is reached twice and gets its item rows once per path); the switch «سعّر المنتظر بالسعر التلقائي» (#63, `rates.rateWaitingByAuto`, on = as always).
- **Noticed, not fixed (16/12):** `tests/db/capital.test.ts › the nightly snapshot is kept once…` failed once in a full local run and once alone, then passed five times in a row: a flake under load, not a time-of-day one. If it reds in CI, rerun first. The OMS `ads.manual_spend` has no cancel/correction event: a corrected hand-written spend arrives as a second pending day (a person approves each, so no money moves twice by itself).

- **Done 16/12:** «سدّ المستحق السالب» (#67): what we owe back to a courier after a statement correction is paid from a wallet of the same currency, one opposite entry on the statement's receivable, that receivable only. **Done 26/12:** offsetting it against the courier's next statement (decision 9). **Still:** a rate that moved between the correction and the payment leaves a small base residue (same as the approval receipts, see «Rates at clearing»); the payment needs only `receivables.settle` (the default role also holds the wallet permissions; a custom role could hold one without the other).
- **Done 16/12 (#65, #66):** a matched statement with no money-carrying order is booked empty (it stopped the whole link before); a test that an OMS expense in a currency with no rate saves and waits. **For the OMS session (S30):** an order with money but zero delivered pieces cannot be split by product here and would stop the link: tell the ERP nothing for it (treat it as «not keyed») until fixed.

- **Done 16/12:** reconcile alert (#69: `reconcile.alertOn` off by default, `reconcile.alertMinQty` default 1, a red card on the home screen for holders of `links.manage`); the first tie of an item to a product now queues the units it already holds as RECEIPT messages (#70). **Still open (design decisions, in the order I would take them):** (1) clearing a statement at the booked rate with an explicit FX line; (2) re-valuing `ShipLot` rows when a late price arrives; (3) `rebuildAllocations` N+1 on `amountBaseOf`; (4) the rounding residue of an unrated entry with 3+ lines in one currency.

- **Done 16/12 (the four deferred accounting items, each behind a switch that is OFF, shown with a three-line example on «قواعد الحساب» — `/admin/accounting`, from the rates screen, permission `rates.manage`):** (1) close a courier statement at the booked rate: `statements.clearAtBookedRate` (#72, #73); (2) cost of units that shipped before their batch had a price: `stock.valueShippedLotsAtLatePrice` (#74); (3) the month's rebuild reads all the expenses' figures in one query (#76, no switch: same figures, only faster); (4) rounding residue of an unrated entry with 3+ lines: `ledger.sweepRoundingResidue` + `ledger.roundingResidueMax` (#75, capped at 0.001). **Not covered, on purpose:** (1) sweeps once at the approval: a later correction or «سدّ المستحق السالب» that clears at another day's rate keeps its small base residue; (2) a lot that was returned, damaged or lost before the price arrived keeps its share in the price difference, and a delivery/return racing the pricing is skipped (its lot stays at no cost); (4) a reversal, an entry that touches a batch or a commission, and a tiny biggest line are never swept. The permission of the switches page is `rates.manage` (the reviewer would like a dedicated one: Ahmad's call).

- **Done 16/12 (#78):** `expenses.rebuildOnStatement` (off): the month's shares «by sales / by orders» are rebuilt right after each statement event. **What is left in this file is not switchable accounting:** screens that were never built (keeper scope, door key, CSV export of the tables, a reconcile notice by Telegram/Workspace beyond the existing keeper task), and design questions that wait for Ahmad (second hand on receiving, part-moves of a draw, a dedicated permission for `/admin/accounting`).

## 26/12 (the owner's nine decisions)
- **«اخصمه من كشف جاي» (decision 9):** an offset on the wrong statement has no undo yet (it would be a reversing entry plus reopening the negative receivable). An offset is refused on a day with no rate (even a carried one is a rate, so this only bites beyond `rates.carryMaxDays`). The page reads the room of each candidate statement with one query each (up to 20).
- **`accounting.manage` (decision 4):** a database made before this key has an owner role without it; the owner ticks it once in «الأدوار والصلاحيات» (or «إرجاع للافتراضي» on that role).

## 28/12 (step 4a, link readiness)
- **Roles and users line:** S35 also asks that roles and users exist before go-live; the readiness screen has no line for it yet (what counts as "enough" is the owner's call).
- **Stores with no country:** a store of the order system whose country is empty or unknown shows on no country card; a line counting them would help.
- **Fix links behind other keys:** a `links.manage` user without `items.manage` or the wallets key gets refused on the fixing screen; hide the button when the person lacks its key.
- **Many countries:** a card per country; at five active countries the screen passes the cards-per-screen limit (fold the ready ones then).

## 2/1/2027 (the owner's money order)
- **A movement posted while a wallet is being stopped or joined** can still leave a stopped wallet holding a balance: the posting code never locks the wallet row (older than the join; `setWalletActive` has it too). The posters would take `FOR SHARE` on the wallet.
- **«ضمّها لمحفظة تانية»:** a receipt of the order system already on its way to the joined (now stopped) wallet is refused «موقوفة» and waits for a decision. No test yet checks the order system's mirror after a join (target with its stores, source inactive with none).
- **«بانتظار الاستلام»** (receipts typed in the ERP, a rate typed when the wallet's currency differs) waits for the order system to stop sending its own approvals; built after it, or the money would count twice.
