# 03 — Build plan: 39 swaps, in order

Plan version 3 · 2026-12-09 · for a build session on Sonnet 5.5 that has no other context. Version 3 applies the owner's decision of 9/12 16:56: the ERP itself is built first and proved by itself (S00–S20), and every change to a live site comes last (S21–S38); the steps that mixed ERP work with order-system work are split into their two halves, which is why there are 39. Version 2 added rules 16–18, the table «What is ported, not rebuilt» and the «Start from» lines.
Read `02-architecture.md` before any step: names, tables, formulas and contracts are defined there and only referenced here. Nothing in this plan starts before the owner approves the whole plan.

## How to work (every step)

1. **One step, one branch, one PR.** Branch `erp/S<nn>-<slug>` in the step's repo. Never push to `main`. One agent per branch. A merge is not a deploy: the owner presses «Redeploy».
2. **Never start a step before the one before it is merged and checked.** Before changing a flow, read its code and its tests and list the cases it serves at the top of the PR.
3. **DEFINITION OF DONE first**, at the top of the PR: what must work · the tests · the edge cases · the blockers. Anything noticed outside it goes to `BACKLOG_P2.md` («من المراجعات»).
4. **Every behaviour change ships a test that fails before and passes after.** Old tests stay green. Golden files of the OMS (`*.main-golden.json`) must not change unless the step says so.
5. **Migrations**: additive, written by hand, each with `rollback.sql`, applied with `prisma db execute` and recorded with `prisma migrate resolve --applied`. Never accept a reset.
6. **Switches**: every OMS change is behind a switch that is OFF by default and fail-closed (pattern: `src/lib/per-line-settlement-switch.ts`). OFF = today's code path, byte for byte.
7. **Test sites first.** ERP steps (S00–S19) are deployed to `erp-test.zakiai.io` and accepted there against the stand-ins. Live-site steps (S21 on) are deployed to the test pair — `test.zakiai.io`, the copy of the order system, linked to `erp-test.zakiai.io` — and accepted there before the owner is asked to deploy anything live.
8. **Stock snapshot rule.** Before deploying any step marked 📦 run `scripts/erp/baseline.ts` (S21); after the deploy run it again and `scripts/erp/compare.ts`; the two must reconcile 100% once sales in between are accounted for. No guessing: an unexplained unit stops the rollout.
9. **Merge rule.** A PR merges when it is checked, CI is green, it is up to date with `main` and has no conflict. Steps marked 🛑 (money, stock, prices, customer data, a migration, or removing a working feature) wait for the supervisor's written check. Mirrors are fast-forwarded only; never `--force`.
10. **Cross-system steps** carry an impact table and one prompt per affected repo (end of this file). A repo that only consumes gets its prompt after the owning repo's PR is merged.
11. **Check before claiming absence.** Search the code and the live site before writing that something does not exist; earlier sessions have reported existing things as missing.
12. **Report** after each step, in Arabic, short, as chat text or an HTML/PDF page he can read on his phone (never .docx): ما اشتغل · وين بشوفه · شو تجريبي وشو حقيقي · رقم الـPR وحالة الفحص · أسئلة للمالك (3 بالكثير).
13. **No invented numbers.** Every threshold, bucket and default is a setting seeded with a labelled sample value and tuned from the S21 figures of the latest 30 days; a business rule that is missing becomes a setting plus one question for the owner, never a guess in code.
14. **Sessions.** Build sessions are cloud Claude Code sessions (the owner's account), one step each.
15. **The architecture guard.** In the OMS repo load the `crm-oms-guard` skill before any code. Every OMS PR opens with its discovery table (`CONCEPT | FOUND AS | FILE PATH | VERDICT`) and, when routes change, its route map. The guard says to report a conflict, not to resolve it: where this plan changes the guard's own contract (listed in `01-analysis.md` §5.1), the step named there edits the guard's reference file in the same PR and quotes the owner's decision and its date. No hard stop of the guard is crossed: no fund movement before settlement approval, no deleted financial record, no second reservation table (a line's hold stays `OrderItem.reservedQty`), no stock or money figure computed in the browser.
16. **Start from what exists.** Before writing a file, open the step's row in «What is ported, not rebuilt» (below the map of steps) and start from the file it names: copy it with its tests, keep its behaviour, then extend. A PR that writes from scratch something that table names is not done. If a step finds a working piece the table missed, it stops, adds the row, and reports it.
17. **The clarity check (owner, 9/12 16:01).** A screen does one job and shows only what that job needs: the key number or the working thing first, details one tap away (a drawer or an expand), plain Arabic labels, few cards, wide spacing, and no table packed with columns (on a phone a row shows at most three things; the rest is its drawer). Every screen in `04-ui.md` has a «Clarity check» line saying what is seen first and what is behind a tap. The PR's Definition of Done quotes that line, and the acceptance on the phone includes the five-second test: a person who has not seen the screen says what it is for within five seconds, or the screen is simplified before the step is called done.
18. **The look.** The owner sees the look before anything is built (9/12 16:02): the clickable mockup «شكل شاشات الإدارة العامة», in this folder as `07-mockup-preview.html` — one self-contained file, marked PREVIEW: it is not approved yet and is no reference for a build session. Once he approves it, it is saved as `07-mockup.html` and becomes the visual reference for the UI kit of S00 and for every screen; until then no screen is styled beyond the kit's defaults.
19. **The order (owner, 9/12 16:56): the ERP first, the live sites last.** Steps S00–S19 are written in the ERP's own repository and touch no live site: no branch, door, table or setting of «مدير الطلبات», «تيم ذكي», «مدير الردود», «مدير المهمات», «مركز القيادة» or «مدير صفحات الهبوط». They are proved on `erp-test` against the proposed contracts and the stand-ins (S03, S18). S20 is the gate: the owner's written word that the ERP works by itself. Only then do the live sites change, S21–S38: the order system first, the other systems after it, and «مخزون التصنيع» in تيم ذكي showing the ERP's one model at launch. A step of the second part is never started early because its ERP half «is ready».

Marks: 🛑 supervisor check before merge · 📦 stock snapshot rule applies · 🔁 touches a published contract.

## Map of the steps

| Part | Phase | Steps | What changes for the owner |
|---|---|---|---|
| **One: the ERP itself** | 0 Ground | S00–S01 | an empty ERP he can log in to. No live site is touched until S21 |
| | 1 General admin, and the link from the ERP's side | S02–S04 | countries, warehouses, units, suppliers, items; the ERP speaks the contract to a stand-in |
| | 2 Money core | S05–S07 | wallets, transfers, closing, expenses by layer, partners |
| | 3 Stock core | S08–S12 | batches, assembly, transfers, damage, counts |
| | 4 Orders and store money, from the ERP's side | S13–S15 | counter pushes, ship lots, reconciliation; statement money split by pieces; ad spend approval — on scripted days |
| | 5 Numbers, doors, AI, the gate | S16–S20 | capital and profit, analytics, doors for the other systems, AI with approvals; **the owner says «الإدارة العامة شغّالة»** |
| **Two: the live sites, last** | 6 The order system is linked | S21–S23 | a baseline, a test copy; the order system can be read |
| | 7 The counter swap | S24–S28 | the order system reserves on the counter; «الكل = متاح + محجوز + مشحون» |
| | 8 The money swap | S29–S31 | store expenses, statement money and payouts land in ERP wallets |
| | 9 The other sites, migration, go-live | S32–S38 | «مركز القيادة», «مدير المهمات», the replies systems and تيم ذكي linked; general admin in the order system; rehearsal, launch day, parallel week; old screens removed, and «مخزون التصنيع» in تيم ذكي showing the ERP's model |

No live site is touched before S21. From S21 on, the order system can confirm, ship and match after every step: S21–S23 add read-only tools and read doors, and S24–S31 change flows only behind country switches that are turned on first on the test copy and on live only on launch day (S35).

## What is ported, not rebuilt

The owner's order of 9/12 16:04: study every system, and reuse what it already has. Each row names the working code a step starts from. «Kept» is behaviour the port must not lose (its tests come with it); «Added» is what the owner's rules of 8–9/12 need on top.

| Step | Start from (repo › path) | Kept | Added in the ERP |
|---|---|---|---|
| S00 shell and kit | OMS `packages/zaki-ui`, `src/lib/system-themes.ts`, `src/components/ui/Input.tsx` (the password eye), `nav-arrangement.ts` | tokens, 14 themes, per-role menu | owner-set layout per role for cards and columns |
| S00 wheel | Pages `admin/src/PagesView.tsx` (`Coverflow`: `ROTATE 42 · DEPTH 0.6 · FALLOFF 0.56 · FADE 0.12 · GAP 0.06`) + `admin/src/styles.css` (`.cf-*`); Workspace `src/lib/knowledge/cover-flow-math.ts` and its test | one position number drives depth, tilt and fade; drag, flick, arrow keys, dots; reduced motion | used on items, wallets, warehouses, assembly orders, suppliers |
| S00 secrets and system keys | OMS `src/lib/integration-settings.ts`, `src/lib/v1/{system-token,token-granter,idempotency}.ts`; Pages `src/server/oms-token.ts` | sealed, write-only, shown once, last four characters | — |
| S01 `split` | Workspace `src/lib/manufacturing/costing.ts` (`frac`, `fracRound`, `largestRemainder`) and `tests/manufacturing-shares.test.ts` | exact fractions, one rounding, parts add up to the total | Decimal storage of 02 §8 |
| S04 items, units, suppliers, recipes | Workspace `Material`, `MaterialUnit`, `Supplier`, `Recipe`, `RecipeVersion`, `RecipeLine`; `src/server/services/manufacturing.ts`; `manufacturing-production.ts › createRecipe · addRecipeVersion · archiveRecipe`; `tests/db/mfg-recipes.test.ts` | archive, never delete; exact pack conversions (كرتونة = 24 علبة); a recipe change is a new version | variants, product links, sourcing kinds, the global unit list |
| S05 wallets | OMS `src/lib/{wallets,wallet-opening-count}.ts` and their tests; `wallet-transfer-is-held-by-code.test.ts` | a movement is reversed, never deleted; one opening count; a transfer is one document | one wallet for several stores, tags, commission, rate |
| S06 expenses | OMS `src/lib/{expense-scope,expense-void}.ts`; the eight categories as seeds | void with a reason | levels, split methods, types as data |
| S07 partners | OMS `src/lib/{partner-statement-core,partner-statement,partner-withdrawals-core}.ts` and tests | shares total 100; «مكسور عليه» | draws in kind, real profit as the base |
| S08 batches and receipts | Workspace `MaterialLot`, `MaterialCosting`, `MaterialPriceCorrection`; `manufacturing-ledger.ts › receiveStock · costLot · correctLotPrice · reverseMovement`; `manufacturing-proof.ts`; the triggers in migrations `20261104131500_mfg_ledger`, `20261106100000_mfg_ledger_3`, `20261108100000_mfg_correct_priced_lot`; `tests/manufacturing-{logic,costing}.test.ts`. For finished goods: OMS `src/lib/{receiving,stock-consumption,unit-cost}.ts` | append-only with triggers; proof photo or reason; «استلام بدون سعر» priced once; numbered corrections | cost lines from wallets with commission; a warehouse per batch; value per batch (FIFO) |
| S09 assembly | Workspace `ProductionOrder*`; `manufacturing-production.ts › createOrder · issueOrder · returnOrder · completeOrder · enableFinishedStock`; `manufacturing-order-cost.ts › freezeOrderCost`; `costing.ts › planFifo · requiredMicro · finishedLotCost` | FIFO by lot under row locks; real output and «الهالك»; cost frozen at the finish; a return restores the same lots | pulls and costs at any time, WIP in the ledger, colours and sizes on the output, the counter RECEIPT |
| S10 transfers | OMS `src/lib/{stock-transfers,stock-transfer-cost,stock-transfer-road,stock-transfer-door}.ts` and tests | receive by count, a shortfall needs a second hand, landed costs on the moved units only | every cost from a wallet; goods on the road in the ledger |
| S11 damage | OMS `src/lib/{stock-exits,stock-exit-reasons,stock-exit-door}.ts` and tests | the seven live reasons; requester cannot approve | outcomes; one component inside a batch |
| S12 counts | OMS `src/lib/{stock-counts,stock-count-freeze,stock-count-door,stock-opening-count}.ts`; Workspace `MaterialCount`, `manufacturing-ledger.ts › startCount · decideCount` | blind; the counter never approves; the expected figure frozen | the opening mode writes batches with a cost |
| S15 ads | OMS `GET /api/v1/ad-spend` and `src/lib/v1/ad-spend.ts` (read, not copied) | the OMS keeps pulling Meta; the ERP never calls it | approval, product mapping, top-ups |
| S17 analytics | Workspace `src/server/services/manufacturing-reports.ts` (تقييم المخزون · الاستهلاك · كلفة الأوامر · مواد قرّبت تخلص) | the four reports and their words | levels, ads, profit per product, waste, expense types |
| S18 and S32 Workspace link | Workspace doors `POST /api/v1/tasks`, `POST /api/v2/messages`; forms «طلب مصروف», «تحويل بين الصناديق» (`src/lib/approvals/forms.ts`) | used as they are | the ERP is a client; the approved request arrives as a draft |
| S19 AI | Command `AiProvider` chain, decision queue, kill switch (design) | fallback order, budgets, «proposals only» | the ERP executes its own documents only |

Not ported: Zaki Link (a remote-desktop app), `wudooh-finance` (ideas only), and the customer side of any system (the ERP holds no customer).

---

# Part one — The ERP itself

Nothing in this part touches a live site (rule 19). Everything is proved on `erp-test` with sample data and the stand-ins.

# Phase 0 — Ground

## S00 — The ERP skeleton
Repo: ERP (new, empty repo `iahmed30004000-wq/zaki-erp` created by the supervisor; if it does not exist, stop and ask) · 🛑 (a migration)

