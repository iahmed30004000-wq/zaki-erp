# 05 — Migration and go-live

Plan version 3 · 2026-12-09 · planning only. Version 3: step numbers follow the new order of `03-build-plan.md` (the ERP first, the live sites last), and «مخزون التصنيع» in تيم ذكي shows the ERP's model from launch day (owner, 9/12 16:56). Version 2 added the import of «مخزون التصنيع»'s data from تيم ذكي (§2, §4, §7.3, §9). Steps S34–S38 of `03-build-plan.md` execute this file.

## 1. Rules of the move

1. **Numbers start on launch day.** The ERP opens with what was physically counted, not with what a book said. History before launch stays in the OMS as reference; OMS data before 2026-10-01 is reference only and is never used for a verdict.
2. **Test pair first.** Everything below is rehearsed on `test.zakiai.io` + `erp-test.zakiai.io` until the rehearsal report is fully green, twice in a row.
3. **Snapshot before, reconcile after.** Before anything that can touch stock: `scripts/erp/baseline.ts`. After it: again, then `compare.ts`. 100% explained, sales in between counted. One unexplained unit stops the move.
4. **One country at a time.** A country (its stores, warehouses and counters) moves as a whole. Syria and Jordan do not have to launch on the same day.
5. **The car keeps driving.** Orders are taken and confirmed all through launch day; only waybill printing pauses during the count.
6. **Nothing old is removed until the parallel week is clean** and the owner says so in writing.

## 2. What is carried over

| What | From | To | How |
|---|---|---|---|
| Countries | OMS `countries` | ERP `Country`, same ids | «استيراد أولي» (built in S03, run on the real registry from S23); then the ERP is master and the OMS row is a mirror |
| Warehouses: عين ترما، قدسيا (سوريا) and the Jordan warehouse | OMS `warehouses` | ERP `Warehouse`, same ids | the same import; place and keeper typed once |
| Stores | OMS | ERP `StoreMirror` | automatic, read-only |
| Store ↔ warehouse links and priority | — (today: a store's stock is «placed» in warehouses) | ERP, pushed to the OMS | typed by the owner; the proposal is each store's placed warehouses, the old-stock home first |
| Products and variants | OMS `products`, `product_variants`, `product_pairs` | ERP `Item`, `ItemVariant`, links | automatic (S04, on the real registry from S23): twins and equal SKUs become one item |
| Materials (stickers, bottles, cartons, seals, liquids…), their units and pack conversions, suppliers | Workspace «مخزون التصنيع» (`Material`, `MaterialUnit`, `Supplier`); they do not exist in the OMS | ERP `Item` kind MATERIAL, `ItemUnit`, `Supplier` | wizard step «مواد تيم ذكي» (S34), through Workspace's export door or its CSV files; a material Workspace does not have is typed once |
| Material lots that still have a remainder | Workspace `MaterialLot` with its effective price (the latest correction, else its costing) | ERP OPENING batches, one per lot, each at its own price, in the warehouse the owner picks for that space | the same step; an unpriced lot arrives «بدون سعر»; then the opening count confirms the quantity |
| Recipes | Workspace `Recipe` (its latest version) | ERP `Recipe` version 1, with a note naming the version it came from | the same step; a product with no recipe there is typed |
| Production orders | Workspace `ProductionOrder` | — | not moved: an order still open is finished or returned in Workspace before the move (the wizard refuses otherwise); finished ones stay there as history |
| The history of «مخزون التصنيع» (movements, proof photos, counts) | Workspace | — | stays in Workspace, readable, as the tab «السجل القديم»; the screen itself shows the ERP's stock from launch day (owner, 9/12 16:56) |
| Wallets (the 11 of §3) | OMS `wallets`, one per store | ERP `Wallet` + store links | wizard step «المحافظ»: each OMS row is mapped to a new ERP wallet or merged into one already created; home country and stores chosen |
| Wallet history | OMS | — | not imported; each wallet opens with its counted balance |
| Expense types | 8 fixed categories | ERP types (01 §7) | seeded; the owner trims the list. Past expenses are not imported |
| Partners and shares | OMS `partners` | ERP `Partner` | copied; opening balance per 06 §k |
| Courier companies, prices, store accounts | OMS | stay in the OMS, regrouped (S33) | backfill script |
| Open statements | OMS | ERP receivables | §6 |
| Orders holding stock | OMS | OMS counters + ERP ship lots | §5 |
| Batches and their costs | OMS `production_batches` | — | not imported as batches; used only to propose a unit cost for the opening count (§4) and the age of opening batches |

## 3. The wallets to create

Created in the ERP, each linked to a home country and to the stores that use it. The two right-hand columns are filled by the owner in the wizard; nothing is guessed.

The 11 live wallets (4 in JOD, 3 in USD, 2 in SYP, 2 in USDT) are named in the copy of this file delivered to the owner. Their names are not written in this public repository; the owner types them in the wizard.

Ad accounts are added as wallets of kind AD_ACCOUNT, one per account, opened with the balance the platform shows on launch day.

## 4. Opening stock

Done on ERP count sheets in «جرد افتتاحي» mode (S12), per warehouse, by the keeper, approved by a second person.

- **Quantity:** what is on the shelf at the count, per item and per colour/size. Units already with a courier are not on the shelf and are handled in §5.
- **Unit cost of each line**, proposed in this order and editable by the approver:
  1. the owner's known unit costs for three products (in the owner's copy of this file; the placeholder figure in the CRM is never proposed);
  2. the unit cost of the item's newest OMS batch created on or after 2026-10-01;
  3. nothing: the approver must type it. A zero needs a written reason (the OMS rule, kept).
