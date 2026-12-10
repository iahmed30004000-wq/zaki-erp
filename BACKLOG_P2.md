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
- **A stale/yesterday rate is never used to post.** `post()` refuses a day with no rate (`RATE_REQUIRED`), as the plan says; if the owner finds that too strict on weekends, the choice «use the last known rate» must be his, as a setting.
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