- **Goal.** An empty, deployable ERP the owner can log in to: shell, login, roles, settings, themes, layout control, guards, CI.
- **Files.** `AGENTS.md` + `CLAUDE.md` (`@AGENTS.md`; the rules of «How to work» above and of 02 §1.2) · `package.json` · `Dockerfile` · `.github/workflows/ci.yml` (typecheck, lint, test, secrets scan, build, migrations on a real Postgres) · `prisma/schema.prisma` (platform models of 02 §8) · `packages/zaki-ui/` (copied from the OMS with its VERSION and LICENSES, and with the two licence texts its own `LICENSES.md` says must travel with it before it leaves the OMS: `fonts/OFL.txt`, copied from the OMS's `src/app/(system)/fonts/OFL.txt`, and the text of «Remix Icon License 1.0» beside `icons.svg`, which the supervisor provides (`06-open-decisions.md` §4, fact 14) — a licence text is never written from memory) · `src/styles/themes.ts` (from OMS `src/lib/system-themes.ts`) · `src/app/(auth)/login/page.tsx` · `src/app/(app)/layout.tsx` (RTL shell: side menu on desktop, bottom bar of four owner-chosen screens + «المزيد» on phone) · `src/core/permissions/catalog.ts` · `src/core/auth/*` (sessions as HTTP-only cookies, bcrypt, optional TOTP) · `src/core/settings/*`, `src/core/crypto/seal.ts` · `src/core/audit/log.ts` · `src/components/ui/{Explain,CreatableSelect,ViewSwitch,CoverFlow,DataTable,Money,FilterBar}.tsx` · `src/app/(app)/admin/{users,roles,layout,themes,audit}/page.tsx` · `src/app/api/health/route.ts` · guard tests under `tests/guards/`.
- **Data.** Migration `0001_platform` (User, Role, RolePermission, UserScope, Session, AuditLog, Setting, Secret, LayoutPreset, UserLayout, SavedFilter, SystemToken). Rollback: drop them (empty database).
- **Screens and states.**
  - الدخول: email, password with the eye button (`Input` of zaki-ui already has «إظهار كلمة المرور»), «ادخل»; wrong password → one line under the field; five failures → wait with a countdown. First run: `/setup?token=<BOOTSTRAP_TOKEN>` creates the owner.
  - الأدوار والصلاحيات: one screen; roles on the right, keys grouped by area; «دور جديد», «نسخ», «إرجاع للافتراضي».
  - ترتيب الواجهة: the owner picks a role and arranges its sidebar, dashboard cards, table columns and side panel; staff adjust on top in «ترتيبي»; «ارجع لترتيب المالك».
  - الثيمات: the 14 themes + «تلقائي»; a default per role.
  - Empty state everywhere: one sentence and the one button that fills it.
- **Logic.** `CoverFlow` is ported from `MKory18/zaki-pages › admin/src/PagesView.tsx` (the ring: centre card faces you, neighbours tilt and recede, drag, flick, arrow keys, dots; view kept per user) with the tested math of `zaki-workspace › src/lib/knowledge/cover-flow-math.ts`. `ViewSwitch` offers عجلة · شبكة · قائمة and remembers the choice per screen in `UserLayout`.
- **Tests (fail first).** `every-route-asks-who.test.ts` · `no-customer-field.test.ts` · `no-float-in-core.test.ts` · `secrets-never-leave.test.ts` (a secret is never in a response or an audit row) · `no-env-settings.test.ts` (only the three bootstrap variables are read) · `rtl-and-360.e2e.ts` (Playwright: no horizontal scroll at 360 px on every page) · `touch-targets.test.ts` (44 px) · `western-digits.test.ts` · `clarity-limits.test.ts` (the limits of `04-ui.md` §2: cards per screen, columns per table, chips per filter bar, one filled button) · `licences-travel.test.ts` (the kit's fonts and its icons each sit beside their licence text).
- **Acceptance.** On `erp-test`: owner logs in; creates «أمين مستودع»; hides a menu line for it; a user of that role sees the arrangement and can change only her own.
- **Risks.** Version drift from the OMS kit → the kit is vendored with its VERSION; a note in AGENTS.md says how to refresh it.
- **Merge.** 🛑 (a migration, though on an empty database).

## S01 — Money, rates and the ledger
Repo: ERP · 🛑 (money arithmetic)

- **Goal.** The one place numbers are computed and posted (02 §5.1–5.2).
- **Files.** `src/core/money/{decimal,round,split,format}.ts` · `src/core/rates/{rates,refresh-job}.ts` · `src/core/ledger/{accounts,post,reverse,balance}.ts` · `src/app/(app)/admin/rates/page.tsx` · `src/app/api/rates/route.ts`.
- **Data.** Migration `0002_ledger`: `JournalEntry`, `JournalLine`, `ExchangeRate`; setting `baseCurrency` (default `USD`). Rollback: drop.
- **Logic.** `post(tx, entry)`: every line gets `rate` from `ExchangeRate(occurredOn, currency)` (base currency = 1; missing rate → refusal `RATE_REQUIRED` naming the day and currency) unless the caller passes a typed rate; `amountBase = round6(amount × rate)`; Σ `amountBase` must be exactly 0 — the caller balances with an explicit `FX_DIFF` line, the function never invents one; unique `key` makes a replay return the first entry. `reverse(entryId, reason)` writes the mirror entry. `split(total, weights[])` returns parts that sum to `total`, remainder to the largest weight (ties: first). Rates: a daily job fetches from the provider URL typed in settings; the owner may type a manual rate for a day, which wins.
- **Screens.** أسعار الصرف: one row per currency and day, «تلقائي / يدوي», «عدّل سعر اليوم»; states: no rate today (red, with «اكتب السعر»), provider unreachable (yesterday's rate shown as «أمس»).
- **Tests.** Unbalanced entry refused · replay returns the same id · reversal nets to zero · `split(10.000,[2,1]) = [6.667,3.333]` · property test: any split sums to the total · a posted line keeps its rate after the day's rate changes.
- **Acceptance.** A manual test entry of 100 JOD at 1.41 shows 141.000000 base and a balanced entry in the audit view.
- **Risks.** Float slipping in through JSON → all API bodies carry money as strings, parsed by `decimal.ts`.
- **Merge.** 🛑.

---

# Phase 1 — General admin, and the link from the ERP's side

## S02 — General admin registry
Repo: ERP · 🛑 (a migration)

- **Goal.** الإدارة العامة: countries, warehouses with place and keeper, units, categories, suppliers and factories, batch cost types, expense types — each addable inline from any form.
- **Files.** `prisma` migration `0003_registry` (Country, Warehouse, Unit, Category, Supplier, CostType, ExpenseType) · `src/app/(app)/general/{countries,warehouses,units,categories,suppliers,cost-types,expense-types}/page.tsx` · `src/app/api/general/**/route.ts` · seeds in `prisma/seed-registry.ts` (labelled defaults, all editable).
- **Seeds.** Units: عدد، مل، لتر (=1000 مل)، غرام، كغ (=1000 غرام)، واط. Cost types: مواد خام، تصنيع، تغليف، عبوات، ستيكر، كراتين، شحن، توصيل، جمرك، نقل داخلي، أخرى. Expense types: the list in `01-analysis.md` §7.
- **Screens and states.** Each is a list with the three views; a row opens a side panel (phone: full sheet). `CreatableSelect`: typing a name that does not exist shows «+ جديد: <الاسم>», which opens a three-field sheet and returns the new row selected. Stopping instead of deleting, with «موقوف» chips. A warehouse cannot be stopped while it holds units (message names the count).
- **Tests.** Duplicate names refused per scope · a unit with a base converts both ways exactly (1 لتر = 1000 مل) · inline create returns the row to the form (component test) · stopping a warehouse with stock refused.
- **Acceptance.** The owner adds «مخزن عين ترما» with keeper and place, a supplier and a new unit from inside the purchase form mock.
- **Merge.** 🛑 (a migration; test data only until S35).

## S03 — The link, from the ERP's side: the contract and a stand-in OMS
Repo: ERP · 🛑 (a migration)

- **Goal.** The ERP speaks `oms-erp.v1` before the order system is touched: link settings, registry mirror, event inbox with a cursor, outbox — all proved against a stand-in built from the contract.
- **Files.** `prisma` migration `0004_links` (SystemLink, Inbox, Outbox, Cursor, StoreMirror) · `src/core/links/{oms-client.ts,inbox.ts,outbox.ts,signature.ts}` · `src/jobs/{pull-oms-events,pull-oms-registry,deliver-outbox}.ts` · `src/app/api/hooks/oms/route.ts` (verifies `X-Zaki-Signature`, `X-Zaki-Timestamp` in ms, then triggers a pull) · `src/app/(app)/links/page.tsx` · `contracts/oms-erp.v1/` (README, JSON Schemas and golden examples of every door and event of 02 §10.1–10.2, written here first and marked **PROPOSED**; the OMS becomes its owner when S23 and S25 adopt it, and this folder is then the verbatim copy) · `tools/fake-oms/` (the stand-in, for tests and `erp-test` only: it answers the read doors from the contract's examples, accepts the write doors and keeps counters by the reducer rules of 02 §3.3, serves the existing ad-spend page, and plays scripted days — orders confirmed, shipped, delivered and returned, a statement matched and approved, a store expense, a payout. It refuses to start unless `FAKE_OMS=yes` and is in no production image) · `tests/contracts/oms-erp.test.ts`.
- **Screens and states.** الربط: one card per system, by the owner's names («مدير الطلبات»، «مدير المهمات»، «مدير الردود»، «تيم ذكي»، «مركز القيادة»), and a greyed card for each system to be linked later: الرابط، المفتاح (write-only, last four shown), «جرّب الاتصال», last success, events waiting in and out. States: غير مربوط · شغّال · مقطوع منذ … (red after one hour).
- **Logic.** Pull on poke and every 60 s from `Cursor.lastSeq`; each item stored in `Inbox` (`unique(source,key)`), processed in `seq` order; unknown types are stored and skipped (forward compatible). First sync offers «استيراد أولي»: countries and warehouses of the OMS are created in the ERP **with the same ids**; from then on the ERP is their master.
- **Tests.** Against a fake OMS built from the contract examples: a page replayed twice is applied once · a gap in `seq` stops processing until filled · a bad signature is refused · the secret never appears in a response.
- **Acceptance.** On `erp-test`, linked to the stand-in: its sample stores appear read-only under «المتاجر» with the tag «عيّنة تجريبية»; cutting the link for ten minutes then restoring it loses nothing and duplicates nothing.
- **Risks.** The real order system answers differently from the proposed contract → S23 and S25 validate their live handlers against these same schemas and examples, and a difference is corrected in the contract, in both repos, before either side merges.
- **Merge.** 🛑 (a migration).

## S04 — Items, variants and product links
Repo: ERP · 🛑 (a migration)

- **Goal.** One stock identity per article, however many stores list it; materials as items too.
- **Start from.** Workspace's materials, units, suppliers and recipes (the table «What is ported, not rebuilt»). A material keeps its base unit and its exact pack conversions; a recipe is saved as version 1 and every later change is a new version.
- **Files.** Migration `0005_items` (Item, ItemVariant, ItemUnit, ProductLink, VariantLink, **ComponentUse**, Recipe, RecipeVersion, RecipeLine; a trigger refuses an UPDATE of a recipe version) · `src/core/items/{auto-link.ts,items.ts}` · `src/app/(app)/stock/items/{page.tsx,[id]/page.tsx}` · `src/app/(app)/stock/unlinked/page.tsx`.
- **Logic.** For each OMS product in the registry (the stand-in's until S23, the real one after it), in order: (1) twins named by `pairs` → the same item; (2) an item with the same SKU → link `AUTO_SKU`; (3) the same normalised name in another store → proposed, not applied, in «منتجات بلا ربط»; (4) otherwise a new item, `kind PRODUCT`, `sourcing` from the OMS `sourceType` (`MANUFACTURED → IN_HOUSE`, `PURCHASED → READY`), `isTest` when the store is a bench. Variants become `ItemVariant` by `optionKey` (sorted option value labels). Links are stored here and pushed by S13: to the stand-in at once, to the real order system once S25 exists.
- **Screens and states.** الأصناف: tabs منتجات · مواد وإكسسوارات; عجلة / شبكة / قائمة; filters نوع، تصنيف، مخزن، «بدّه ربط», «تجريبي»; card: name, unit, الكل and متاح (empty «—» until Phase 3). بطاقة الصنف: sourcing chips «تصنيع عنا · تصنيع كامل بالمصنع · جاهز · الاثنين», variants, linked store products, recipe editor (material, quantity per piece, unit; fractions allowed: `1/50` → 0.02). **Amended 10/12 (02 §4.5):** components are one list, each with «بيستعمل لـ» (`ComponentUse`, many-to-many, edited on the component's card and inline); the recipe is **optional** and is built by **drag & drop** (drag a component onto the product, type its quantity per piece, reorder and remove by dragging; works by touch; no arrow buttons).
- **Tests.** Twins collapse to one item · same SKU links · a rename in the OMS updates the mirror, not the item · a bench store's product is `isTest` · recipe quantity `1/50` stored as 0.020000 · editing a recipe writes version 2 and leaves version 1 untouched (the trigger refuses an UPDATE) · 1 كرتونة = 24 علبة converts both ways with no remainder · the ported Workspace tests pass · a component referenced to two products shows on both and not on a third; the reference never blocks pulling · the recipe builder: dropping adds a line, dragging a line reorders it, dragging it out removes it, by pointer and by touch events, and the keyboard path does the same.
- **Acceptance.** Every product of the stand-in's registry is linked or sits in «بدّه ربط» with a one-tap answer; the same screen does the same on the real registry in S23.
- **Merge.** 🛑 (a migration).

---

# Phase 2 — Money core

## S05 — Wallets, movements, transfers, daily closing
Repo: ERP · 🛑 (money)

- **Goal.** One real wallet, created once, linked to a country and to one or several stores; every movement tagged (owner decision 9/12 15:27).
- **Start from.** The OMS's wallet rules (`wallets.ts`, `wallet-opening-count.ts`) and their tests, ported.
- **Files.** Migration `0006_wallets` (Wallet, WalletStoreLink, WalletTransfer, DailyClosing) · `src/core/wallets/{wallets,movements,transfers,closing,numbering}.ts` · `src/app/(app)/money/{wallets,wallets/[id],transfers,closing}/page.tsx` · `src/app/api/money/**`.
- **Logic.** Balance = Σ `WALLET` lines of the wallet in its currency. «حركة جديدة»: direction, amount, type (داخل آخر / مصروف → S06 / سحب شريك → S07), tags country and store (store defaults to the wallet's only store when it has one; required when it has several), real date, note, optional commission. Transfer: number `T-<6 digits>` from a sequence, amount out, then either the rate or the amount in (never both typed; the other is derived and shown), optional commission, posted per 02 §5.4. Opening: «رصيد افتتاحي» once per wallet, with who counted and when. Closing: per wallet per day, book vs counted, explanation required when different, approver ≠ recorder (`SEGREGATION_OF_DUTIES`).
- **Screens and states.** المحافظ: عجلة / شبكة / قائمة; filter الكل · بلد · متجر — under a filter the figure is labelled «حركة المتجر على هالمحفظة» and the real balance stays visible beside it; card shows currency, balance, linked stores as chips. Wallet page: movements with running balance, «كيف انحسب؟» on the balance (opening + in − out, with counts). Empty: «ما في محافظ — أضف أول محفظة».
- **Tests.** Tagged movements of two stores on one wallet: store filters sum to the wallet's total · transfer JOD→USD with commission posts balanced and both wallets move by the typed amounts · a second opening refused · closing approved by its recorder refused · a movement is never deleted (no route).
- **Acceptance.** The 11 wallets of `05-migration-golive.md` §3 are created on test with their links; a store filter shows only that store's movements.
- **Merge.** 🛑.

## S06 — Expenses, types and the four layers
Repo: ERP · 🛑 (money)

- **Goal.** Any expense at any level, split to the levels below by a method chosen per item; counted once.
- **Start from.** The OMS's `expense-scope.ts` and `expense-void.ts`; its eight categories become seeds of the type list.
- **Files.** Migration `0007_expenses` (Expense, ExpenseAllocation; StoreWarehouseLink) · `src/core/expenses/{expenses,allocate,basis}.ts` · `src/jobs/rebuild-allocations.ts` · `src/app/(app)/money/expenses/page.tsx` · `src/app/(app)/general/links/page.tsx` (store↔warehouse with priority; pushed by S13).
- **Logic.** 02 §5.6. `allocate(expenses, tree, basis, month)` is pure and returns rows `{expenseId, storeId, itemId?, amountBase, method, basisValue, basisTotal}`. Until S13 and S14 feed orders and statements, `basis` reads `OrderRef`/`StatementShare` and is zero → BY_ORDERS and BY_SALES fall back to EQUAL and say so in «كيف انحسب؟». Void, never delete: a voided expense is reversed in the ledger and stays on the list, marked.
- **Screens and states.** المصاريف: «مصروف جديد» in one sheet — النوع (inline «+ جديد»), المبلغ والعملة, المحفظة, عمولة (اختياري), المستوى (كل البلدان / بلد / مخزن / متجر) with its picker, طريقة التوزيع (defaults from the type), التاريخ, ملاحظة. Under the form a live «وين بينزل هالمصروف»: the tree with each share. List filters: نوع، مستوى، بلد، متجر، محفظة، مدة. Each row opens «كيف انقسم؟».
- **Tests.** The owner's example to the cent (02 §5.6) · PERCENT table must total 100 · changing a store↔warehouse link rebuilds only the affected month · a voided expense leaves every sum · an expense appears in exactly one level's «own» total.
- **Acceptance.** The owner types the 100 $ subscription and sees 33.34 / 33.33 / 33.33, then 93.34, 46.67, 86.67, 43.33 and 393.33 down his example.
- **Merge.** 🛑.

## S07 — Partners and draws
Repo: ERP · 🛑 (money)

- **Goal.** Shares, draws, and a debt when a partner draws above his share.
- **Start from.** The OMS's partner statement (`partner-statement-core.ts`, `partner-withdrawals-core.ts`) and its tests, ported.
- **Files.** Migration `0008_partners` (Partner, PartnerMove) · `src/core/partners/{partners,statement}.ts` · `src/app/(app)/money/partners/page.tsx`.
- **Logic.** Active shares must total exactly 100.00 to save. Draw: `EQUITY_PARTNER ← WALLET`, tagged store/country, amount in the wallet's currency with its base value frozen. Statement per partner: `نصيبه = النسبة × الربح الحقيقي منذ الانطلاق` (zero until S16 computes profit; shown as «—» until then) · `سحوباته` · `الرصيد`; negative → red «مكسور عليه <المبلغ>». Reversal instead of delete.
- **Tests.** Shares 50/30/20 save, 50/30/19 refused · a draw moves the wallet and not the expenses · balance negative shows as debt · reversal restores both.
- **Acceptance.** Four partners entered by the owner (no name or share in code or seed: the repo may be public).
- **Merge.** 🛑.

---

# Phase 3 — Stock core

Until S13 the ERP pushes nothing: setting `links.oms.pushCounters` is off and the five steps below are exercised on `erp-test` alone.

## S08 — Batches, purchase receipt, FIFO, materials
Repo: ERP · 🛑 (stock, money)

- **Goal.** Every purchase is a batch with its own count, unit cost and free cost lines; consumption is oldest first.
- **Start from.** Workspace's lot ledger for materials and the OMS's receiving and consumption for finished goods (the table «What is ported, not rebuilt»). Kept: proof photo or a written reason on every receipt; «استلام بدون سعر» (`costPending`: outside every cost figure until priced once, then numbered corrections with a reason); reversal instead of edit.
- **Files.** Migration `0009_stock` (Batch, BatchVariantQty, BatchCostLine, BatchPriceCorrection, StockMove, CounterMirror; triggers: a batch's receipt fields, a stock move and a price correction are never updated or plainly deleted) · `src/core/stock/{fifo,batches,receive,add-cost,moves,figures}.ts` · `src/app/(app)/stock/{receive,moves}/page.tsx` · batches tab on `stock/items/[id]`.
- **Logic.** 02 §4.1–4.4. Receive: item (inline «+ جديد»), warehouse, supplier or factory (inline), date, quantity, variant split, cost lines. `unit cost = (Σ line.amountBase + Σ commissionBase) ÷ qty`. Posts one entry `STOCK_* ← WALLET` per line, one `StockMove RECEIPT`, and (from S13) one outbox RECEIPT for a sellable item. `add-cost` per 02 §4.2. `figures.ts` answers per warehouse × item × variant: `onHand`, `valueBase`, oldest batch age.
- **Screens and states.** استلام دفعة: one sheet, three blocks (شو استلمنا · الألوان والمقاسات · التكاليف); live «كلفة القطعة» with «كيف انحسب؟»; red line when variants do not sum; «احفظ الدفعة» disabled until it balances. بطاقة الصنف ← الدفعات: oldest first, each with count, unit cost, age, «أضف كلفة». حركات المخزون: filters نوع، مخزن، صنف، مدة.
- **Tests.** 1,200 at 0.14 then 1,200 at 0.12 stay two batches and `allocate(…, 1,300)` takes 1,200 + 100 · variants 4 + 3 + 2 on a batch of 10 refused with the sentence of 02 §4.4 · a JOD line on a USD base uses the day's rate and freezes it · commission is inside the unit cost · later cost: 10 in, 4 gone, +3.000 → the 6 left rise by 0.500 each, the 4 keep theirs · add-cost on an empty batch refused · a receipt with neither photo nor reason refused · a batch received «بدون سعر» is in no value and no unit cost until its price is written, and a second first-price is refused · a correction adds row 2 with its reason and re-prices what is left and what is still open, never a finished order · an UPDATE of a stock move is refused by the database.
- **Acceptance.** The owner receives droppers twice at two prices and sees two batches and which one goes out first.
- **Merge.** 🛑.

## S09 — Assembly orders
Repo: ERP · 🛑 (stock, money)

- **Goal.** «أمر تجميع» → a batch «قيد التجميع» → pull materials and add costs at any time → «جاهز» posts the units; capital never moves.
- **Start from.** Workspace's production orders (the table «What is ported, not rebuilt»): materials leave FIFO by lot under row locks, a return restores the same lots, the real output and «الهالك» are recorded, and the order's cost is frozen when it is finished. Workspace's DRAFT and ISSUED are this plan's OPEN (materials may be pulled at any time); its RETURNED is an order cancelled after every pull was reversed.
- **Amended 10/12.** The flow, screens and tests of this step follow `02-architecture.md` §4.5 as amended by the owner and `04-ui.md` «أمر تجميع جديد»; where the lines below differ (the picker, the suggestion, the recipe), the amendment wins. Summary: product first (the stock screen's picker) → its referenced components with stock, FIFO batch and price (price only with `costs.view`) → tick and type → «اسحب» (again later; «رجّع») → «أضف كلفة» → «جاهز» with pieces typed → unit cost = WIP ÷ pieces; a recipe is optional and only pre-fills; «احفظها وصفة» is offered once.
- **Files.** Migration `0010_assembly` (AssemblyOrder, AssemblyPull with `pullNo`, BatchComponent) · `src/core/assembly/{open,pull,unpull,cost,suggest,finish,save-recipe}.ts` · `src/app/(app)/stock/assembly/{page.tsx,new/page.tsx,[id]/page.tsx}`.
- **Logic.** 02 §4.5. `finish` writes `BatchComponent` rows (per material: quantity and value that went in) so a later component damage can be priced.
- **Screens and states.** List: قيد التجميع · خلصت. Order page, three blocks: المواد المسحوبة (per material: quantity, value, the lots it came from) + «اسحب مواد» (picker shows المتاح per material; with a recipe, «اسحب حسب الوصفة لـ N قطعة» fills all lines) · التكاليف + «أضف كلفة» (type, amount, wallet, commission) · «جاهز» with the suggested units, editable, variant split when the product has variants. A live line «لو خلصت هلّق: كلفة القطعة = …». States: nothing pulled yet; a material short (red, with what is on hand); finished (read-only, link to the batch).
- **Tests added by the amendment.** The new-order screen lists exactly the components referenced to the chosen product, «كل المكوّنات» adds the rest · each line shows available in the chosen warehouse, the FIFO batch and its unit price, and the price key is absent from the answer without `costs.view` · quantity above available blocks «اسحب» with «المتاح {x} بس» · with a recipe, quantities pre-fill and pre-tick (`qtyPerUnit × pieces`); without one nothing is pre-filled or pre-ticked · a second pull and a «رجّع» of one pull (whole, and one line) restore the same lots · «جاهز» takes typed pieces, refuses 0, and unit cost = WIP ÷ pieces · «احفظها وصفة» is offered once, only for a product with no recipe, and writes version 1 = pulled net of returns ÷ pieces · leaving the screen before the first pull or cost saves no order.
- **Tests (the quality gate).** Seed four materials, 10 each at 0.1, and 5 finished units at 0.4: capital 6.000 → pull 5 of each: materials 2.000, WIP 2.000, finished 2.000, capital 6.000 → «جاهز» 5: finished 4.000, WIP 0, on hand 10, new batch unit cost 0.400, capital 6.000. Same test without the 5 old units: capital stays 4.000. Also: a cost line of 1.000 from a wallet → wallet −1.000, WIP +1.000, capital unchanged · suggestion with recipe 10 مل per piece and 20 لتر pulled = 2,000 · `finish(0)` refused · unpull restores the same lots · an order opened on recipe version 1 keeps it after version 2 is saved · an order that pulled an unpriced lot shows «كلفة ناقصة» and its output batch is `costPending` until the lot is priced · a finished order's cost does not change when a lot it used is corrected later.
- **Acceptance.** The owner runs his tinnitus example on `erp-test` and the capital card does not move.
- **Merge.** 🛑.

## S10 — Transfers between warehouses
Repo: ERP · 🛑 (stock, money)

- **Goal.** Jordan → Syria (or any two warehouses) with costs that land only on the moved units.
- **Start from.** The OMS's transfer rules (`stock-transfers.ts`, `stock-transfer-cost.ts`, `stock-transfer-road.ts`) and their tests, ported.
- **Files.** Migration `0011_transfers` (Transfer, TransferLine, TransferCost) · `src/core/transfers/{send,receive,cancel,cost}.ts` · `src/app/(app)/stock/transfers/{page.tsx,[id]/page.tsx}`.
- **Logic.** 02 §4.6. The receiver types what she counted without being shown the sent figure. Costs can be added at send or at receipt, each from a wallet with optional commission. Cancel before receipt returns the lots to their batches.
- **Screens and states.** نقل جديد: من / إلى, lines (item, variant, quantity with «الكل المتاح»), costs; a card «قبل / بعد» for both warehouses: count and unit cost. States: مسودة · بانتظار العدّاد · بالطريق · وصل · وصل بفرق · ملغي.
- **Tests.** 50 units at 0.400 with costs 17.000 → unit cost in 0.740; the units left behind stay 0.400; the destination's other batches keep their cost (FIFO, not blended) · wallet −17.000, TRANSIT +17.000, capital unchanged · received 48 of 50 → a pending damage for 2 · `fifoAt` kept · cancel restores.
- **Acceptance.** Before/after card matches the batches after receipt.
- **Merge.** 🛑.

## S11 — Damage «إتلاف»
Repo: ERP · 🛑 (stock, money)

- **Goal.** Damage on a material, a whole batch, part of a batch, one component inside a batch, or shipped lots; loss or compensated; approved by a second person.
- **Start from.** The OMS's exits (`stock-exits.ts`, `stock-exit-reasons.ts`) and their tests, ported.
- **Files.** Migration `0012_damage` (DamageOrder, Receivable) · `src/core/damage/{request,approve,reject,rework,settle}.ts` · `src/app/(app)/stock/damage/page.tsx` · `src/app/(app)/money/receivables/page.tsx`.
- **Logic.** 02 §4.7. While PENDING the units are held (for a sellable item the ISSUE is sent at approval, not at request; the request only blocks the same units from another ERP document). Reasons list is a setting, seeded with the OMS's seven live reasons plus three: تالف، منتهي، عيّنات وهدايا، مرتجع للمورّد، بيع برّا النظام، سحب شريك، أخرى بجملة، هدر تصنيع، ضياع بالنقل، مرتجع تالف. Each reason has a default outcome (LOSS, COMPENSATED, EXPENSE, SOLD_OUTSIDE, PARTNER) the approver may change.
- **Screens and states.** طلب إتلاف: «شو التالف؟» four big choices; then the picker for that target; quantity; reason; «خسارة علينا / معوَّض» — معوَّض asks «على مين؟» (شركة شحن / مورّد / غيره) . Approver's card shows the value at cost and what capital will do. المستحقات: open compensation rows, «استلمت التعويض» → wallet.
- **Tests.** Loss of 3 units at 0.400 → capital −1.200, analytics waste +1.200 · compensated → capital unchanged, receivable 1.200; settle → wallet +1.200, receivable 0 · requester approving → refused · component: only the cartons of 10 units of a batch whose carton share is 0.020 → batch value −0.200, 10 units in a REWORK order, back after a new carton pull with the new carton's cost · rejecting releases the hold · samples → an expense «عيّنات وهدايا» at cost · partner → his statement shows the draw at cost and no wallet moves · sold outside for 5.000 → wallet +5.000, stock out at cost.
- **Acceptance.** The owner damages «only the stickers» of 20 pieces and sees them come back after re-stickering.
- **Merge.** 🛑.

## S12 — Counts «جرد», including the opening count
Repo: ERP · 🛑 (stock)

- **Goal.** Blind count per warehouse with a second approver; the same screen in «افتتاحي» mode creates opening batches at go-live.
- **Start from.** The OMS's counts and opening count (`stock-counts.ts`, `stock-count-freeze.ts`, `stock-opening-count.ts`) and Workspace's `startCount` / `decideCount`, ported with their tests.
- **Files.** Migration `0013_counts` (CountSheet, CountLine, ReconRun, ReconDiff) · `src/core/counts/{open,write,submit,approve,void,opening}.ts` · `src/app/(app)/stock/counts/{page.tsx,[id]/page.tsx}`.
- **Logic.** 02 §4.8. The expected figure is frozen at submit and never sent to a holder of `counts.count` without `counts.approve`. Opening mode: each line also takes a unit cost (prefilled from the reference list of 05 §4) and posts `STOCK_* ← EQUITY_OPENING` as OPENING batches.
- **Tests.** The count door's answer for a counter has no `expected` key · a writer of the sheet cannot approve · shortage 2 → LOSS damage of 2 at FIFO cost; surplus 1 → ADJUSTMENT batch at the last unit cost · opening sheet of 3 items posts three OPENING batches and capital rises by their value.
- **Acceptance.** A keeper role on a phone counts a ten-line sheet with one thumb.
- **Merge.** 🛑.

---

# Phase 4 — Orders and store money, from the ERP's side

The order system is not touched: the stand-in of S03 plays its part, from the same contract the real one will adopt in S23 and S25.

## S13 — The stock link, from the ERP's side
Repo: ERP · 🛑 (stock, money, a migration)

- **Goal.** Everything the ERP does when goods meet orders, proved against the stand-in: it tells the counter what entered and left, and it books what the orders did.
- **Files.** `src/core/links/push/{mirror,warehouse-links,product-links,reference-costs,stock-ops}.ts` (each enqueues an `Outbox` row in the transaction of the change) · `src/jobs/deliver-outbox.ts` (sends with `Idempotency-Key = Outbox.key`, in order per `orderingKey`, backoff 5 s → 5 min, forever) · the two-step ISSUE of 02 §3.6 in `transfers/send`, `damage/approve`, `counts/approve`, `assembly/pull` (when the pulled item is sellable) · migration `0014_orders` (OrderRef, OrderLineRef, ShipLot) · `src/core/stock/mirror/{on-reserved,on-released,on-shipped,on-unshipped,on-delivered,on-return}.ts` · `src/jobs/reconcile-stock.ts` · `src/app/(app)/stock/reconcile/page.tsx`.
- **Logic.** 02 §3.5–3.7. The reference cost sent for a product is the unit cost of the batch its next sale will draw from, converted to the store's currency at the day's rate, and refreshed when that batch changes. Setting `links.oms.pushCounters` turns the pushers on: on for the stand-in, off for a real order system until S25.
- **Tests.** A 409 leaves the document «بانتظار العدّاد» and posts nothing · a dead link queues and later delivers once · order per warehouse and item is kept · ship takes the 0.14 batch before the 0.12 · unship restores the same lots · delivered posts `COGS ← SHIPPED_OUT` · a sound return into another warehouse makes a RETURN batch with the same unit cost and `fifoAt` · a damaged return opens a pending damage · more shipped than on hand → a lot «بانتظار دفعة» filled by the next receipt · a seeded difference is found by `reconcile-stock`.
- **Acceptance (`erp-test`, stand-in).** A batch received in the ERP raises متاح on the stand-in's counter within seconds; a scripted day of twenty orders through every path (confirm, cancel, ship, deliver, partial delivery, sound and damaged return) leaves «مطابقة المخزون» clean.
- **Merge.** 🛑.

## S14 — The money link, from the ERP's side
Repo: ERP · 🛑 (money, a migration) · 🔁 (publishes `erp-oms.v1`)

- **Goal.** Every money event a store can cause lands on the one ERP wallet, tagged with its store and country: a store expense, a statement matched and then approved, a correction, cash collected by hand, a staff payout. Proved against the stand-in.
- **Files.** `contracts/erp-oms.v1/` · `src/app/api/v1/{store-movements,store-summary}/route.ts` · `src/core/expenses/{on-oms-expense,on-payout}.ts` · migration `0015_statements` (StatementPosting, StatementShare) · `src/core/statements/{split,on-matched,on-approved,on-corrected,on-collection}.ts` · the receivables screen gains «مستحق على شركات الشحن».
- **Logic.** 02 §5.4–5.5. A store expense posts an `Expense` at level STORE with `source OMS` and a unique `omsExpenseId`; voided → reversal; an expense made in the ERP is never sent back. A payout posts an `Expense` of type «عمولات موظفين» or «رواتب», level STORE, `source PAYOUT`, carrying a role and never a name. If `statement.approved` arrives for a statement never announced as matched (today's gate in the order system), matched and approved are posted together from the same payload.
- **Tests (the quality gate).** Collected 30, fee 3, A × 2 + B × 1 → 18 and 9 · 10.000 over 2 + 1 pieces → 6.667 and 3.333 · two receipts into two wallets clear one receivable · receipts 95 of 100 with a reason → 5 to «فرق تحصيل» · a correction after approval posts only the difference · partial delivery uses delivered pieces · every replayed event posts once · a voided expense reverses · the store filter on the wallet shows the expense · `store-movements` never returns another store's rows · one payout event → one expense.
- **Acceptance (`erp-test`, stand-in).** The stand-in plays a statement of three orders, one with two products: a receivable after matching, the wallet after approval, income per product by pieces. A store expense appears on its wallet within seconds, tagged with the store and the country.
- **Merge.** 🛑.

## S15 — Ads: top-ups, spend, approval, test products
Repo: ERP · 🛑 (money)

- **Goal.** Spend per campaign becomes an expense per product, country and store only after the owner approves; top-ups record source wallet, amount and commission.
- **Start from.** The OMS already pulls Meta spend every day and answers it at `GET /api/v1/ad-spend`; the ERP reads that door and never calls Meta. The media buyer keeps its own rows for its own decisions.
- **ERP files.** Migration `0016_ads` (AdTopUp, AdSpendDay) · `src/core/ads/{pull,map,approve,topup,spread-commission}.ts` · `src/jobs/pull-ad-spend.ts` (07:00, after the OMS's own 06:00 pull; on `erp-test` it reads the stand-in's page) · `src/app/(app)/money/ads/page.tsx`.
- **Logic.** 02 §5.8. `pull` reads `GET /api/v1/ad-spend?level=campaign` for the last 7 days (idempotent on `date + campaignRef + source`), `map` joins `campaign_id` to the registry's campaigns for store, country and product. A campaign with no product is «بدّها ربط بمنتج» and cannot be approved until the owner picks one (remembered for next time). `approve(ids)` posts one expense per row from the ad account wallet. `spread-commission(month, adWallet)`: each top-up commission is split over that account's approved rows of the month by amount (`split`), tagged like them.
- **Screens and states.** الإعلانات: three tabs — شحن الحسابات («شحن جديد»: من أي محفظة، المبلغ، العمولة) · بانتظار الاعتماد (grouped by day; «اعتمد الكل», «اعتمد المحدد», «ارفض» with a reason) · المعتمد. Manual entry: day, campaign or product, amount. A hand-written spend typed on the order system's bench arrives as the event `ads.manual_spend` (emitted from S29, scripted by the stand-in until then).
- **Tests.** A PENDING row is in no total · approval posts per product/country/store and lowers the ad wallet · top-up 100 with commission 3: wallet −103, ad wallet +100, expense 3 · commission spread sums exactly to 3 · one account, campaigns of two countries → two country tags · a test product's spend is an expense and creates no stock · the same day pulled twice → one row.
- **Acceptance (`erp-test`, stand-in).** Yesterday's campaigns appear for approval with their products; after «اعتمد الكل» the product profit view shows the spend.
- **Merge.** 🛑.

---

# Phase 5 — Numbers, doors, AI, and the gate

## S16 — Capital and profit
Repo: ERP · 🛑 (money)

- **Goal.** One capital figure with filters, cash profit and real profit, each with «كيف انحسب؟», and a nightly proof that the books close.
- **Files.** Migration `0017_capital` (CapitalSnapshot) · `src/core/capital/{capital,snapshot}.ts` · `src/core/profit/{cash,real,by-node}.ts` · `src/jobs/{capital-snapshot,ledger-integrity,rebuild-allocations}.ts` · `src/app/(app)/money/{capital,profit}/page.tsx` · dashboard cards.
- **Logic.** 02 §7. `by-node` gives profit of الكل / بلد / مخزن / متجر / منتج: income shares − COGS − own expenses − allocated shares. Partner entitlement (S07) starts reading real profit.
- **Screens and states.** رأس المال: the big figure, six rows (المحافظ، بضاعة جاهزة، مواد وإكسسوارات، قيد التجميع، بالطريق بين المخازن، المستحقات), each opens its rows; two grey lines outside the sum (بضاعة مشحونة، مسلَّم بلا كشف); filters الكل · بلد · مخزن; a line of change since last month. الأرباح: ربح الكاش، فرق المخزون، فرق المستحقات، الربح الحقيقي; period picker; by store and by product.
- **Tests.** Scenario on a seeded book, asserting capital and the identity of 02 §7 after each step: buy 10 at 1.000 (cash profit −10, stock +10, real 0, capital same) → ship 4 (capital −4, «بضاعة مشحونة» 4) → deliver → statement matched net 12 (receivable +12) → approved (wallet +12, receivable 0) → return 1 sound (capital +1) · transfer cost and compensated damage leave capital unchanged · a movement dated yesterday uses yesterday's rate · filters: country capital = its wallets + its warehouses' goods.
- **Acceptance (test).** The owner reads capital, taps «كيف انحسب؟» and reaches the rows.
- **Merge.** 🛑.

## S17 — Analytics at any level
Repo: ERP

- **Goal.** الكل · بلد · متجر · مخزن: ads and cost per order per product, profit per product, stock and storage time, waste, and every expense type.
- **Start from.** Workspace's four reports (`manufacturing-reports.ts`: تقييم المخزون · الاستهلاك · كلفة الأوامر · مواد قرّبت تخلص), ported with their words, then widened to levels.
- **Files.** `src/core/analytics/{product-profit,ads,aging,waste,expenses}.ts` · `src/app/(app)/analytics/{page.tsx,products,ads,stock,waste,expenses}/page.tsx` · settings `analytics.minSample` (default 30) and aging buckets (default 30 / 60 / 90 days).
- **Formulas (each shown on its screen).** كلفة الطلب بالإعلان = المصروف المعتمد ÷ الطلبات المؤكدة (and ÷ المسلَّمة) · ربح المنتج = حصته من الكشوف − كلفة المسلَّم − إعلاناته − حصته من المصاريف · عمر التخزين = اليوم − تاريخ الدفعة، وقيمة كل شريحة · الهدر = Σ الإتلاف «خسارة» حسب السبب؛ المعوَّض يظهر لحاله · المصاريف حسب النوع والمستوى. A figure on fewer than `minSample` orders carries «عيّنة صغيرة».
- **Tests.** One fixture book, one assertion per formula; level filter changes the set, never the formula.
- **Acceptance (test).** With «بلد: سوريا» chosen, each of the five tabs shows its finding, chart, table and formula; a product under 30 orders carries «عيّنة صغيرة».
- **Merge.** Normal (read-only views).

## S18 — The ERP's doors and clients for the other systems
Repo: ERP · 🔁

- **Goal.** The ERP is ready to be read by, and to speak to, every other system, with nothing live touched: one source of capital, cost and profit numbers; stock and «أمر تجميع» answered in the ERP's one model and words, for تيم ذكي to show; the keeper's tasks, cards and approved money requests.
- **Files.** `contracts/erp-command.v1/{README.md,snapshot.schema.json,snapshot.example.json}` · `contracts/erp-mediabuyer.v1/{README.md,items-economics.schema.json,…example.json}` · `contracts/erp-workspace.v1/{README.md,stock.schema.json,assembly-orders.schema.json,…examples}` · `src/app/api/v1/command/snapshot/route.ts` · `src/app/api/v1/items/economics/route.ts` · `src/app/api/v1/workspace/{stock,assembly-orders}/route.ts` · `contracts/workspace-erp.v1/` (PROPOSED here: the export of «مخزون التصنيع» and the event `approval.approved`; Workspace becomes its owner in S32) · `src/core/links/oms/restock.ts` (writes the date when a purchase or an assembly order is opened or lands for an item whose متاح is zero or under its alert level; clears it when the goods are in) · `src/core/links/workspace/{tasks,cards,approved-request}.ts` · `src/app/api/hooks/workspace/route.ts` (verifies `X-Zaki-Signature`; accepts the timestamp in seconds or milliseconds, as Workspace's own rule says) · settings on «الربط»: board per warehouse, topic for cards, box → wallet map, alert level per item · `tools/fake-workspace/` (a stand-in for the task door, the card door and the approved-request delivery, for tests and `erp-test` only).
- **Logic.** 02 §10.4, §10.6. The Workspace doors answer the ERP's model as it is — materials and their batches, each at its own price, and assembly orders with the states `OPEN · DONE · CANCELLED` — with a deep link to the matching ERP screen on every row, quantities for any key, and cost fields only for a key made by a holder of `costs.view`. An approved request never posts money: it opens «مصروف بانتظار التسجيل» with the amount, the currency and the mapped wallet filled in; a holder of `expenses.create` picks the type and the level and saves; a request whose box has no wallet mapped waits in the same list with «اختر المحفظة»; the same `request_id` never opens two drafts. Tasks opened: «جرد دوري» per schedule · «استلم نقل <رقم>» · «فرق مطابقة: <صنف> <الفرق>» · «مادة قرّبت تخلص: <مادة>» · «إتلاف بانتظار اعتمادك». Every client is a switch, off by default.
- **Tests.** Each schema and golden answer validates against its live handler (the style of the OMS `the-command-door.test.ts`) · no PII key in any select or answer · a key without the scope is refused, a revoked key is refused · nothing on a read path writes · a key made without `costs.view` gets no money field from the Workspace doors · the same document never opens two tasks · an approved request with a bad signature is refused; a good one opens one draft and moves no wallet · saving the draft posts one expense marked «من طلب بتيم ذكي» · the restock date is written when an order for an out-of-stock item opens and cleared when the goods land.
- **Acceptance (`erp-test`, stand-ins).** The three doors answer with keys made on «رموز الأنظمة»; a transfer sent to عين ترما opens exactly one task, also after a retry; an approved «طلب مصروف» appears as a draft and the wallet moves only after it is saved.
- **Note.** The other systems themselves change in S32, by their own prompts; nothing of theirs is touched here.
- **Merge.** Normal (read doors, clients and test stand-ins; no migration).

## S19 — AI providers, the assistant, approvals
Repo: ERP · 🛑 (a migration; proposals that post money)

- **Goal.** Claude, GPT, Gemini or the owner's own model; the AI proposes, the owner approves, the ERP executes.
- **Files.** Migration `0018_ai` (AiProvider, AiUsage, Proposal) · `src/core/ai/{providers/anthropic.ts,providers/openai-compat.ts,chain.ts,tools.ts,guard.ts,explain.ts}` · `src/core/proposals/{create,decide,execute,undo,kill-switch}.ts` · `src/app/api/mcp/route.ts` · `src/app/(app)/ai/{assistant,providers,inbox}/page.tsx`.
- **Logic.** 02 §10.6. Tools return aggregates and ids, never free-text notes. Executable proposal kinds, each mapped to an existing service: مسودة نقل · مسودة شراء · اعتماد صرف إعلانات محدد · إلغاء مصروف مكرر · فتح جرد لمخزن · تعديل حد التنبيه. Verify each provider's current API from its documentation at build time; do not write endpoints from memory.
- **Screens and states.** المزوّدون: order by drag, key (write-only), monthly budget, «محلّي» mark; a sentence under «تسجيل دخول» saying which providers allow it. صندوق الموافقات: card per proposal with the reason, the numbers and their formulas, «وافق», «ارفض», and after execution «تراجع». A red master switch «وقّف التنفيذ».
- **Tests.** No provider configured → every screen works and «كيف انحسب؟» is the deterministic text · a tool result containing a phone-shaped or note field fails the guard · an approved proposal executes once · the kill switch blocks execution and keeps proposals · fallback on failure and on an exhausted budget.
- **Acceptance (test).** With a provider linked the owner asks «شو المواد اللي قرّبت تخلص؟», every figure in the answer opens its formula, he approves a proposed purchase draft, it is created once, and «تراجع» removes it.
- **Merge.** 🛑.

## S20 — The gate: the ERP works by itself
Repo: ERP (a report script only) · 🛑 (the owner's written word)

- **Goal.** The owner's decision of 9/12 16:56: no live site is changed before the ERP itself works. This step is that proof, and his word.
- **Files.** `scripts/gate-report.ts` and its test: it gathers the checks below into one Arabic HTML page the owner reads on his phone.
- **Shown to the owner, on `erp-test`, with sample data and the stand-ins, by his own hand on a phone.** The 100 $ subscription down the four layers (S06) · droppers bought at 0.14 then at 0.12, the older leaving first (S08) · the assembly of 5 with 5 in stock: ten on hand and capital unchanged (S09) · a transfer with its costs, a damage that is compensated, a count approved by a second person (S10–S12) · a scripted day of orders and a statement split by pieces (S13, S14) · ad spend approved (S15) · capital and real profit with «كيف انحسب؟» (S16) · analytics at any level (S17) · the doors answering (S18) · a proposal approved and undone (S19).
- **Checks.** Every test of S00–S19 green in CI · `ledger-integrity` and «مطابقة المخزون» green for seven nights running on the scripted days · the five-second test passed on every ERP screen of `04-ui.md` §5 · the look approved (`06-open-decisions.md` §r) · no open blocker in `BACKLOG_P2.md`.
- **Tests.** `gate-report.test.ts`: the report turns red when any listed check is missing or failing (fails before the script exists).
- **Acceptance.** The owner's written «الإدارة العامة شغّالة» on the report. S21 does not start before it.
- **Merge.** The report script: normal. The gate itself is the owner's word, not a PR.

---

# Part two — The live sites, last

Started only after the owner's word in S20. The order system first, then the others.

# Phase 6 — The order system is linked

## S21 — Baseline figures and the reference snapshot
Repo: OMS · read-only

- **Goal.** A repeatable, read-only picture of stock, open orders' variants, wallets and expenses, used before and after every stock step and as the «real study of the latest numbers».
- **Files.** `scripts/erp/baseline.ts` · `scripts/erp/compare.ts` · `scripts/erp/baseline.test.ts` · `docs/erp-plan/baseline.md` (how to run).
- **Data.** None. Output under `tmp/erp-baseline/<ISO time>/` (git-ignored): `stock.json` (per store × product × warehouse: batch rows remaining, reserved, with courier, free — computed with the existing `warehouse-figures.figureOf`, `reservation.holdingWhere`, `order-state.offTheShelfWhere`; per variant from `product_variant_stock`), `orders.json` (every order that still holds units: id, number, state, lines, `order_item_variants`; **no customer column is selected**), `wallets.json` (`walletBalance` per wallet), `expenses.json` (totals per category and month since 2026-10-01), `statements.json` (open statements, receipts, matched/unmatched counts), `summary.html` (Arabic, phone width).
- **Logic.** `compare.ts A B` explains every difference between two snapshots by the `inventory_movements` and `variant_stock_movements` written between them; what it cannot explain is printed as «غير مفسَّر» and the exit code is 1.
- **Tests.** On the fixture database of `scripts/verify-on-postgres/`: totals equal what `GET /api/inventory` answers; a seeded sale between two snapshots is explained; a hand-edited batch is reported as unexplained (fails before the script exists).
- **Acceptance.** On the test copy, five products picked by the owner show the same «على الرف / محجوز / متاح» as the balances screen.
- **Risks.** Long run on a big table → page by product; read replica not needed at this size.
- **Merge.** Normal: read-only, no customer field (asserted by a test that scans the selects).

## S22 — The test copy
Repo: OMS (runbook + scripts) · 🛑 (customer data, a database)

- **Goal.** `test.zakiai.io`: a duplicate of the OMS on its own database, harmless to the outside world, where every later step is tried first (owner, 8/12).
- **Files.** `docs/erp-plan/runbook-test-copy.md` · `scripts/erp/neutralise-test-copy.ts` · `scripts/erp/neutralise-test-copy.test.ts`.
- **Steps for the owner (the runbook, in Arabic, with screenshots of each Coolify screen).** New database → restore last night's backup (`scripts/restore-drill.ts` is the existing drill) → new Coolify app from the same image, `RUN_WORKER=false` → run the neutraliser → start the worker.
- **Logic of the neutraliser.** Refuses to run unless `TEST_COPY=yes` **and** the database name contains `test`. Then, in one transaction: `app_installs.enabled=false`; delete `integration_secrets`; `delivery_providers.apiEnabled=false` and credentials nulled; `ad_accounts.status='MANUAL'`, token nulled; `tracking_pixels.enabled=false`, CAPI tokens nulled; WhatsApp connections and Telegram sources disabled; system tokens revoked; pending `app_deliveries` and conversion deliveries marked FAILED «test copy»; customers masked (name → «زبون <n>», phone → a stable fake in the country's format, address cleared, notes cleared). Prints counts of each.
- **Tests.** On a fixture: after the run no row can call out (each table asserted), no original phone remains; running without `TEST_COPY=yes` or on a database not named test throws (fails before the guard exists).
- **Acceptance.** The copy opens, an order can be created, confirmed, shipped (manual courier) and matched; no message, event or courier call leaves it (checked in «سجل الإرسال» and the worker log for 24 h).
- **Risks.** Running the neutraliser on production → the double guard, and the runbook's first line.
- **Merge.** 🛑.

## S23 — `oms-erp.v1`, part 1: the order system can be read
Repo: OMS · 🛑 (migration) · 🔁

- **Goal.** Read doors and the transactional outbox, with nothing else changed.
- **Start from.** The contract already exists as PROPOSED in the ERP repo, with its schemas and examples (S03), and the ERP side is built against it. This step makes the order system its owner: the folder is moved here, the handlers are built, and the live answers are validated against the same schemas. Where the real code cannot answer a field as proposed, the contract is corrected in both repos before the merge.
- **Files.** `contracts/oms-erp.v1/{README.md,registry.schema.json,registry.example.json,events-page.schema.json,events-page.example.json,counters-page.schema.json,event-types/*.json}` · `prisma/migrations/<ts>_erp_outbox/{migration.sql,rollback.sql}` · `src/lib/erp/{outbox.ts,switch.ts,registry.ts,pii-guard.ts}` · `src/app/api/v1/erp/{registry,events,counters}/route.ts` · `src/lib/v1/system-token.ts`, `token-granter.ts` (scopes `erp.read`, `erp.write`) · `src/lib/apps/events.ts` (add `erp.events_available` to `EXTRA_APP_EVENTS`) · tests beside each.
- **Data.** `erp_outbox(seq bigserial PK, company_id, type, key UNIQUE, payload jsonb, created_at)`; index `(company_id, seq)`. Rollback: drop table.
- **Logic.** `recordErpEvent(tx, {type, key, data})` inserts in the caller's transaction, only when `erpLinkSwitch(companyId)` is on (a row of `system_settings`, off by default, unreadable = off). After commit it queues one poke per company at most every 2 s through the installed-apps machinery. This step emits only `product.changed`, `store.changed`, `courier.changed` (from the three existing save doors). `registry` also returns `pairs` (from `product_pairs`) so twins map to one item. `counters` answers an empty page until S24.
- **Tests.** Schemas and golden examples validate against the live handlers (pattern of `the-command-door.test.ts`) · `the-erp-door-holds-no-customer.test.ts` (no PII key in any select or answer) · scope, revoked key, 429 · with the switch off no row is written and every existing golden file is unchanged · the six replies events are still exactly six.
- **Acceptance (test pair).** With a key from «رموز الأنظمة» on the test copy, `registry` lists the stores, the warehouses عين ترما and قدسيا, products and variants; editing a product adds one event. `erp-test` is switched from the stand-in to the test copy: «المتاجر» show the copy's real stores and «منتجات بلا ربط» lists its real products (S04).
- **Risks.** A poke storm → coalesced per company. A slow registry on many products → paged by `after_id`.
- **Merge.** 🛑.

---

# Phase 7 — The counter swap

Country switch `erp.counter.mode` (OMS `system_settings`, per country): `OFF` (today) → `SHADOW` (today decides; counters and events are written beside it) → `ON` (the counter decides). A country moves as a whole, because a counter is shared by every store that draws on its warehouses.

## S24 — Counter tables, the reducer and the backfill
Repo: OMS · 🛑 (migration) · 📦

- **Goal.** The tables and the one writer of 02 §3.2–3.3, used by nothing yet.
- **Files.** `prisma/migrations/<ts>_stock_counters/{migration.sql,rollback.sql}` · `src/lib/stock-counter-core.ts` (pure reducer `next(row, op)`) · `src/lib/stock-counter.ts` (`applyCounterOp`, locking, events, outbox) · `src/lib/erp/counter-mode.ts` · `scripts/erp/backfill-counters.ts` (dry run by default) · `scripts/erp/compare-counters.ts` · `src/app/api/v1/erp/counters/route.ts` (real answer).
- **Data.** `stock_counters`, `stock_counter_events`, `store_warehouse_links`; nullable `products.erp_item_id`, `product_variants.erp_variant_id`, `order_items.reserved_warehouse_id`, `order_add_ons.reserved_warehouse_id`; CHECKs `reserved >= 0`, `shipped >= 0`. Rollback: drop tables and columns.
- **Logic.** Backfill, per placed store and linked product, per warehouse: `available` = today's free figure (`warehouse-figures.figureOf`), `reserved` = units held by orders not off the shelf, `shipped` = units held by orders off the shelf (`offTheShelfWhere`), each written as one RECEIPT/RESERVE/SHIP event with key `backfill:<run>:<row>`. Units of unplaced rows («بلا مكان») go to the store's old-stock home warehouse. Preconditions checked and printed: every store of the country is placed in warehouses (`warehouse_placements`), every active product has `erp_item_id` (pushed in S25). It is run on the test copy after S25.
- **Tests.** Reducer: one table-driven case per op, and a property test over random op sequences (`reserved`, `shipped` never negative; row = Σ events) · `applyCounterOp` on a real Postgres (`scripts/verify-on-postgres`): two transactions racing for the last unit → exactly one RESERVE · backfill on the fixture equals `figureOf` for every row and a second run changes nothing.
- **Acceptance.** `compare-counters` on the test copy prints zero differences after the backfill.
- **Merge.** 🛑.

## S25 — `oms-erp.v1`, part 2: the ERP writes to the order system
Repo: OMS · 🛑 (migration) · 🔁 · impact table A

- **Goal.** The five write doors of 02 §10.2, adopted from the proposed contract; the ERP's pushers of S13 are pointed at them.
- **Start from.** The contract and its examples (S03) and the ERP side, already built and proved against the stand-in (S13). This step builds the real doors and validates them against the same schemas.
- **OMS files.** `contracts/oms-erp.v1/` (five request/response schemas + examples) · `prisma/migrations/<ts>_erp_mirrors/` (`erp_wallets`, `erp_wallet_stores`, `erp_expense_types`; nullable `countries.erp_managed_at`, `warehouses.erp_managed_at`) · `src/app/api/v1/erp/{stock/apply,mirror,warehouse-links,product-links,reference-costs}/route.ts` · `src/lib/erp/{apply-ops,mirror,links,reference-costs}.ts`.
- **Logic.** `reference-costs` writes through the existing writer of `product-fixed-cost.ts`, so the audit trail is the one that exists. `mirror` upserts by id and never deletes.
- **Tests (OMS).** A replayed call answers the stored body and writes nothing · ISSUE above `available` → 409, no row changed · a call with three ops where the third fails changes nothing · a mirror payload missing a wallet does not delete it · scope `erp.write` required · the guard tests that enumerate writers (`every-money-writer-is-known.test.ts`, `the-inventory-invariants.test.ts`) name the new writers.
- **Acceptance (test pair).** `links.oms.pushCounters` is turned on for the test copy: a warehouse made in the ERP appears in the order system as a mirror; a store gets عين ترما priority 1 and قدسيا priority 2; a batch received in the ERP raises متاح on the real counter within seconds; then run the S24 backfill and compare.
- **Merge.** 🛑.

**Impact table A**

| System | Change | Prompt |
|---|---|---|
| OMS | five new doors, three mirror tables | this step |
| ERP | none: its pushers were built in S13; one setting is turned on | — |
| Pages, both replies systems, media buyer, Command, Workspace | none | — |

## S26 — Shadow: the order system writes counters and events beside today's logic
Repo: OMS · 🛑 · 📦

- **Goal.** Prove, on real flows, that the counter equals today's figures before it is allowed to decide.
- **OMS files.** `src/lib/erp/shadow.ts` (`shadowOp`, `emitOrderFacts`) called from the central writers only: `src/lib/reservation.ts` (`reserveOrderLines`, `releaseOrderLines`) · `src/lib/stock-consumption.ts` (`consumeOrderStock`, `restoreOrderStock`) · `src/lib/return-receipt.ts` · `src/lib/partial-delivery.ts` · `src/lib/delivery-undo.ts` · `src/lib/parcel-swap.ts` · `src/lib/replacement-order.ts` · `src/lib/shipment-warehouse.ts` and `shipment-cancel.ts` (stamp / leaves the trolley) · `src/app/api/ops/labels/printed/route.ts` · `src/app/api/ops/tracking/write-off/route.ts` · `src/lib/jobs/definitions/compare-counters.ts` (hourly in SHADOW).
- **Logic.** In SHADOW the legacy code decides and answers exactly as today; after it, in the same transaction, the matching counter op is applied with soft guards (a would-be refusal is written as an audit row `SHADOW_DIFF`, never thrown) and the `stock.*` and `order.facts` events are recorded. The reserving warehouse is chosen by 02 §3.4 and stored on the line. `compare-counters` recomputes the legacy figures and compares every row; any difference notifies the owner.
- **Tests (OMS).** Mode OFF: every golden file unchanged, no counter row written · SHADOW: one test per flow — confirm, cancel, line added, line removed, waybill printed, order leaves the trolley, delivered, partially delivered, return sound, return damaged, replacement parcel, write-off — asserts the op, the event and that the HTTP answer equals the OFF answer · a rolled-back confirmation leaves no counter event and no outbox row.
- **Acceptance (test pair).** Twenty orders walked through every path above: `compare-counters` 0 differences, and the ERP's «مطابقة المخزون» (S13) clean on the real events.
- **Merge.** 🛑.


## S27 — The switch: reservation and availability read the counter
Repo: OMS · 🛑 · 📦

- **Goal.** With mode ON the counter is the only stock truth in the OMS; the words become الكل · متاح · محجوز · مشحون.
- **Files.** `src/lib/reservation.ts` (`availableStock`, `stockPoolsFor`, `freeFromPools`, `reserveOrderLines`: counter branch) · `src/lib/stock-transfers.ts › freeStockOf` (the shipment block) · `src/lib/shipment-warehouse.ts` (picker defaults to the reserved warehouse; another choice = RELEASE + RESERVE) · `src/lib/stock-consumption.ts` (ON: counter ops only, no batch draw-down, no `STOCK_SHORT_AT_DELIVERY` from frozen batches) · `src/lib/product-variants.ts` (variant shortage from counters) · `src/app/api/inventory/{route.ts,shelf/route.ts}` · `src/lib/v1/product-figures.ts`, `src/lib/v1/landing-door.ts` · `src/lib/stock-health.ts` · labels in `src/components/inventory/{ShelfFigures,WarehouseTable,CombinationBoxes}.tsx`, `src/components/screens/{InventoryBalancesScreen,ReturnsScreen}.tsx`, `src/components/products/ProductVariants.tsx`, `src/lib/{route-guide-texts,order-pipeline}.ts` · `scripts/ui-inventory.json` regenerated.
- **Logic.** 02 §3.3–3.4. The label change applies in every mode: «على الرف» → «الكل»; today's «محجوز» is shown as two figures, «محجوز» (held, still on the shelf) and «مشحون» (held, off the shelf). `Country.allowNegativeStock` keeps its meaning. A bench store never touches a counter. A line's `reservedQty` is still written in every mode: it is the order's own record of its hold, read by shipping and the returns desk, and it is what makes the launch-window rollback of S35 safe.
- **Tests.** ON: priority-1 warehouse reserves when it covers the order, else priority 2, else today's refusal (same code and sentence) · two confirmations for the last unit, one wins (real Postgres) · `availableStock` of the landing door equals the counter · `stock_status` and `stock_days` of `GET /api/v1/products` (read by the replies bot, system 7 and the media buyer) are answered from the counter and keep their keys · every-variant-before-confirmation tests still green · the confirmation centre's proof tests (`*.proof.test.ts`) green untouched · OFF: goldens unchanged.
- **Acceptance (test copy, ON).** A full day of scripted orders: balances screen = counters = ERP.
- **Risks.** Deadlocks → ordered locks. A product without `erp_item_id` in an ON country → the confirmation door refuses with «المنتج مش مربوط بصنف — اربطه من نظام الإدارة العامة»; the go-live checklist requires zero such products.
- **Merge.** 🛑.

## S28 — Stock-in and stock-out leave the OMS (marked, not deleted)
Repo: OMS · 🛑 (removes a working feature for ON countries)

- **Goal.** For an ON country, goods enter and leave only through the ERP.
- **Files.** Doors `src/app/api/inventory/route.ts` (POST receive / recount), `inventory/opening-count`, `production`, `inventory/transfers/**`, `inventory/exits/**`, `inventory/counts/**`, `inventory/placement`, `inventory/old-stock`, `inventory/pairs` · `src/lib/erp/moved.ts` (`movedToErp(country)` → 409 `MOVED_TO_ERP` «هالشغل صار بنظام الإدارة العامة») · banners on `ManufacturingScreen`, the transfers, exits and counts screens and the receive / recount buttons of `InventoryBalancesScreen` («افتحه بنظام الإدارة العامة» deep link; the history stays readable).
- **Tests.** ON: each door refuses and writes nothing · OFF: unchanged.
- **Acceptance.** On the test copy the keeper finds every former action one tap away in the ERP.
- **Merge.** 🛑.

---

# Phase 8 — The money swap

Country switch `erp.money.mode` (OMS, per country): `OFF` → `SHADOW` (the OMS still writes its own wallet movements and also emits the money events) → `ON` (events only; the ERP wallet is the only wallet).

## S29 — The wallet mirror and the store expense, in the order system
Repo: OMS · 🛑 (money, migration) · 🔁 · impact table B

- **Goal.** A store sees only the wallets linked to it and its own movements on them; an expense typed in a store lands on the ERP wallet at once.
- **OMS files.** `prisma/migrations/<ts>_expense_erp_fields/` (nullable `expenses.erp_wallet_id`, `erp_type_id`, `commission_amount`, `sync_state`) · `src/app/api/finance/route.ts` (POST / PATCH: money-mode branch) · `src/lib/erp/money-mode.ts` · `src/components/finance/StoreExpenseForm.tsx` · `src/components/screens/finance/StoreMovementsScreen.tsx` (replaces the wallets list for ON countries) · `src/lib/erp/erp-client.ts` (server-side call to `erp-oms.v1`, published by the ERP in S14; the ERP key sealed in `integration_secrets`, typed on «الربط») · `src/lib/bench-book.ts` (its save path emits `ads.manual_spend` for a hand-written bench spend).
- **Logic.** OMS form: النوع (from `erp_expense_types`), المبلغ والعملة, المحفظة (only `erp_wallets` linked to this store), عمولة (اختياري), التاريخ, ملاحظة («بلا أسماء زباين»). ON: the row is saved and `expense.recorded` is written in the same transaction; `pay-from-wallet` is not called. Cancel → `expense.voided`. The ERP books it by S14; an expense made in the ERP is never sent back.
- **Screens and states (OMS).** «حركات المتجر»: the store's movements on its wallets with a filter by wallet; no balance of the whole wallet is shown to a store role. ERP unreachable → the last page seen, with «آخر تحديث …».
- **Tests (OMS).** ON: no `wallet_movements` row, one outbox row, same transaction · a wallet not linked to the store refused · OFF: today's golden unchanged · SHADOW: both written.
- **Acceptance (test pair).** An expense typed in «صحة بلس الأردن» appears on «بنك أردني» in the ERP within seconds, tagged with the store and the country.
- **Merge.** 🛑.


**Impact table B**

| System | Change | Prompt |
|---|---|---|
| OMS | expense door, wallet pickers, movements view, manual ad spend event | this step |
| ERP | none: its read doors and expense consumer were built in S14 | — |
| Command | reads wallets from the ERP in S32 | P-Command |
| Others | none | — |

## S30 — Statement money, in the order system
Repo: OMS · 🛑 (money) · 🔁

- **Goal.** Matching stays where it is; the order system announces a statement matched, approved or corrected, and the ERP (S14) turns it into a receivable, then a wallet movement, split across the products by pieces.
- **OMS files.** `src/app/api/finance/statements/[id]/match/route.ts`, `…/decisions/route.ts`, `…/matches/[matchId]/{resolve,link,swap,order-action}/route.ts` (emit `statement.matched` the first time no line is left undecided; `statement.order_corrected` on a later change) · `src/app/api/finance/statements/[id]/route.ts` (approval: ON → no `recordMovement`, emit `statement.approved`) · `…/receipts/route.ts` (wallet picker = `erp_wallets` of the store) · `src/lib/statement-close.ts`, `…/settle-clean/route.ts`, `src/lib/partial-delivery.ts`, the «صلّح الطلب» door of PR #684 (emit `statement.order_corrected`) · `src/app/api/ops/tracking/collect/route.ts` (`collection.recorded`) · `src/lib/settlement-gates.ts` (setting `settlement.approvalNeeds`: `RECEIPT_AND_RUN` = today, default · `ALL_DECIDED_AND_COVERED` = every line has a verdict and receipts cover the total or the gap carries a reason; the owner's ruling on 06 §f picks one).
- **Logic.** 02 §5.5. The events carry the figures of each order and its delivered pieces and no customer field. The ERP side is S14.
- **Tests (OMS).** ON: approval writes no wallet movement and emits once; a second approval is refused as today (`ALREADY_APPROVED`) · OFF: `a-clean-approval-writes.golden.json` unchanged · the matching tests are untouched and green.
- **Acceptance (test pair).** A statement of three orders, one with two products: receivable after matching, wallet after approval, income per product by pieces.
- **Merge.** 🛑.


## S31 — Staff payouts; the partners card leaves the order system
Repo: OMS · 🛑 (money)

- **Goal.** Commission and salary payouts are paid from ERP wallets; partners live only in the ERP.
- **OMS files.** `src/app/api/finance/commission/payout/route.ts`, `src/app/api/payroll/payslip/route.ts` (ON: wallet picker = `erp_wallets`; emit `payout.requested` carrying the role, never a name; no local movement) · `src/app/api/finance/partners/**` and `settings/PartnersCard.tsx`, `screens/finance/PartnersSection.tsx` (ON: `MOVED_TO_ERP` banner and link).
- **Tests.** ON: a payout emits `payout.requested` once, carrying a role and never a name, and writes no local movement · the commission accrual tests stay green · the partners doors answer `MOVED_TO_ERP` for an ON country and are unchanged for OFF.
- **Acceptance (test pair).** A commission payout made in the OMS appears as one expense on the chosen ERP wallet, tagged with the store; the partners card in the OMS shows the «انتقلت» banner and its link.
- **Merge.** 🛑.

---

# Phase 9 — The other sites, general admin, migration, go-live, removal

## S32 — The other live sites are linked
Repos: OMS (one small door: 🛑 a migration, 🔁) · then each other system by its own prompt, one PR each · impact tables C and D

- **Goal.** Every other system reads the ERP where the ERP is now the source, through doors the ERP already has (S18): «مركز القيادة» and «مدير المهمات» read its numbers; both replies systems can say when a product that ran out is coming back; تيم ذكي gets the keeper's tasks, delivers approved money requests, exports the data of «مخزون التصنيع» for the one-time import, and is made ready to show the ERP's model.
- **Order inside the step.** (1) the restock door in the order system · (2) P-Command and P-MediaBuyer · (3) P-Chatbot and P-Replies · (4) P-Workspace parts 1, 2 and 3 (part 3 is built now and stays switched off until launch day) · (5) P-Pages, a check only. Each is accepted on the test pair before the next starts; the prompts are at the end of this file.
- **OMS files.** Migration `<ts>_erp_restock` (`erp_restock(product_id PK, expected_on date, expected_qty int, updated_at)`; rollback: drop) · `src/app/api/v1/erp/restock/route.ts` (scope `erp.write`, `Idempotency-Key`) · `src/app/api/v1/products/route.ts` and `src/lib/v1/product-figures.ts` (the field `restock_expected_on`, only under `fields=restock`) · `contracts/oms-erp.v1/` (the door and its example).
- **Tests.** Without `fields=restock` the products door answers exactly today's keys (its frozen-keys test stays untouched and green) · with it, a product with a date answers the date and a product without answers null · a replay of the restock call writes once · each consumer's own contract test passes against `erp-test`.
- **Acceptance (test pair).** Opening an assembly order for an item that ran out makes the test copy answer its date under `fields=restock`; Command shows capital from the ERP and orders from the order system; the media buyer shows a product's unit cost from the ERP; a transfer opens one task on its warehouse's board in the test تيم ذكي; an approved «طلب مصروف» there appears as a draft in the ERP.
- **Note.** «المتاح» itself keeps reaching both replies systems and Pages from the doors of the order system they already read; the ERP adds only what the order system does not know: when stock is coming.
- **Merge.** 🛑 for the door in the order system (a migration); each other repository by its own rules.

**Impact tables C and D**

| System | Change | Prompt |
|---|---|---|
| ERP | none: its doors and clients were built in S18; the links are typed on «الربط» and switched on | — |
| OMS | one write door, and one opt-in field on the products door | this step |
| Command | new system «ERP» in its registry; capital, wallets, receivables, expenses and stock value come from `erp-command.v1`; orders stay from the order system | P-Command |
| Media buyer | unit cost, approved spend and profit per piece from `erp-mediabuyer.v1`; «تكفي كم يوم» stays on the OMS door (`fields=stock_days`); `unit_cost_usd` of the OMS becomes null in S37 | P-MediaBuyer |
| zaki-chatbot (the bot that answers today) | ask the products door for `fields=restock`; say «بيرجع خلال …» for a product that is out and has a date | P-Chatbot |
| AIresponse (system 7) | the same field in its product sync and its reply context | P-Replies |
| Workspace «تيم ذكي» | part 1: the export door for the one-time import · part 2: a token, a board per warehouse, the delivery of an approved money form · part 3: «مخزون التصنيع» reads the ERP's model, in the ERP's words (switched on at launch day, S35) | P-Workspace |
| Pages | none | check-only prompt |

## S33 — «الإدارة العامة» in the OMS
Repo: OMS · 🛑 (migration, removes «إضافة بلد»)

- **Goal.** Stores, couriers and pixels are managed outside any store; countries, warehouses and wallets are read-only mirrors; nothing is added from the entry picker.
- **Files.** `src/lib/route-registry.ts` (group `general`, «الإدارة العامة») · `src/lib/general-context.ts` (`requireGeneralContext()`: session and permission, no store) · `src/app/(system)/(shell)/general/{stores,couriers,pixels,registry,links}/page.tsx` and their screens (the store form moves out of `GeoSettingsScreen`; the pixel cards out of `/settings/tracking`) · `src/components/shell/EntryPicker.tsx` (the «إضافة بلد» form is replaced by one line «البلدان بتنضاف من نظام الإدارة العامة» with a link, when the country mirror is ERP-managed) · `src/app/api/geo/{countries,warehouses}/route.ts`, `src/app/api/finance/wallets/route.ts` (POST refused `MOVED_TO_ERP` when ERP-managed) · `prisma/migrations/<ts>_courier_companies/` · `src/lib/couriers/{company.ts,fee-of.ts}` · `next.config.ts` (old addresses redirect).
- **Data.** 02 §11: `CourierCompany`; `delivery_providers.courier_company_id`; `delivery_fees.courier_company_id` (nullable) with a partial unique `(courier_company_id, region_id)`. Backfill script (dry run first): one company per country × adapter (or name); a governorate's fee is lifted to the company only where every store account agrees, otherwise the rows stay as that account's own fee. Rollback: null the columns, drop the table.
- **Logic.** `feeOf(provider, region)` = the account's own row if any, else the company's. Saving a store account whose login or courier-side id is already used by another store is refused `ACCOUNT_IN_USE` («هالحساب مربوط بمتجر تاني»).
- **Tests.** Fee lookup order · two stores on one account refused · the entry picker offers no country form when managed · every old address redirects · the shipping and statement tests stay green untouched.
- **Acceptance (test).** The owner prices الباشا per governorate once for Syria and each store has its own account under it.
- **Merge.** 🛑.

## S34 — The migration tool and the rehearsal
Repos: ERP (🛑) + OMS scripts · 📦

- **Goal.** Carry today's OMS data into the ERP on the test pair, and prove the result to the unit and the cent.
- **Files.** `src/app/(app)/setup/import/page.tsx` (a five-step wizard) · `src/core/import/{wallets,partners,expense-types,stock,workspace-materials,in-flight,receivables,report}.ts` · OMS `scripts/erp/export-for-erp.ts` (read-only; no customer column).
- **Start from.** The OMS's opening counts (`stock-opening-count.ts`, `wallet-opening-count.ts`) for the shape of an opening document, and Workspace's export door (P-Workspace, part 1) for materials.
- **Materials from «مخزون التصنيع».** Each Workspace material becomes an item of kind MATERIAL with its base unit and pack conversions; each lot that still has a remainder becomes an OPENING batch at its own effective price, in the warehouse the owner picks for that space; an unpriced lot arrives `costPending`; suppliers arrive by name; the latest version of each recipe becomes version 1 with a note naming the version it came from. The wizard refuses to import while a production order is still open in Workspace (finish or return it there first).
- **Logic.** `05-migration-golive.md` §2–§6. The rehearsal uses the OMS books as a stand-in for the physical count. The report compares, row by row, the import against the S21 snapshot taken at the same moment.
- **Tests.** On the fixture pair: every wallet balance equal · every warehouse × item × variant equal · in-flight orders give the same reserved and shipped · a product with a twin lands on one item · rows dated before the cutoff setting (`2026-10-01`) are not imported as movements · the imported value of materials equals Workspace's «تقييم المخزون» to the minor unit when every lot is priced, and each lot keeps its own price (no average is written) · an open production order stops the import with its number.
- **Acceptance.** The rehearsal report on the test pair is 100% green and is given to the owner as HTML.
- **Merge.** 🛑.

## S35 — Go-live
All repos · 🛑 · 📦 — a runbook, not code: `05-migration-golive.md` §7

- **Goal.** Switch one country from the old books to the counter and the ERP wallets, on a day the owner chooses.
- **Entry conditions.** S00–S34 merged and accepted, and the gate of S20 signed · seven days of live SHADOW with `compare-counters` at zero and the ERP test instance reading live events cleanly · every store of the country placed in warehouses and linked with a priority · zero unlinked products · the 11 wallets created and linked · roles and users created · the owner's written «يلا».
- **Launch day, per country.** in تيم ذكي every open «أمر تصنيع» is finished or returned and the switch `mfgFromErp` is turned on (P-Workspace, part 3): «مخزون التصنيع» now shows the ERP's stock in the ERP's words and its old ledger takes no more writes → Snapshot A → physical count on opening sheets (S12) with waybill printing paused → approve sheets → counters initialised from the ERP's opening figures and the open orders → wallets opened with counted balances → `erp.counter.mode = ON`, `erp.money.mode = ON` → snapshot B and the launch report → printing resumes.
- **Acceptance.** The first confirmation after the switch reserves on the counter and appears in the ERP; the first expense lands on an ERP wallet.
- **Tests.** No new code. The proof is the launch report: snapshot A against snapshot B explained 100%, counters equal to the ERP for every row, wallets equal to the counted balances. One red line stops the switch.
- **Merge.** No PR. The owner's written «يلا» before the window, and his written acceptance of the launch report after it.
- **Rollback.** Inside the launch window, before any delivery, return or ERP document is recorded in ON mode: set both modes back to SHADOW (a line's hold is still written on the order line). After that: forward-fix only; the runbook says who decides.

## S36 — The parallel week
ERP + OMS · no code beyond a report

- **Goal.** Seven consecutive clean days before anything old is removed.
- **Files.** `src/jobs/daily-report.ts` (ERP, 09:00): مطابقة المخزون (must be clean) · five spot-count lines per warehouse opened as a Workspace task · each wallet's closing of yesterday (book against counted) · open receivables against the OMS's matched list · ledger integrity. Sent to the owner as an Arabic HTML page with one colour per line.
- **Exit.** Seven green days, or every red line explained in writing and accepted by the owner.
- **Tests.** `daily-report.test.ts`: on a fixture with one seeded stock difference and one unexplained wallet difference those two lines are red and the rest green (fails before the job exists).
- **Acceptance.** Seven reports in the owner's hands, each green or accepted.
- **Merge.** Normal for the job; the week itself ends with the owner's written word.

## S37 — Old contract fields go quiet
Repo: OMS · 🛑 · 🔁 — only after Command and the media buyer confirm they read the ERP

- **Goal.** The published v1 doors keep validating while the OMS stops answering money it no longer holds.
- **Files.** `src/lib/v1/{command-money.ts,command.ts,product-figures.ts}` · `contracts/oms-command.v1/README.md`, `contracts/oms-mediabuyer.v1/README.md` (one paragraph each: what is now empty or null and where it lives) · golden examples regenerated.
- **Logic.** `finance.wallets = []`, `finance.expenses_daily = []`, `finance.last_closing_date = null`, `stock[].unit_cost = null`, `products[].unit_cost_usd = null`; `finance.courier_receivables` and `orders_daily[].cogs` stay (the first is OMS knowledge, the second is the reference figure of 02 §5.7 and the README says so). Every value is allowed by the v1 schemas: nothing breaks.
- **Tests.** Both schemas still validate the live answers; the consumers' own contract tests pass against the new goldens.
- **Acceptance (test).** Command and the media buyer run a day against the test OMS with the quiet fields and show the same capital, cost and stock figures as before, now read from the ERP.
- **Merge.** 🛑.

## S38 — The old screens go, last; «مخزون التصنيع» in تيم ذكي is the ERP's
Repos: OMS · 🛑 (removes working features) · then تيم ذكي (a check, no removal)

- **Goal.** One place for each job. Removed only after S36's exit and the owner's written word.
- **Removed from the menu.** `/manufacturing` · `/inventory/movements` · `/inventory/transfers` · `/inventory/exits` · `/inventory/counts` · the receive, recount, placement and old-stock actions of `/inventory/balances` (the screen stays as the counter view) · `/finance/wallets` (replaced by «حركات المتجر») · `/finance/transfers` · `/finance/closing` · `/finance/profit` · the partners card of `/finance/rules` · «التكلفة الثابتة» on the product page · «تكاليفنا على هذا الطلب» in the order window · the profit tile of the dashboard (replaced by «صافي المتجر هالشهر» from `erp-oms.v1`, hidden when the ERP is unreachable).
- **Kept.** `/finance/agents` · `/finance/collection` · `/finance/matching` · `/settings/commission` · the per-line settlement card · every confirmation, shipping, returns, customers, products, storefront and landing screen.
- **Files.** `src/lib/route-registry.ts` · `src/lib/settings-home.ts` · `src/lib/route-guide-texts.ts` · `next.config.ts` (each removed address shows a card «انتقلت لنظام الإدارة العامة» with its deep link for 30 days, then 404) · `src/lib/permission-catalog.ts` (keys kept, marked legacy, hidden from the roles screen) · `scripts/ui-inventory.json`, `scripts/cleanup-inventory.json`, `src/lib/nothing-unused-ships.test.ts` · `docs/onboarding/08-site-sections.md`.
- **In تيم ذكي (owner, 9/12 16:56).** Nothing is removed. «مخزون التصنيع» has shown the ERP's model in the ERP's words since launch day (P-Workspace, part 3): one model, no second ledger, every action opening its ERP screen. This step checks it on the live site (its numbers equal the ERP's for every material and every «أمر تجميع») and leaves the old ledger readable as «السجل القديم».
- **Not in this step.** No table is dropped and no legacy library is deleted; that is a separate clean-up, not before 90 days after launch.
- **Tests.** The menu holds none of the removed lines for any role · each old address answers the moved card · confirm, ship, deliver, return, match and approve pass end to end (`scripts/golden-path.ts`).
- **Acceptance (test copy, then live).** Every role's menu is walked on a phone: no dead line, every old address lands on its ERP screen, and one order goes from new to an approved statement.
- **Merge.** 🛑.

---

# What must not be touched (owner, section C)

No step edits these, and their tests stay green in every PR: the confirmation centre («شغلي», «المراقبة», «محرر القواعد»), one pull button, the rules editor as the only distributor, its pieces, buckets and chains, the duplicates rules · the «رقم غلط» path and the work in progress that removes «الإشكالات» (`/confirmation/issues` is another session's) · price and quantity rules of offers, no gift field, hidden offers never auto-applied · every variant mandatory before confirmation · partial delivery after approval and «صلّح الطلب» (PR #684) · following an order cancelled after delivery until the goods are back · the storefront and landing paths owned by another agent (`src/app/s/**`, `src/app/lp/**`, `src/components/{storefront,landing,landing-editor,store}/**`, `/store/*`) · the six replies events.
The counter work changes only the inside of `reservation.ts`, `stock-consumption.ts` and the files named in S26–S27; no confirmation screen or door changes its answer.

Until the gate of S20 nothing of any live site is touched at all. After it, in the other systems nothing is touched except what a prompt at the end of this file names: in تيم ذكي everything outside «مخزون التصنيع», its export door and the delivery of an approved money form; in the two replies systems one optional field of the product read; in «مدير المهمات» and «مركز القيادة» one new source each; «مدير صفحات الهبوط» and Zaki Link not at all.

---

# Where every owner rule is built

| Rule (task §2 and the addendum) | Step |
|---|---|
| Split into OMS (stores) and ERP (stock, production, finance); the OMS keeps a counter and no costs | S24–S31, S38 · 02 §1, §5.7 |
| Four layers; any expense at any level flows down; split chosen per item (equal, orders, sales, percent) | S06 |
| Countries, warehouses, wallets only in the ERP; stores in the OMS, read-only in the ERP | S02, S03, S05, S13, S25, S33 |
| Store↔warehouse link with priority, set in the ERP, pushed; a store draws from several warehouses | S06, S13, S25, S27 |
| Couriers under the country, prices per governorate, one account per store | S33 |
| الكل = متاح + محجوز + مشحون; confirm reserves in the same transaction; ship; deliver; return after a check; rename «على الرف» | S24, S26, S27 |
| Stock belongs to the warehouse, not the store | S04, S24, S27 |
| Each purchase a batch with its own cost and free lines; FIFO; variants sum to the batch | S08 |
| Product kinds: made in-house, fully made by a factory, bought ready, both; suppliers and factories as entities | S02, S04, S08 |
| Categories, units, suppliers, materials, expense types added inline | S00 (`CreatableSelect`), S02, S06 |
| Assembly order: «قيد التجميع», pull at FIFO cost, costs from a wallet with commission, «جاهز», capital unchanged | S09 |
| Costs added later spread over the units left | S08 |
| Damage on a material, a batch, part of a batch, one component; loss or compensated; second approver | S11 |
| Capital formula with filters; shipped goods leave capital and come back with the statement | S13, S16 |
| Every movement: currency, wallet, day's rate, optional commission on any item | S01, S05 |
| ERP is master of every wallet; linked to a country and stores; synced to the OMS; store sees its share; filters; closing once (9/12 15:27) | S05, S13, S14, S25, S29 |
| A wallet shared by countries; one account paying several countries' ads | S05, S15 |
| Transfers with a number, a rate, a commission | S05 |
| Statement money at approval; «مستحق على شركة الشحن» in between; split by pieces | S14, S30 |
| Expense typed in an OMS store syncs at once; ERP expenses do not go back | S14, S29 |
| Profit = in − out at each day's rate; real profit adds the change in stock; matching separate | S16 |
| Ad spend per campaign as an expense per product, country, store; top-ups with commission; counts after approval; manual daily entry | S15, S29 |
| Test products: no stock, no sales figures, ad costs count | S04, S15 |
| Partners by share; drawing above the share is a debt | S07, S16 |
| Analytics at any level: ads and CPO, profit per product, stock and storage time, waste, rents, salaries, every type | S17 |
| Every expense item listed from a study of the OMS | 01 §7 → S02 seeds |
| AI by key, sign-in where offered, connector, own server; acts with approval; no customer data, no ad tokens | S19 |
| ERP linked to the OMS, media buyer, both replies systems, Workspace; no overlap with Command and the OMS intelligence centre; studio, trend, clipper and n8n later | S03, S13, S14, S18, S23, S25, S32 · 02 §10.6, §10.7 |
| Events at once; queued on disconnection; resent once, no duplicates | S03, S13, S23, S25 |
| Nightly reconciliation with an alert | S13, S26, S36 |
| Keys and links in each site's settings, never env | S00, S03, S29 |
| Go-live: numbers from launch; opening balances after a count; returns after the count go back; carry warehouses and wallets; before 1/10/2026 reference only | S12, S34, S35 · 05 |
| Tried first on a copy on a test subdomain | S22 and rule 7 |
| Stock snapshot before, reconcile after | S21 and rule 8 |
| Look: phone-first RTL, wheel / grid / list, smart filters, dashboard, «كيف انحسب؟», no tax field, eye on the password, one permissions screen, owner-set layout per role, themes | S00 · 04 |
| Arabic only; no country- or store-specific logic in code; roles and shifts, not people | S00 guards (`arabic-ui`, `no-country-literal`), S07, S14, S31 |
| Impact table and one prompt per affected repo | tables A–D and the prompts below |
| The owner's known unit costs (owner's copy) | 05 §4 → S12, S13 |
| What must stay as it is in the OMS | section above |
| Study every system properly; reuse what each already has, never rebuild it (9/12 16:04) | 01 §1, §8, §9 · «What is ported, not rebuilt» · rule 16 |
| Clarity: one job per screen, the key number first, details one tap away, no crowded table, the five-second test (9/12 16:01) | rule 17 · 04 §1 and the «Clarity check» of every screen |
| The owner sees the look before anything is built (9/12 16:02) | the mockup «شكل شاشات الإدارة العامة» · rule 18 |
| One model for stock and production, the ERP's, with the ERP's words («أمر تجميع»); «مخزون التصنيع» in تيم ذكي becomes like it (9/12 16:56) | 02 §4.0 · S18 (`erp-workspace.v1`) · S32 (P-Workspace, part 3) · S35 · S38 |
| Changes to the live sites come last, after the ERP itself works (9/12 16:56) | rule 19 · the two parts of this plan · S20 (the gate) |

---

# Prompts for the other repos

All of them belong to the second part of the plan: none is given to a build session before the owner's word in S20. Each is run inside S32, in the order written there, after the ERP's side of it (S18) is merged. Each session follows its own repo's `AGENTS.md`.

**P-Command — `iahmed30004000-wq/zaki-command` (in S32).**
ROLE: you extend Zaki Command's connectors. CONTEXT: the new ERP (`erp.zakiai.io`) is now the source of capital, wallets, receivables, expenses, stock value and profit; the OMS stays the source of orders. The contract is `erp-command.v1` (copy the folder verbatim from `zaki-erp/contracts/`). TASK: add system «ERP» to the registry and settings; a connector that pulls `GET /api/v1/command/snapshot`, passes the privacy guard and the contract schema, and writes facts tagged source `erp`; make `engines/capital.ts` inputs (wallets, receivables, stock value) read ERP facts when present and OMS facts otherwise; add a reconciliation check that flags a difference between the two during the overlap. CONSTRAINTS: aggregates only, no customer field, additive migrations, every figure keeps formula, source, time and tag. TESTS: fixture of the contract example; capital from ERP facts; fallback when the ERP is not linked. OUTPUT: one PR, Arabic phase report.

**P-MediaBuyer — `iahmed30004000-wq/zaki-mediabuyer` (in S32).**
ROLE: you maintain the OMS adapter and add an ERP adapter. CONTEXT: unit cost, approved ad spend and profit per piece come from the ERP (`erp-mediabuyer.v1`); «تكفي كم يوم» stays on the OMS door you already read (`fields=stock_days`); the OMS field `unit_cost_usd` becomes null in a later step. TASK: add `contracts/erp-mediabuyer.v1` (verbatim copy), an adapter for `GET /api/v1/items/economics`, settings for the ERP link in the site (not env); read unit cost from the ERP first and show «—» when neither system has it. CONSTRAINTS: code computes every number; no token to a model; no guessing a missing figure. TESTS: contract test; cost from the ERP; null from the OMS does not become zero. OUTPUT: one PR; update `docs/PROGRESS.md`.

**P-Replies — `MKory18/AIresponse` (in S32).**
ROLE: you extend the OMS product sync of system 7. CONTEXT: stock status keeps coming from the OMS products door; that door now answers one more optional field, `restock_expected_on`, when asked `fields=restock`. TASK: ask for it beside `aliases` (`/api/v1/products?for=replies&fields=aliases,restock`), keep the date per product (`mapV1Product`, an additive migration), and let the reply context say «بيرجع خلال … يوم» when the product is out of stock and a date exists. CONSTRAINTS: no price; no customer data to an outside model; the existing tests stay green; a ⚠️/🔧 note where the reply is automated; a missing field stays «ما في», never guessed. TESTS: the sync works against an OMS that does not answer the field; with the field, the context carries the sentence. OUTPUT: one PR.

**P-Chatbot — `MKory18/zaki-chatbot` (in S32).**
ROLE: you maintain `oms.py` of the bot that answers customers today. TASK: `cached_products` asks the same door for `fields=restock`; `products_prompt` adds «بيرجع خلال … يوم» to an `OUT_OF_STOCK` line that has a date; an order for a product that is out is refused exactly as today. CONSTRAINTS: nothing else in what the model is sent changes; no test touches the real OMS. TESTS: `tests/test_restock.py` (a product with a date, one without, and an OMS that ignores the field). OUTPUT: one PR. Also check, against the test OMS in counter mode, that `stock_status` is still answered and an order can be created, amended and cancelled.

**P-Workspace — `iahmed30004000-wq/zaki-workspace` (in S32; part 3 is switched on in S35).** Three parts, each its own PR; each follows that repo's `AGENTS.md`.
- **Part 1 — the export door, for the one-time import.** `GET /api/v1/manufacturing/export?spaceId=` under the rules of `docs/contracts/workspace-door.v1.md` (the same token, the switch `apiDoor`, one new permission `manufacturing.export`; cost fields only when the token's maker holds `manufacturing.cost`). It answers materials, units, suppliers, lots with what is left of each and its effective price, the latest version of each recipe and the open orders. No proof file and no person crosses. The contract `workspace-erp.v1` was proposed in the ERP repo (S18); it is adopted here as `docs/contracts/workspace-erp.v1.md`. TESTS: without the cost key no money field exists in the answer; an external member's token gets 404; nothing on the path writes.
- **Part 2 — tasks, cards, approved requests.** In the site, no code: one board per warehouse, a token with `tasks.write` and `messages.write`, «باب الربط الخارجي» and «باب الرسائل» switched on, and the URL, the token and the board ids typed on the ERP's «الربط» screen; check that a task created twice with the same `Idempotency-Key` appears once. One code change: when a request of a money form («طلب مصروف», «تحويل بين الصناديق») is APPROVED and the ERP link is set, deliver the signed event `approval.approved` with exactly `{request_id, purpose, amount_minor, currency, box, decided_at}`; switch off by default. TESTS: no title, free text or person in the payload; a rejected or changed request sends nothing; a retry carries the same delivery id.
- **Part 3 — «مخزون التصنيع» becomes like the ERP's stock: one model, the ERP's, in the ERP's words (owner, 9/12 16:56).** Behind a switch `mfgFromErp`, off by default and turned on by the owner on launch day (S35), after every open «أمر تصنيع» is finished or returned and the materials have been imported (S34). With it on: the screens of `/manufacturing` read `erp-workspace.v1` (`GET {erp}/api/v1/workspace/stock` and `/assembly-orders`) and draw what the ERP answers and nothing computed here — materials and their batches, each batch at its own price, «أمر تجميع» with the states «قيد التجميع · خلص · ملغي», «المواد المسحوبة», «جاهز» — in the ERP's words (the table in `02-architecture.md` §4.0; `ar.manufacturing.json` is changed to them, and «أمر تصنيع» and «المتوسط المرجّح» are no longer shown). Every action («استلام دفعة», «أمر تجميع جديد», «جرد») opens the matching ERP screen. The old ledger takes no more writes (every write route of `/api/manufacturing/**` answers 409 «هالشغل صار بنظام الإدارة العامة») and stays readable as «السجل القديم»; no table, trigger or row is removed. With the switch off nothing changes. TESTS: with the switch on no write route succeeds and every old read still answers; the screen shows exactly what the door answers; a key without the cost permission draws no money field; the ERP unreachable → the last page seen, with «آخر تحديث …».

**P-Pages — `MKory18/zaki-pages` (in S32, on the test pair with the counter ON).**
Check only, no change: against the test OMS in counter mode, `availableStock` and each combination's `available` are still answered, an order can be created and confirmed, and nothing in the repo reads a field the OMS stopped answering. Report in one page.