- **Materials:** the lots brought from «مخزون التصنيع» give the quantity the book expects and each lot's own price; the keeper counts, and a difference is «فرق الجرد الافتتاحي» like any other. A material that was never in Workspace is counted and priced by the owner (what the last purchase cost per piece, per مل, per غرام).
- **Age:** an opening batch takes the date of the matching OMS batch when one exists, else launch day, so «عمر التخزين» does not restart at zero for old goods.
- Posting: `STOCK_* ← EQUITY_OPENING`. The sum is the opening value of goods.

The difference between the count and the OMS's book on that morning is printed in the launch report as «فرق الجرد الافتتاحي», per item. It is information for the owner, not an error of the move.

## 5. Orders that hold stock on launch day

Read from the OMS at the switch moment by `scripts/erp/backfill-counters.ts --from-erp`:

| Order state | OMS counter | ERP |
|---|---|---|
| Confirmed, not off the shelf | `reserved` on the store's reserving warehouse (the order's stamped warehouse if it has one, else priority 1) | mirrored |
| Off the shelf (waybill printed or shipped), not delivered, not received back | `shipped` on its source warehouse | one opening `ShipLot` per line at the reference unit cost, outside capital |
| Returned by the courier, not yet received at the returns desk | `shipped` | the same lot |

`available` of each row = the counted quantity − `reserved` (the count sees reserved units on the shelf, since they have not left).

So an order that comes back after the count goes back into stock through the normal returns desk: sound units raise متاح and return to capital at their cost; damaged or missing ones open an إتلاف.

## 6. Money on launch day

- **Wallets:** cash is counted, bank and e-wallet balances are read from their statements; each is typed as the wallet's opening balance with who counted. Posting `WALLET ← EQUITY_OPENING`.
- **Statements:** a statement that is matched and not approved becomes an opening receivable «مستحق على شركة الشحن» (`RECEIVABLE_COURIER ← EQUITY_OPENING`), so its approval after launch lands in a wallet without counting as new income. A statement not yet matched is matched after launch and follows the normal path.
- **Delivered orders on no statement yet:** not in capital (the owner's rule); they show as the grey line «مسلَّم ولسا ما إجا كشفه» and become income when their statement is matched.
- **Open compensation claims** (a courier or supplier owes for damaged goods): typed as opening receivables, if any.
- **Opening capital** = wallets + goods + materials + receivables. It is the first `CapitalSnapshot`.

## 7. Timeline

### 7.1 Rehearsal (test pair) — S34

1. Refresh the test copy from last night's backup; run the neutraliser.
2. Import registry, items, links. Zero rows in «منتجات بلا ربط».
3. Wizard: wallets, partners, expense types.
4. Mock count: opening sheets filled from the OMS's own figures; approve.
5. Counters initialised; in-flight orders loaded.
6. Rehearsal report: every wallet, every warehouse × item × variant, every reserved and shipped figure, equal to the S21 snapshot of the same moment. Green twice in a row, on two different days' data.
7. A scripted day of orders through every path (confirm, cancel, print, deliver, partial, return sound, return damaged, statement matched, approved, corrected, expense, transfer, assembly, damage). Reconciliation clean.

### 7.2 Shadow on live — the seven days before launch

- The read doors, the counter tables and the shadow writers (S23, S24–S26) are deployed on the live OMS with both modes on SHADOW. Staff see nothing different.
- `erp-test` reads the live event log with a read-only key (the log serves any number of readers, each with its own cursor). It cannot write to the live OMS.
- Every hour `compare-counters` checks the shadow counters against today's figures; every night the ERP test instance reconciles.
- Entry to launch day: seven consecutive days with zero unexplained differences.

### 7.3 Launch day, per country

| When | Who | What |
|---|---|---|
| Evening before | supervisor | backups of both databases checked by a restore drill; snapshot A |
| Evening before | owner | in تيم ذكي: every open «أمر تصنيع» finished or returned. Its switch `mfgFromErp` is turned on after the opening sheets are approved (the row «then · owner» below): from then «مخزون التصنيع» shows the ERP's stock in the ERP's words and the old ledger takes no more writes |
| Start of the window | owner | «وقّفوا طباعة البوالص» — confirmations and new orders continue |
| +0:00 | keepers | opening count sheets on phones, blind |
| after the count | second person | approves each sheet with unit costs → opening batches |
| then | accountant + owner | wallets: counted balances typed and approved |
| then | supervisor | `backfill-counters --from-erp` (dry run, read the totals, then real); in-flight orders; opening receivables |
| then | owner | `erp.counter.mode = ON`, `erp.money.mode = ON` for the country (two switches on the OMS «الربط» card); `mfgFromErp` on in تيم ذكي |
| then | supervisor | snapshot B; launch report (HTML, Arabic): opening capital, «فرق الجرد الافتتاحي», counters = ERP, wallets = counted |
| end of the window | owner | «رجّعوا الطباعة»; first confirmation and first expense checked on both systems |

The production ERP starts empty: its event cursor is set to the OMS log's sequence at the switch, so nothing from the shadow period is booked.

### 7.4 The parallel week — S36

Every morning at 09:00 the ERP sends the owner one page:

| Line | Green when |
|---|---|
| مطابقة المخزون | ERP = OMS counters for every warehouse × item × variant |
| جرد عيّنة | five lines per warehouse, counted by the keeper from a Workspace task, equal to the book |
| المحافظ | yesterday's closing: counted = book, or explained and approved |
| المستحقات | ERP receivables = the OMS's matched-not-approved statements |
| الدفاتر | ledger integrity identity holds |
| الربط | no event older than five minutes waiting in either direction |

Seven green days in a row, or each red line explained in writing and accepted, end the week.

### 7.5 After the week

S37 (old contract fields go quiet, once Command and the media buyer read the ERP), then S38 (old OMS screens removed, each address answering «انتقلت» for 30 days). Tables and legacy libraries stay for at least 90 days.

## 8. Rollback

| Moment | Rollback |
|---|---|
| Any time before the switch | nothing to undo; shadow mode changes no answer |
| After the switch, still inside the launch window: no delivery, no return and no ERP document recorded yet | set both modes back to SHADOW. Confirmations made meanwhile are safe: a line's hold is still written on the order line as it always was |
| After the first delivery, return or ERP document in ON mode | no rollback; forward-fix only (in ON mode a delivery no longer draws the old batches, so the old figures are stale from that moment). The supervisor and the owner decide together; the ERP documents are the truth and the OMS counters are repaired from them with a CORRECT op and a written reason |

## 9. Checklists

**Before launch day:** S00–S34 merged and accepted, the gate of S20 signed · rehearsal green twice · seven clean shadow days · every store placed in warehouses and linked with a priority · zero unlinked products · every product made in-house has its materials and recipe · the materials, lots and recipes of «مخزون التصنيع» imported on the test pair and their value equal to Workspace's «تقييم المخزون» · no production order left open in تيم ذكي · 11 wallets created and linked · ad accounts created · roles and users created, the keeper and the second approver named by role · count sheets prepared per warehouse · backups restored once as a drill · the owner's written «يلا».

**Never during the move:** a database reset · a `--force` push · a step skipped because the one before «looks fine» · a number corrected by hand in a table · a customer name, phone or address in any export, report or message.
