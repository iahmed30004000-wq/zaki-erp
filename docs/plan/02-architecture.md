# 02 — Architecture: boundaries, data model and contracts

Plan version 3 · 2026-12-09 · planning only, nothing here is built yet. Version 3 applies the owner's decision of 9/12 16:56: one model for stock and production, the ERP's, in the ERP's words (§4.0), and every change to a live site comes last, after the ERP works by itself (§1.3). Version 2 added §4.0, the restock field on the existing products door, the Workspace links and §10.7.
Read `01-analysis.md` first for the evidence behind each choice. UI copy is Arabic (Jordanian); identifiers, file names and commits are English.

Sources read: OMS `iahmed30004000-wq/zaki-ai-OSM` at `5f121d4` (PR #684), `MKory18/zaki-pages` `48d89a3`, `MKory18/AIresponse` `4c40258`, `MKory18/zaki-chatbot` `c1178ad`, `iahmed30004000-wq/zaki-workspace` `b2b4854`, `iahmed30004000-wq/zaki-mediabuyer` `bd5be03`, `iahmed30004000-wq/zaki-command` `5fba0c1`, `iahmed30004000-wq/zaki-link` `ef28c91`, `iahmed30004000-wq/wudooh-finance` `ff251b0`. Each was read twice; the second pass (owner, 9/12 16:04) is summarised in `01-analysis.md` §9.

---

## 1. The two systems

| | OMS (the stores) | ERP (stock, production, finance) |
|---|---|---|
| Repo | `iahmed30004000-wq/zaki-ai-OSM` (existing) | `iahmed30004000-wq/zaki-erp` (new, created empty by the supervisor) |
| Live | `crm.zakiai.io` | `erp.zakiai.io` |
| Test | `test.zakiai.io` (copy of the OMS, own database) | `erp-test.zakiai.io` (own database) |
| Owns | orders, customers, confirmation centre, offers and prices, shipping, returns desk, courier companies and their fees, store accounts with couriers, statements and matching, landing pages, pixels, staff commission rules, **the stock counter** | countries, warehouses, store↔warehouse links, items and materials, recipes, batches, assembly, transfers, damage, counts, wallets, movements, transfers, expenses, ad spend approval, receivables, partners, daily closing, capital, profit, analytics, AI |
| Holds no | costs (except one ERP-fed reference figure per product, §5.7), wallets, batches | customer name, phone or address (never stored, never received) |

If the ERP is down, the OMS still confirms, ships and matches. If the OMS is down, the ERP still records purchases, assembly and money. Neither is in the other's request path; they talk through a transactional outbox on each side (§10).

### 1.1 Who is master of what

| Concept | Master | The other side | Edited where |
|---|---|---|---|
| Country (code, name, currency) | ERP | OMS keeps its `countries` row as a mirror with the same id; operational fields (work hours, weekend, order prefix, governorates, `allowNegativeStock`) stay OMS-only | ERP «البلدان»; OMS «إعدادات البلد» for the operational fields only |
| Warehouse (place, keeper) | ERP | OMS mirror, same id | ERP «المخازن» |
| Store | OMS | ERP `StoreMirror`, read-only | OMS general admin «المتاجر» |
| Store↔warehouse link + priority | ERP | pushed to OMS `store_warehouse_links` | ERP «ربط المتاجر بالمخازن» |
| Wallet | ERP (owner decision 9/12 15:27) | OMS `erp_wallets` mirror: only the wallets linked to each store | ERP «المحافظ» |
| Wallet movement | ERP | OMS shows a store's own movements through a read door, never a copy of the ledger | — |
| Stock item, material, variant identity, batch, cost | ERP | OMS `Product.erpItemId`, `ProductVariant.erpVariantId` | ERP |
| Product listing (name shown to customers, price, offers, images, variant options) | OMS | ERP `ProductLink` | OMS «المنتجات» |
| Quantity متاح / محجوز / مشحون per warehouse | OMS counter | ERP mirrors and reconciles nightly | written by events only |
| Courier company, fees per governorate, store accounts | OMS | ERP receives courier code and name for receivables | OMS general admin «شركات الشحن» |
| Statement, receipts, matching verdicts | OMS | ERP posts the money | OMS «التحصيل» «المطابقة» |
| Expense types, split rules | ERP | OMS mirror of the type list for the store expense form | ERP |
| Staff commission rules and accrual | OMS | ERP pays the payout as an expense | OMS |
| Partners, shares, draws | ERP | — | ERP |
| Campaign, ad account, attribution, daily spend pull | OMS (existing `pull-ad-spend` job and `/api/v1/ad-spend`) | ERP approves spend and books it | approval in ERP |
| Exchange rates | ERP | OMS keeps its own rate table only for order display until removed in the last phase | ERP |
| Materials, units, suppliers, recipes, assembly orders | ERP — **one model, the ERP's** (owner, 9/12 16:56; §4.0) | Workspace «مخزون التصنيع» becomes like it: it shows the ERP's stock in the ERP's words through `erp-workspace.v1`, and its old ledger takes no more writes | ERP |
| A request for office money and its approvers | Workspace («طلب مصروف», «تحويل بين الصناديق») | the ERP receives the approved request as a draft and is the only place the money moves | Workspace «الطلبات» |
| «بيرجع إمتى» for a product that ran out | ERP (an open purchase or assembly order) | the OMS keeps the date per product and answers it on its products door when asked | — |

### 1.2 Stack of the ERP

Same family as the OMS and Zaki Command, so the UI kit and the habits carry over: Next.js App Router, TypeScript strict, Prisma, PostgreSQL, zod, Vitest, Playwright smoke tests, Tailwind on CSS-variable tokens, PWA, Dockerfile for Coolify. Use the same major versions as the OMS `package.json` on the day the repo is created; read `node_modules/next/dist/docs/` before writing routes (the OMS and Command `AGENTS.md` both warn that this Next.js differs from training data).

- UI kit: copy `packages/zaki-ui` from the OMS (tokens, components, shell, icons, fonts) as a vendored package with its `VERSION`; themes from `src/lib/system-themes.ts` (14 original themes already exist: `ops day calm cyber islamic-epic islamic-calm space sea city90 neon-coast layl epic lux clean`). No third-party character or brand artwork in any theme.
- Bootstrap env only: `DATABASE_URL`, `ENCRYPTION_KEY`, `BOOTSTRAP_TOKEN`. Every other key, token and link is typed in the ERP's own settings screens and stored sealed (AES-256-GCM), write-only, last four characters shown — the pattern of OMS `src/lib/integration-settings.ts` and Command's `Secret`.
- Git rules, copied from the OMS `AGENTS.md`: branch + PR only, never push to `main`, one agent per branch, CI green before merge, a merge is not a deploy (the owner presses «Redeploy»), never accept a database reset, migrations additive and hand-written with a `rollback.sql`, DEFINITION OF DONE at the top of every PR.

### 1.3 The order of building (owner, 9/12 16:56)

The ERP is built first and proved by itself; every change to a live site comes last.

1. **The ERP itself** (build steps S00–S19). Written in its own repository and proved on `erp-test`. No branch, door, table or setting of a live site is touched. Where the ERP needs the order system, it speaks the contract to a stand-in built from the contract's own examples (`tools/fake-oms`, test tooling only), and the same for Workspace. The contracts of §10 are therefore written **first**, in the ERP repository, marked PROPOSED; a contract's owner adopts it later, in its own step, and validates its live handlers against the same schemas.
2. **The gate** (S20). The owner tries his own examples on `erp-test` and writes «الإدارة العامة شغّالة».
3. **The live sites, last** (S21–S38). The order system first — read doors, the counter behind its switch, the money events behind theirs — then «مركز القيادة», «مدير المهمات», the two replies systems and تيم ذكي by their own prompts, then the migration and launch day. «مخزون التصنيع» in تيم ذكي starts showing the ERP's model on launch day.

A live site that is not yet changed loses nothing by waiting: every one of its changes is additive or behind a switch that is off, and none is needed for the ERP to be proved.

---

## 2. Vocabulary (the words on the screens)

| Arabic | Meaning | Where it lives |
|---|---|---|
| الكل | متاح + محجوز + مشحون | OMS counter, ERP mirror |
| متاح | units a store may promise now | OMS counter `available` |
| محجوز | units held by confirmed orders not yet off the shelf | `reserved` |
| مشحون | units that left the shelf for a customer and are neither delivered nor received back | `shipped` |
| دفعة | one purchase, one assembly output, one transfer arrival or one opening count, with its own count and unit cost | ERP `Batch` |
| قيد التجميع | an assembly order that is open | ERP `AssemblyOrder.status = OPEN` |
| مكوّن | a material or accessory used in assembly (عبوة، غطا، ستيكر، كرتونة…); one list | ERP `Item.kind = MATERIAL` |
| بيستعمل لـ | the products a component can serve, many-to-many; a suggestion, never a lock | ERP `ComponentUse` |
| إتلاف | goods written off, as خسارة or as معوَّض | ERP `DamageOrder` |
| رأس المال | wallets + finished goods + materials + work in progress + goods between our warehouses + receivables | ERP §7 |
| مستحق على شركة الشحن | a matched statement not yet approved | ERP `Receivable` |
| كيف انحسب؟ | the formula and the source rows of a number | every figure |

Replaced word: «على الرف» → «الكل» everywhere (19 non-test files in the OMS carry it today).

---

## 3. Stock — the counter protocol

### 3.1 Why a counter in the OMS and batches in the ERP

The owner's rule: confirming an order moves units from متاح to محجوز **inside the same transaction as the confirmation**. A transaction cannot span two databases, so the quantity that confirmation reads and writes must live in the OMS database. Cost, batches and FIFO need none of that speed and live in the ERP. The two are tied by events and checked every night.

### 3.2 OMS tables (additive)

```prisma
model StockCounter {            // @@map("stock_counters")
  id          String  @id @default(uuid())
  companyId   String
  warehouseId String             // mirror of an ERP warehouse, same id
  itemKey     String             // ERP Item.id
  variantKey  String  @default("") // ERP ItemVariant.id, "" for an item without variants
  available   Int     @default(0)  // may be negative only when the country allows negative stock
  reserved    Int     @default(0)  // CHECK >= 0
  shipped     Int     @default(0)  // CHECK >= 0
  updatedAt   DateTime @updatedAt
  @@unique([companyId, warehouseId, itemKey, variantKey])
}
model StockCounterEvent {       // @@map("stock_counter_events") — append-only
  seq            BigInt  @id @default(autoincrement())
  companyId      String
  warehouseId    String
  itemKey        String
  variantKey     String  @default("")
  op             String  // RECEIPT ISSUE CORRECT RESERVE RELEASE SHIP UNSHIP DELIVER RETURN_SOUND RETURN_LOST
  qty            Int     // > 0, except CORRECT which is signed
  availableAfter Int
  reservedAfter  Int
  shippedAfter   Int
  orderId        String?
  orderItemId    String?
  source         String  // OMS | ERP
  key            String  @unique // idempotency key
  createdAt      DateTime @default(now())
}
model StoreWarehouseLink {      // @@map("store_warehouse_links") — written only by the ERP door
  storeId String; warehouseId String; priority Int; isActive Boolean @default(true)
  @@id([storeId, warehouseId])
}
// new nullable columns: Product.erpItemId, ProductVariant.erpVariantId, OrderItem.reservedWarehouseId, OrderAddOn.reservedWarehouseId
```

Sellable goods are whole pieces, so the counter is `Int`. Materials measured in مل or غرام never reach the OMS.

### 3.3 Operations

One function writes counters: `src/lib/stock-counter.ts › applyCounterOp(tx, op)`. It locks the counter rows it touches in key order (`SELECT … FOR UPDATE`, sorted by `warehouseId, itemKey, variantKey`, the pattern of `reservation.lockProductsStock`), writes one `StockCounterEvent` per row and, in the same transaction, one `erp_outbox` row for every OMS-origin op.

| op | Origin | Effect | Refused when |
|---|---|---|---|
| RECEIPT | ERP: purchase, assembly output, transfer arrival, opening | `available += q` | never |
| ISSUE | ERP: transfer out, damage, pull of a sellable item into assembly | `available −= q` | `available < q` → 409 `NOT_ENOUGH_AVAILABLE` with the current figure; the ERP document stays «بانتظار العدّاد» |
| CORRECT | ERP: approved count | `available += diff` (signed) | negative diff larger than `available` → 409 |
| RESERVE | OMS: confirmation, line edit, add-on | `available −= q; reserved += q` | `available < q` and the country does not allow negative stock |
| RELEASE | OMS: cancel, reject, unconfirm, line removed | `reserved −= q; available += q` | — |
| SHIP | OMS: the order goes off the shelf (waybill printed or shipped — the existing `order-state.offTheShelfWhere`, the owner's ruling of 29/11) | `reserved −= q; shipped += q` | — |
| UNSHIP | OMS: the order leaves the trolley while still in the building | `shipped −= q; reserved += q` | — |
| DELIVER | OMS: delivered or partially delivered pieces | `shipped −= q` (falls back to `reserved`, then `available` with a review mark, for a parcel that never got a waybill) | — |
| RETURN_SOUND | OMS returns desk, counted and sound, into the receiving warehouse | `shipped −= q` on the source row; `available += q` on the receiving row | — |
| RETURN_LOST | OMS returns desk, damaged or missing | `shipped −= q` | — |

Invariant, checked by a database CHECK and a test: `الكل = available + reserved + shipped`, and the sum of all events of a row reproduces the row.

Moving a reservation to another warehouse (the shipper picks a different warehouse on «إنشاء شحنة») is RELEASE on the old row and RESERVE on the new one in one transaction.

### 3.4 Which warehouse a confirmation reserves from

Inputs: the store's active `StoreWarehouseLink` rows ordered by `priority` (1 first), restricted to warehouses of the store's country.

1. Take the first warehouse where **every** line of the order (and its add-ons) has `available ≥ need`.
2. Else, per line, the first warehouse with enough.
3. Else exactly what `reserveOrderLines` does today on a shortage, on the priority-1 warehouse: recorded and flagged when the country allows negative stock, blocked otherwise. `allow_negative_stock` stays a per-country setting enforced at shipment creation, as the architecture guard requires.

The chosen warehouse is written on `OrderItem.reservedWarehouseId`. `Order.sourceWarehouseId` keeps its meaning (stamped when the order joins a shipping batch); the warehouse picker on «إنشاء شحنة» now defaults to the reserved warehouse. A store marked `isTest` never touches a counter: test products have no stock.

This is the live answer to «which warehouse supplies a store linked to two»: priority order at confirmation, and the person creating the shipment may still change it (the owner's decision 3 of the warehouse plan, already live).

### 3.5 ERP side of the same events

The ERP keeps, per warehouse × item × variant, `onHand` (the sum of its batches) and its shipped lots.

| Event from the OMS | ERP effect |
|---|---|
| `stock.reserved`, `stock.released` | mirror numbers only (for «محجوز» and reconciliation); no cost |
| `stock.shipped` | FIFO: take the oldest batches of that warehouse/item/variant, write one `ShipLot` per batch touched, journal `SHIPPED_OUT ← STOCK_FINISHED` at the lots' cost. Goods leave capital |
| `stock.unshipped` | reverse those lots |
| `stock.delivered` | lots → DELIVERED; journal `COGS ← SHIPPED_OUT` (used by per-product profit, not by cash profit) |
| `stock.return_received` sound | lots go back to their batches at their own cost (a batch closed at zero reopens). Into another warehouse: a new batch there, kind RETURN, same unit cost and the same `fifoAt` |
| `stock.return_received` damaged or missing | a `DamageOrder` is opened automatically, PENDING, target = those lots; the approver chooses خسارة or معوَّض على شركة الشحن |

If a `stock.shipped` arrives and the ERP has fewer units than shipped (negative stock was allowed, or drift), the ERP allocates what exists and writes a `ShipLot` with `batchId = null, unitCostBase = null` for the rest («بانتظار دفعة»). The next receipt of that item in that warehouse fills it at its own cost. The dashboard shows the count of such lots until it is zero.

### 3.6 ERP → OMS

Receipts and corrections that add units are posted in the ERP first and sent to the OMS afterwards (the OMS sees less than reality for a second, never more).
Documents that take sellable units away (transfer out, damage, count shortage, a sellable item pulled into assembly) are two-step: the ERP sends ISSUE with the document's idempotency key; only on `200` does it post its own document. On `409` the user sees «المتاح بالمتجر {n} فقط — في {m} محجوزة لطلبات مأكدة». On no answer the document waits as «بانتظار العدّاد» and is resent by the outbox. A crash between the two steps heals itself: the same key gets the same stored answer on the retry, and the ERP then posts.

### 3.7 Nightly reconciliation

Job `reconcile-stock` (ERP, 03:30 store time, and on demand): reads `GET /api/v1/erp/counters` and compares, per warehouse × item × variant:

```
ERP.onHand            ==  OMS.available + OMS.reserved
ERP.openShipLots      ==  OMS.shipped
ERP.mirroredReserved  ==  OMS.reserved
```

Any difference writes a `ReconDiff` row, raises an alert on the ERP dashboard, opens a Workspace task for the warehouse keeper (§10.6) and, when a Telegram gateway is linked, a notice with a deep link only. Rows that still have an ERP op waiting in the outbox are listed as «بانتظار الإرسال», not as differences. Nothing is auto-corrected: a difference is closed by a count sheet or by a written explanation.

---

## 4. Batches, FIFO and assembly

### 4.0 One model: the ERP's (owner, 9/12 16:56)

Materials, units, suppliers, lots, recipes, production orders and counts already work in Zaki Workspace as «مخزون التصنيع» (`01-analysis.md` §2 and §9). The owner's ruling: there is **one model** for stock and production, the ERP's, with the ERP's words, and «مخزون التصنيع» in تيم ذكي becomes like it. Three things follow.

**1. The ERP's model is this document** (§3–§8). It is not bent toward what Workspace built. Where the two differ, the ERP's wins:

| | Workspace «مخزون التصنيع» today | The one model (the ERP's) |
|---|---|---|
| Where goods are | a manufacturing space | a warehouse, under a country |
| What a batch is worth | the item's weighted average | its own price; the oldest leaves first (`06-open-decisions.md` §a: if the owner rules for the average, it is ruled once, here, and both systems show it) |
| What a cost is | a price typed on the lot | cost lines, each paid from a wallet, each with its optional commission |
| The order's steps | مسودة · انصرفت المواد · منتهي · ملغى · ارتجعت المواد | قيد التجميع · خلص · ملغي; materials are pulled at any time and a pull can be returned |
| Colours and sizes, damage with outcomes, goods on the road, the counter | not there | §4.4, §4.6, §4.7, §3 |

**2. The words are the ERP's**, on every screen of both systems:

| Workspace says today | The one word |
|---|---|
| مخزون التصنيع | المخزون (المواد) |
| أمر تصنيع · أوامر التصنيع | أمر تجميع · أوامر التجميع |
| صرف المواد · المصروف | اسحب مواد · المواد المسحوبة |
| إنهاء الأمر · سجّل الناتج | جاهز |
| انصرفت المواد (الحالة) | قيد التجميع |
| منتهي | خلص |
| إرجاع المواد | رجّع المواد |
| المتوسط المرجّح | not shown (each batch shows its own price) |
| استلام دفعة · بدون سعر · جرد · وصفة · الموردين · الهالك · مواد قرّبت تخلص | the same words; they are the ERP's too |

**3. What Workspace already built well is reused, not written again** (the owner's order of 16:04): the tested code is the starting point of the steps named in `03-build-plan.md` «What is ported, not rebuilt», and these behaviours are part of the ERP's model:

- **An append-only ledger.** The balance is the sum of the movements; a mistake is a reversing movement; database triggers refuse an UPDATE or a plain DELETE of a batch's receipt, a movement, a recipe version or a frozen cost row.
- **Exact arithmetic.** Quantities and unit conversions are exact (1 كرتونة = 24 علبة is the pair 24 / 1), a value is rounded once, and a split is closed by the largest remainder so the parts add up to the total (`zaki-workspace › src/lib/manufacturing/costing.ts`: `frac`, `fracRound`, `planFifo`, `largestRemainder`, `finishedLotCost`). The ERP's `split` is that function.
- **Proof.** A receipt carries a photo or a written reason for having none.
- **«استلام بدون سعر».** A batch may arrive before its price is known. It is flagged, it is outside every cost figure, and whatever used it shows «كلفة ناقصة» until its price is written **once**. A wrong price is corrected by a numbered row with a reason, and an order already finished keeps the cost it was frozen with. This is the one case where a later price reaches units already used; any other later cost follows §4.2 and is spread over the units left.
- **Recipes are versions written once.** A change is a new version; an order keeps the version it was opened with.
- **A count changes nothing until a second person approves it.**
- **Cost is a key.** Unit cost, value and any average are cut on the server for a person without `costs.view`.

**How «مخزون التصنيع» becomes like it** (last, after the ERP works: §1.3). Its data is imported once into the ERP (`05-migration-golive.md` §2). From launch day its screens in تيم ذكي read the ERP through `erp-workspace.v1` (§10.6) and draw what the ERP answers, in the ERP's words: no second ledger, no second arithmetic, nothing computed in تيم ذكي. Every action opens the matching ERP screen. The old ledger takes no more writes and stays readable as «السجل القديم».

### 4.1 Batch

Every entry of goods is a batch: a purchase, an assembly output, a transfer arrival, a return into another warehouse, an opening count. A batch has `qtyIn`, `qtyOnHand`, `valueBase` (the remaining value, the single truth of its cost) and `fifoAt` (its age; a transfer or a return keeps the original `fifoAt`, so moving goods never makes them «new»).

```
unit cost of a batch now = valueBase ÷ qtyOnHand          (6 decimals, base currency)
```

1,200 droppers at 0.14 and the next 1,200 at 0.12 are two batches and never blend.

### 4.2 Cost lines

`BatchCostLine`: a free label picked from the cost-type list (seeded: مواد خام، تصنيع، تغليف، عبوات، ستيكر، كراتين، شحن، توصيل، جمرك، نقل داخلي، أخرى — the owner adds more inline), amount, currency, the day's rate, the wallet it was paid from, optional commission. The commission follows its item: a commission on a batch cost line is part of the batch's cost.

- Added before the batch is OPEN (purchase form, or while «قيد التجميع»): spread over all units.
- Added later to an existing batch: `valueBase += amount + commission`, spread over the units **left**; units already shipped keep the cost they left with. Refused when `qtyOnHand = 0` («ما ضل قطع بهالدفعة — سجّلها مصروف»).

### 4.3 FIFO

Consumption (ship, pull into assembly, transfer out, damage of «part of stock» with no batch named) takes the batch with the smallest `(fifoAt, receivedAt, id)` that holds the item/variant in that warehouse. One pure function, `src/core/stock/fifo.ts › allocate(batches, qty)`, returns the lots; every caller uses it.

### 4.4 Variants

A batch of an item with variants has one `BatchVariantQty` row per variant. `Σ variant qty = batch qty` is checked at save and by a database trigger-free guard in the posting function; a mismatch blocks the save with «المجموع {x} والدفعة {y} — الفرق {d}» (the owner's example: أحمر 4 + أخضر 3 + أصفر 3 = 10).

### 4.5 Assembly order — amended by the owner, 10/12 («طلب التجميع أهم شي»)

The owner's ruling of 10/12 replaces the earlier text of this section. In short: components are **one list**, each with a many-to-many reference «بيستعمل لـ» to the products it can serve; the order starts from the **product**, shows its components with stock and FIFO price, he **ticks and types** what to pull; a **recipe is optional**; and the recipe itself is built by **drag & drop**.

**Components.** Materials and accessories (عبوة، غطا، ستيكر، كرتونة…) are one list: `Item.kind = MATERIAL`; «مادة» or «إكسسوار» is only a `Category` of it. Each carries a reference `ComponentUse(materialItemId, productItemId)` — «بيستعمل لـ», many-to-many (example: عبوة 10 مل → كمأة ✓ طنين ✓; the same عبوة serves both). It is edited on the component's card (a checklist of products) and inline in the assembly screen (step 2 of the flow below), through `CreatableSelect`-style pickers; no code names a product or a component. A reference **only suggests**: it never blocks pulling an unreferenced component.

**The flow.** One screen, one main button at a time (`04-ui.md` §5 «أمر تجميع جديد»):

1. **Pick the product.** «أمر تجميع جديد» opens the product picker: the same عجلة · شبكة · قائمة switch and the same cards as the stock screen (`ProductPicker`, single choice). Then the warehouse (the person's last one, or the only one). Nothing is saved yet: the order is created at the first «اسحب» or the first «أضف كلفة»; leaving before that saves nothing.
2. **The components of that product.** The screen lists every component referenced to the product (`ComponentUse`). Each line shows: the **available quantity in the chosen warehouse**; the **FIFO batch it will come from** (its date or number) and its **unit price** (price only with `costs.view`; the server omits it otherwise). A quantity larger than the first batch says «+ دفعة تانية» and the second batch's price in its tap sheet. A button **«كل المكوّنات»** shows the rest of the list, so he can pick anything not referenced; on such a line a plain action «اربطه بـ{المنتج}» adds the reference.
3. **Tick and type.** He ticks the components he wants and types a quantity for each (fractions allowed, in the component's unit). A quantity above what is available is red and blocks «اسحب» with the sentence «المتاح {x} بس».
4. **«اسحب».** FIFO lots of each ticked component → one `AssemblyPull` per lot, grouped by `pullNo`; journal `WIP ← STOCK_MATERIALS`. For a sellable item the ISSUE to the OMS counter goes first (§3.6). **He may pull again later** (the list opens again, with what is left) **and «رجّع»** a pull — the whole pull, or one of its lines — a reversing row that restores the same lots (`reversalOfId`).
5. **«أضف كلفة»** at any time: a cost line from a wallet (type from the cost list, amount, currency, wallet) with an optional commission; journal `WIP ← WALLET`.
6. **«جاهز».** He **types the pieces made** (for an item with variants the split must sum to it: «المجموع {x} والدفعة {y} — الفرق {d}»); a recipe, if there is one, offers its figure as a tap-to-fill hint, never as a default. The output batch leaves IN_ASSEMBLY: journal `STOCK_FINISHED ← WIP` for the whole WIP value, **unit cost = WIP value ÷ pieces made**; the ERP sends RECEIPT to the OMS counter. `finish(0)` is refused.
7. **The recipe is optional.** If the product has a default recipe, step 2 shows a field «كم قطعة؟» and its quantities **pre-fill and pre-tick** step 3 (`qtyPerUnit × pieces`); the order keeps the recipe version it was opened with. **Without a recipe nothing is pre-filled or pre-ticked.** After «جاهز» on a product with no recipe the screen offers **«احفظها وصفة»** once: it writes recipe version 1 from what was pulled net of what was returned, per piece made (`pulled ÷ pieces`), and opens the recipe builder to adjust it; «مش هلّق» ends the offer for that order.
8. Materials pulled but not used are either returned before «جاهز» or stay in the cost of the units made. Waste the owner wants to see is written as إتلاف on the WIP (target «مكوّن داخل دفعة»).

**The recipe builder is drag & drop** (owner, 10/12). On the product's card the recipe is two areas: the product (the drop area, with its lines) and the list of components under it. He **drags a component onto the product**; a line appears with a quantity field already focused, and he types the quantity **per piece** (fractions like `1/50` allowed; unit shown). He **reorders by dragging a line** within the product and **removes by dragging it out** (to the list, or onto a «شيلها» zone that appears while dragging). It is real drag & drop that works **by touch on the phone** (a short press starts the drag; a swipe still scrolls) and by mouse; there are **no arrow buttons**. A keyboard path exists for accessibility without drawing buttons (focus a line, Space to lift, the arrow keys to move, Space to drop). Dropping a component that is not referenced to the product also adds the reference (shown as a quiet line «انربط بالمنتج»; he can undo). Saving writes a new recipe version (written once); the component list is the same one as the assembly screen's.

Assembly never changes capital: every step moves value between `STOCK_MATERIALS`, `WALLET`, `WIP` and `STOCK_FINISHED`.

Data added by this amendment (§8): `ComponentUse`; `AssemblyPull.pullNo`; `AssemblyOrder.recipeVersionId` stays optional; `Recipe.isDefault` stays optional per product. Permissions are unchanged (`assembly.open`, `assembly.pull`, `assembly.finish`, `costs.view`, `items.manage` for the references).

Product sourcing (`Item.sourcing`): `IN_HOUSE` «تصنيع عنا» (recipe + assembly) · `FACTORY` «تصنيع كامل بالمصنع» (received ready from a factory as a purchase batch whose supplier is of kind FACTORY) · `READY` «جاهز» (bought ready) · `MIXED` (both doors open).

### 4.6 Transfer between warehouses

DRAFT → (ISSUE accepted by the OMS for sellable lines) → SENT → RECEIVED or RECEIVED_WITH_DIFFERENCE. Journal: send `TRANSIT ← STOCK`; each transfer cost `TRANSIT ← WALLET` (+ commission); receive `STOCK ← TRANSIT`, `unit cost in = (value out × received ÷ sent + costs) ÷ received`. A shortfall at receipt opens a `DamageOrder` for the missing units, PENDING. Goods on the road between our own warehouses stay inside capital («بالطريق بين المخازن»). The cost lands only on the moved units.

### 4.7 Damage «إتلاف»

| Target | What is reduced |
|---|---|
| مادة | FIFO lots of a material (or a named batch) |
| دفعة كاملة | the whole remaining batch |
| جزء من دفعة | `qty` units of one batch |
| مكوّن داخل دفعة | one material inside an assembled batch or an open assembly, for `qty` units (only the cartons, only the stickers) |

Component damage on a finished batch: the batch keeps its units; its `valueBase` drops by `qty × (component value ÷ units produced)`; the `qty` units are moved out of متاح into a rework assembly order (ISSUE to the OMS, then an `AssemblyOrder` of kind REWORK holding them) until the owner pulls replacement components and presses «جاهز», which returns them with the new component's cost.

Outcome: `LOSS` — journal `LOSS_DAMAGE ← STOCK`, capital goes down, profit shows it as waste. `COMPENSATED` — journal `RECEIVABLE_COMPENSATION ← STOCK` against a courier or a supplier, capital does not change; when the money arrives `WALLET ← RECEIVABLE_COMPENSATION`.

The same document carries the other ways goods leave without a sale, so the seven reasons of the OMS's live «إخراج بضاعة» keep working (تالف · منتهي · عيّنات وهدايا · مرتجع للمورّد · بيع برّا النظام · سحب شريك · أخرى): `EXPENSE` for عيّنات وهدايا (`EXPENSE` «عيّنات وهدايا» ← STOCK) · `COMPENSATED` against the supplier for مرتجع للمورّد · `SOLD_OUTSIDE` for بيع برّا النظام (`COGS ← STOCK` and `WALLET ← INCOME_OTHER` for the amount received) · `PARTNER` for سحب شريك (`EQUITY_PARTNER ← STOCK` at cost, a draw in kind that counts in his statement). On the screen the first question is still «شو صار بالبضاعة؟».
Two hands: the person who requested cannot approve (`decidedById ≠ requestedById`, checked in the posting function and by a test).

### 4.8 Count «جرد»

Ported from the OMS design (`stock-counts.ts`): a sheet for one warehouse, counted blind (the counter is never shown the expected figure), submitted, approved by a second person. Approval writes CORRECT to the OMS counter for sellable items and adjusts batches: a shortage is an إتلاف (LOSS by default), a surplus enters as a batch of kind ADJUSTMENT at the item's last unit cost.

---

## 5. Money

### 5.1 One ledger

Every document posts one balanced `JournalEntry` through one function, `src/core/ledger/post.ts › post(tx, entry)`. It refuses an entry whose lines do not sum to zero in base currency, and it is idempotent on `idempotencyKey`. Nothing is edited or deleted: a correction is a reversing entry that points at the original (the OMS rule for wallet movements, kept).

Accounts (strings, not a user-facing chart):

| Account | In capital | Dimensions |
|---|---|---|
| `WALLET` | yes | walletId, countryId, storeId |
| `STOCK_MATERIALS` | yes | warehouseId, itemId, batchId |
| `STOCK_FINISHED` | yes | warehouseId, itemId, batchId |
| `WIP` | yes | warehouseId, assemblyOrderId |
| `TRANSIT` | yes | transferId |
| `RECEIVABLE_COURIER` | yes | storeId, courierRef, statementId |
| `RECEIVABLE_COMPENSATION` | yes | debtorKind, debtorRef |
| `SHIPPED_OUT` | no | orderId, itemId |
| `INCOME_SALES` | — | storeId, countryId, itemId |
| `INCOME_OTHER` | — | — |
| `COGS` | — | storeId, itemId |
| `EXPENSE` | — | expenseTypeId, level, countryId, warehouseId, storeId, itemId, campaignRef |
| `LOSS_DAMAGE` | — | warehouseId, itemId |
| `FX_DIFF` | — | walletId |
| `EQUITY_OPENING` | — | — |
| `EQUITY_PARTNER` | — | partnerId |

A wallet's balance is the sum of its `WALLET` lines in its own currency. There is no second number to drift.

### 5.2 Currency, rate, commission

Every money line stores: `amount` in its own currency, `currencyCode`, `rate` to the base currency on `occurredOn`, `amountBase`. The base currency is a setting («عملة الأساس», default USD). Rates come from `ExchangeRate(date, currency)`: AUTO (fetched daily) or MANUAL (typed by the owner), frozen on the row when it is written — a later rate never rewrites a posted line (the OMS rule of `exchange-rates-core.ts`, kept).

Any item may carry a commission: `commissionAmount`, in the wallet's currency, posted in the same entry. The commission follows its item: capitalised with a batch or transfer cost; an expense of the same type with an expense; type «عمولات تحويل» on a wallet transfer; type «عمولة شحن إعلانات» on an ad top-up.

Types: money `Decimal(18,3)`, unit cost and base amounts `Decimal(18,6)`, rates `Decimal(24,12)`, quantities `Decimal(18,3)`. Arithmetic uses `Prisma.Decimal` only; rounding is half away from zero to the currency's minor unit; whatever rounding leaves over is added to the largest part so that parts always sum to the whole. A guard test fails the build when `parseFloat`, `Number(` or `toFixed(` appears under `src/core/`.

### 5.3 Wallets (owner decision 9/12 15:27)

- A wallet is created once, in the ERP: name, currency, kind (`CASH BANK EWALLET CRYPTO AD_ACCOUNT`), home country, and links to one or several stores (`WalletStoreLink`). Example: «بنك أردني» in Jordan linked to «صحة بلس الأردن» and «المبارك».
- Every movement lands on that one wallet and carries tags: `countryId`, `storeId`, and where relevant `warehouseId`, `itemId`. A Jordan wallet paying a Syria ad is a movement on the Jordan wallet tagged Syria.
- The ERP shows the real balance with filters الكل / بلد / متجر. A filtered figure is «حركة المتجر على هالمحفظة», never called a balance of its own.
- The OMS receives the wallets linked to each store in real time (`PUT /api/v1/erp/mirror`), offers them in its two money forms (store expense, statement receipt), and reads the store's own movements through `GET {erp}/api/v1/store-movements`. It holds no balance and no ledger.
- Daily closing is done once per real wallet: book balance against counted balance, a written explanation for any difference, approval by a second person.
- Transfers between wallets: a number (`T-000123`), amount out, amount in, the rate that ties them, optional commission.

### 5.4 Posting table

| Document | Debit ← Credit |
|---|---|
| Opening balance of a wallet / of stock | `WALLET` or `STOCK_*` ← `EQUITY_OPENING` |
| Purchase batch, each cost line (+ commission) | `STOCK_*` ← `WALLET` |
| Assembly pull | `WIP` ← `STOCK_MATERIALS` |
| Assembly cost line | `WIP` ← `WALLET` |
| Assembly «جاهز» | `STOCK_FINISHED` ← `WIP` |
| Cost added to an existing batch | `STOCK_*` ← `WALLET` |
| Transfer send / cost / receive | `TRANSIT` ← `STOCK_*` · `TRANSIT` ← `WALLET` · `STOCK_*` ← `TRANSIT` |
| Ship to a customer | `SHIPPED_OUT` ← `STOCK_FINISHED` |
| Delivered | `COGS` ← `SHIPPED_OUT` |
| Return received sound | `STOCK_FINISHED` ← `SHIPPED_OUT` |
| Damage, loss | `LOSS_DAMAGE` ← `STOCK_*` or `SHIPPED_OUT` or `WIP` |
| Damage, compensated | `RECEIVABLE_COMPENSATION` ← the same |
| Statement matched | `RECEIVABLE_COURIER` ← `INCOME_SALES` (net of the courier fee, split per item by pieces) |
| Statement approved, each receipt | `WALLET` ← `RECEIVABLE_COURIER` |
| Gap between receipts and statement, explained as a loss | `EXPENSE` «فرق تحصيل» ← `RECEIVABLE_COURIER` |
| Expense (+ commission) | `EXPENSE` ← `WALLET` |
| Wallet transfer | `WALLET` (to) ← `WALLET` (from); commission `EXPENSE` ← `WALLET`; rounding between the two base amounts → `FX_DIFF` |
| Ad top-up | `WALLET` (ad account) ← `WALLET`; commission `EXPENSE` «عمولة شحن إعلانات» ← `WALLET` |
| Ad spend approved | `EXPENSE` «إعلانات» (item, country, store, campaign) ← `WALLET` (ad account) |
| Partner draw / injection | `EQUITY_PARTNER` ← `WALLET` / `WALLET` ← `EQUITY_PARTNER` |
| Staff payout requested by the OMS | `EXPENSE` «رواتب» or «عمولات موظفين» ← `WALLET` |

### 5.5 Statement money

Matching stays in the OMS and is separate from profit: it only follows up the courier. The ERP receives two facts:

1. `statement.matched` — every line of the statement has a verdict. The ERP posts the receivable «مستحق على شركة الشحن» and the income per item.
2. `statement.approved` — receipts cover the statement (or the gap carries a written reason). The ERP posts each receipt into the wallet the OMS user picked and clears the receivable.

Split of one order's money across its products, by pieces:

```
net(order)        = collected(order) − courierFee(order)
share(line)       = net × deliveredPieces(line) ÷ Σ deliveredPieces(order)
```
rounded to the currency's minor unit, remainder on the line with the most pieces (ties: first line). Example: collected 30, fee 3, A × 2 and B × 1 → A 18, B 9.

Later corrections («استلام جزئي» after approval, «صلّح الطلب» of PR #684) arrive as `statement.order_corrected` with the new figures; the ERP posts the difference as its own entry and never rewrites the first.

Which moment posts the money is an open decision (06 §f); the events above serve both answers.

### 5.6 Expenses and the four layers

An expense has a type (added inline), an amount, a currency, a wallet, an optional commission, a level and a split method.

Levels: `GENERAL` (كل البلدان) → `COUNTRY` → `WAREHOUSE` → `STORE`. Split methods, chosen per item with a default per type: `EQUAL` بالتساوي · `BY_ORDERS` حسب عدد الطلبات · `BY_SALES` حسب المبيعات · `PERCENT` نسبة يكتبها المالك.

The cascade (pure function `src/core/expenses/allocate.ts`):

```
GENERAL item  → its countries
COUNTRY total → its warehouses (a country with no warehouse → its stores directly)
WAREHOUSE total → the stores linked to it
STORE total   → its products (BY_SALES by default; an ad expense is already per product)
```
For BY_ORDERS / BY_SALES the basis is the child's delivered orders / delivered net sales in the expense's month. Each share is rounded to two decimals of the base currency and whatever rounding leaves over (plus or minus) goes to the child with the largest weight, the first in sort order on a tie (`money/split.ts`). The owner's example is a test, with الأردن, مخزن 1 and متجر أ first in their lists: 100 → three countries 33.34 · 33.33 · 33.33; الأردن 33.34 + 60 = 93.34 → two warehouses 46.67 · 46.67; مخزن 1 46.67 + 40 = 86.67 → two stores 43.33 · 43.34; متجر أ 43.33 + 150 + 200 = 393.33 (his PDF shows one decimal: 33.3 · 93.3 · 46.7 · 86.7 · 43.3 · 393.3).

An expense is posted **once**, at its own level. The cascade is a derived table (`ExpenseAllocation`, rebuilt nightly and on change), so nothing is counted twice: profit of a node = its income − its own expenses − the shares that reach it from above. Layer expenses never enter a batch's unit cost; unit cost is what the batch's own cost lines say.

Sync: an expense typed in an OMS store emits `expense.recorded`; the ERP posts it at level STORE on the chosen wallet. Expenses created in the ERP are not sent to the OMS.

### 5.7 The one cost figure the OMS keeps

The confirmation centre's win-back offers refuse to sell under cost (`winback-offers.ts`: «a discounted offer is never sold under the cost of its pieces»), 34 OMS files read `Order.estimatedCostOfGoods`, and the published `oms-command.v1` requires `cogs`. All of them already read one function, `product-fixed-cost.ts › unitCostsOf`, which prefers the row in `product_fixed_costs`.

So the ERP becomes the **only writer** of `product_fixed_costs` (door `PUT /api/v1/erp/reference-costs`): one figure per product, the cost of the batch the next sale will draw from, in the store's currency. The OMS screen that types it («التكلفة الثابتة») is removed. Nothing in the confirmation centre changes. The OMS shows no cost and no profit screen; real cost of goods and profit are the ERP's. The owner's known unit costs are loaded at go-live (they are in the owner's copy of the plan, not in this public repository).

### 5.8 Ads

- Spend is pulled by the OMS as today (`pull-ad-spend`, `ad_spend_days`). The ERP reads the published door `GET /api/v1/ad-spend` with its own key (scope `ads.spend.read`) and the campaign registry (campaign → store, product) from `GET /api/v1/erp/registry`. Manual daily entry is the second door (ERP form, or the OMS bench's hand-written spend, which emits `ads.manual_spend`).
- Each day × campaign becomes an `AdSpendDay` row, PENDING. It counts nowhere until the owner approves («اعتمد الكل» or row by row). Approval posts the expense per product, country and store, paid from the ad account's wallet.
- An ad account is a wallet of kind `AD_ACCOUNT`. A top-up moves money from a real wallet into it, with the source wallet, the amount and an optional commission; the commission is an ad expense, spread over that account's approved spend of the month by amount.
- One ad account may pay for several countries: the tags come from each campaign, not from the account.
- A test product (`Item.isTest`, or any product of an `isTest` store) has no stock and no sales figures in any total; its approved ad spend is an expense like any other, type «إعلانات منتجات تجريبية».

### 5.9 Partners

`Partner(name, sharePercent)`; active shares total exactly 100.00. A draw is `EQUITY_PARTNER ← WALLET`. Entitlement = share × real profit since launch (§7); balance = entitlement − draws; a negative balance is shown as «مكسور عليه {amount}» — a debt, recorded, never blocked. The OMS partners card and statement move here.

---

## 6. Layers in the data

```
Company
 └─ Country (ERP)            expenses level COUNTRY · wallets' home · couriers (OMS)
     ├─ Warehouse (ERP)      place · keeper · batches · counts · expenses level WAREHOUSE
     └─ Store (OMS)          orders · its account with each courier · expenses level STORE
          └─ linked to 1..n warehouses with a priority (ERP → OMS)
 Stand-alone, linked to stores: Wallet (ERP) · Pixel (OMS, already global / country / store)
```

Syria and Jordan stay fully separate in the OMS, Pages and Replies (own conversion, token, WhatsApp, replies, orders, carts). The ERP is where they are added up.

---

## 7. Capital and profit

All in base currency; wallets and receivables in other currencies are converted at the rate of the day shown.

```
رأس المال = المحافظ + البضاعة الجاهزة + المواد والإكسسوارات + قيد التجميع + بالطريق بين المخازن + المستحقات
Capital   = Σ WALLET + Σ STOCK_FINISHED + Σ STOCK_MATERIALS + Σ WIP + Σ TRANSIT + Σ RECEIVABLE_*
```
Filters: الكل · بلد · مخزن (a wallet counts in its home country; a warehouse filter shows goods only).
Two lines are shown under it and are **not** added: «بضاعة مشحونة لسا ما رجعت مصاريها» (`SHIPPED_OUT` at cost) and «مسلَّم ولسا ما إجا كشفه» (expected net of delivered orders on no matched statement, from OMS facts).

```
ربح الكاش (المدة)   = Σ داخل − Σ طالع         (wallet lines of the period at each day's rate;
                                               transfers between wallets, ad top-ups, partner draws and injections excluded)
الربح الحقيقي (المدة) = ربح الكاش + (قيمة المخزون آخر المدة − قيمة المخزون أول المدة)
                       + (المستحقات آخر المدة − المستحقات أول المدة)
```
Stock value = finished + materials + WIP + transit. Period-start values come from `CapitalSnapshot` (written nightly). Goods bought and not sold are stock, not a loss. The receivables line is shown separately so the owner's two-term formula stays readable (06 §j).

Identity checked every night by job `ledger-integrity`: `Capital(t1) − Capital(t0) = real profit − partner draws + partner injections + FX_DIFF`. A failure is a red alert, not a rounding note.

Quality-gate example (a unit test, S09): four materials, 10 each at 0.1 → capital 4.000. Five finished units already in stock at 0.4 → capital 6.000. Open an assembly, pull 5 of each: materials 2.000 + WIP 2.000 + finished 2.000 = 6.000. «جاهز» 5 units: materials 2.000 + finished 4.000 = 6.000, ten units on hand, unit cost of the new batch 0.400.

Every figure on every screen carries «كيف انحسب؟»: the formula in words, the numbers substituted, and a link to the source rows (journal lines, batches, statement lines). The helper is one component, `Explain`, fed by the same function that computed the number.

---

## 8. ERP data model (Prisma sketch)

All tables carry `id String @id @default(uuid())`, `createdAt`, and where edited `updatedAt`. `@@map` to snake_case. Deletion is never offered: rows are stopped (`isActive`) or reversed.

```prisma
// ── registry ──
model Country        { code String; name String; currencyCode String; minorUnit Int; timezone String; isActive Boolean; @@unique([code]) }
model Warehouse      { countryId String; name String; place String?; keeperName String?; keeperUserId String?; isActive Boolean; @@unique([countryId, name]) }
model StoreMirror    { /* id = OMS store id */ name String; countryId String; currencyCode String; isTest Boolean; status String; lastSeenAt DateTime }
model StoreWarehouseLink { storeId String; warehouseId String; priority Int; isActive Boolean; @@unique([storeId, warehouseId]) }
model Unit           { name String @unique; baseUnitId String?; factor Decimal? @db.Decimal(18,6) } // لتر = 1000 مل
model ItemUnit       { itemId String; label String; num Int; den Int @default(1); archivedAt DateTime?; @@unique([itemId, label]) } // كرتونة = 24 علبة, exact (ported: Workspace MaterialUnit)
model Category       { name String; kind String /* MATERIAL PRODUCT BOTH */; @@unique([name, kind]) }
model Supplier       { name String @unique; kind String /* SUPPLIER FACTORY */; phone String?; countryId String?; note String?; isActive Boolean }
model CostType       { name String @unique; sortOrder Int; isActive Boolean }      // batch cost lines
model Item           { sku String @unique; name String; kind String /* MATERIAL PRODUCT */; sourcing String /* IN_HOUSE FACTORY READY MIXED */;
                       unitId String; categoryId String?; hasVariants Boolean; isTest Boolean; isActive Boolean }
model ItemVariant    { itemId String; label String; optionKey String; isActive Boolean; @@unique([itemId, optionKey]) }
model ProductLink    { itemId String; omsProductId String @unique; omsStoreId String; linkedBy String /* AUTO_SKU AUTO_NAME MANUAL */ }
model VariantLink    { itemVariantId String; omsVariantId String @unique }
model ComponentUse   { materialItemId String; productItemId String; @@unique([materialItemId, productItemId]) } // «بيستعمل لـ», many-to-many; a suggestion that orders the assembly screen, never a lock (amendment 10/12)
model Recipe         { itemId String; name String; isDefault Boolean; archivedAt DateTime? }
model RecipeVersion  { recipeId String; version Int; note String?; createdById String; createdAt DateTime; @@unique([recipeId, version]) } // written once; a change is a new version (ported)
model RecipeLine     { versionId String; materialItemId String; qtyPerUnit Decimal @db.Decimal(18,6); enteredQty Decimal @db.Decimal(18,6); enteredUnitLabel String; @@unique([versionId, materialItemId]) }

// ── stock ──
model Batch          { number String @unique; itemId String; warehouseId String; kind String /* PURCHASE ASSEMBLY OPENING TRANSFER_IN RETURN ADJUSTMENT */;
                       status String /* IN_ASSEMBLY OPEN CLOSED */; supplierId String?; receivedAt DateTime; fifoAt DateTime;
                       qtyIn Decimal @db.Decimal(18,3); qtyOnHand Decimal @db.Decimal(18,3); valueBase Decimal @db.Decimal(18,6);
                       sourceBatchId String?; assemblyOrderId String?; note String?;
                       costPending Boolean @default(false) /* «استلام بدون سعر» */; proofFileId String?; proofNote String?; @@index([warehouseId, itemId, fifoAt]) }
model BatchPriceCorrection { batchId String; seq Int; totalBase Decimal @db.Decimal(18,6); reason String; createdById String; createdAt DateTime; @@unique([batchId, seq]) } // written once (ported)
model BatchVariantQty{ batchId String; itemVariantId String; qtyIn Decimal @db.Decimal(18,3); qtyOnHand Decimal @db.Decimal(18,3); @@unique([batchId, itemVariantId]) }
model BatchCostLine  { batchId String; costTypeId String; amount Decimal @db.Decimal(18,3); currencyCode String; rate Decimal @db.Decimal(24,12);
                       amountBase Decimal @db.Decimal(18,6); walletId String?; commissionAmount Decimal? @db.Decimal(18,3); commissionBase Decimal? @db.Decimal(18,6);
                       appliesTo String /* ALL_UNITS REMAINING_UNITS */; journalEntryId String?; createdById String }
model BatchComponent { batchId String; materialItemId String; qty Decimal @db.Decimal(18,3); valueBase Decimal @db.Decimal(18,6); @@unique([batchId, materialItemId]) }
model StockMove      { seq BigInt @default(autoincrement()) @unique; at DateTime; warehouseId String; itemId String; itemVariantId String?; batchId String?;
                       type String; bucket String /* ON_HAND SHIPPED TRANSIT WIP */; qty Decimal @db.Decimal(18,3); valueBase Decimal @db.Decimal(18,6);
                       docType String; docId String; orderRef String?; key String @unique; createdById String? }
model ShipLot        { omsOrderId String; omsOrderItemId String; itemId String; itemVariantId String?; warehouseId String; batchId String?;
                       qty Decimal @db.Decimal(18,3); unitCostBase Decimal? @db.Decimal(18,6); state String /* SHIPPED DELIVERED RETURNED LOST */; @@index([omsOrderId]) }
model CounterMirror  { warehouseId String; itemId String; itemVariantId String @default(""); reserved Int; shipped Int; lastSeq BigInt; @@unique([warehouseId, itemId, itemVariantId]) }
model AssemblyOrder  { number String @unique; kind String /* BUILD REWORK */; productItemId String; warehouseId String; recipeVersionId String?; status String /* OPEN DONE CANCELLED */;
                       plannedQty Decimal?; producedQty Decimal?; wasteNote String?; outputBatchId String; openedById String; finishedAt DateTime? }
model AssemblyPull   { assemblyOrderId String; pullNo Int /* one «اسحب» = one pull, returnable whole or by line */; materialItemId String; batchId String; qty Decimal @db.Decimal(18,3); valueBase Decimal @db.Decimal(18,6); reversalOfId String? @unique }
model Transfer       { number String @unique; fromWarehouseId String; toWarehouseId String; status String; sentAt DateTime?; receivedAt DateTime?; sentById String; receivedById String? }
model TransferLine   { transferId String; itemId String; itemVariantId String?; qtySent Decimal; qtyReceived Decimal?; valueOutBase Decimal; unitCostInBase Decimal? }
model TransferCost   { transferId String; costTypeId String; amount Decimal; currencyCode String; rate Decimal; amountBase Decimal; walletId String; commissionAmount Decimal? }
model DamageOrder    { number String @unique; targetKind String /* MATERIAL BATCH_WHOLE BATCH_PART BATCH_COMPONENT SHIPPED_LOT */; warehouseId String; itemId String;
                       itemVariantId String?; batchId String?; componentItemId String?; assemblyOrderId String?; qty Decimal; valueBase Decimal?;
                       outcome String? /* LOSS COMPENSATED EXPENSE SOLD_OUTSIDE PARTNER */; debtorKind String?; debtorRef String?; receivableId String?;
                       partnerId String?; walletId String?; soldAmount Decimal?; reason String;
                       status String /* PENDING APPROVED REJECTED */; requestedById String; decidedById String? }
model CountSheet     { number String @unique; warehouseId String; status String /* OPEN SUBMITTED APPROVED VOIDED */; openedById String; submittedById String?; decidedById String?; writerIds String[] }
model CountLine      { sheetId String; itemId String; itemVariantId String?; counted Decimal?; expected Decimal?; applied Decimal?; valueBase Decimal? }
model ReconRun       { at DateTime; status String /* CLEAN DIFFS FAILED */; checked Int; diffs Int }
model ReconDiff      { runId String; warehouseId String; itemId String; itemVariantId String?; field String; erpValue Decimal; omsValue Decimal; closedAt DateTime?; closedNote String? }

// ── money ──
model Wallet         { name String @unique; currencyCode String; kind String; countryId String; isActive Boolean; iconKey String?; colorKey String?; adAccountRef String? }
model WalletStoreLink{ walletId String; storeId String; @@unique([walletId, storeId]) }
model JournalEntry   { seq BigInt @default(autoincrement()) @unique; occurredOn DateTime @db.Date; postedAt DateTime; docType String; docId String; number String?;
                       memo String?; key String @unique; reversalOfId String? @unique; createdById String? }
model JournalLine    { entryId String; account String; amount Decimal @db.Decimal(18,3); currencyCode String; rate Decimal @db.Decimal(24,12); amountBase Decimal @db.Decimal(18,6);
                       walletId String?; warehouseId String?; itemId String?; batchId String?; expenseTypeId String?; partnerId String?; receivableId String?;
                       countryId String?; storeId String?; campaignRef String?; orderRef String?; isCommission Boolean @default(false);
                       @@index([account, walletId]); @@index([storeId, account]); @@index([itemId, account]) }
model WalletTransfer { number String @unique; fromWalletId String; toWalletId String; amountOut Decimal; amountIn Decimal; rate Decimal; commissionAmount Decimal?; occurredOn DateTime @db.Date; note String }
model ExpenseType    { name String @unique; group String; defaultLevel String; defaultSplit String; isActive Boolean }
model Expense        { number String @unique; typeId String; amount Decimal; currencyCode String; rate Decimal; amountBase Decimal; walletId String; commissionAmount Decimal?;
                       level String; countryId String?; warehouseId String?; storeId String?; itemId String?; splitMethod String; splitTable Json?;
                       source String /* ERP OMS ADS PAYOUT */; omsExpenseId String? @unique; occurredOn DateTime @db.Date; voidedAt DateTime?; voidReason String?; note String? }
model ExpenseAllocation { expenseId String; month String; storeId String; itemId String?; amountBase Decimal; method String; basisValue Decimal?; basisTotal Decimal? }
model Receivable     { kind String /* COURIER_STATEMENT COMPENSATION */; debtorKind String; debtorRef String; storeId String?; currencyCode String; amount Decimal; amountBase Decimal;
                       status String /* OPEN SETTLED WRITTEN_OFF */; docType String; docId String; openedOn DateTime @db.Date; settledOn DateTime? @db.Date }
model StatementPosting { omsStatementId String @unique; storeId String; courierCode String; currencyCode String; total Decimal; feeTotal Decimal; state String /* MATCHED APPROVED */ }
model StatementShare { postingId String; omsOrderId String; itemId String; pieces Int; netAmount Decimal; netBase Decimal }
model OrderRef       { /* id = OMS order id */ orderNumber String?; storeId String; countryId String; currencyCode String; campaignRef String?; state String; confirmedAt DateTime?; deliveredAt DateTime? }
model OrderLineRef   { /* id = OMS order item id */ orderId String; itemId String; itemVariantId String?; pieces Int; deliveredPieces Int? }
model AdTopUp        { number String @unique; fromWalletId String; adWalletId String; amount Decimal; currencyCode String; rate Decimal; commissionAmount Decimal?; occurredOn DateTime @db.Date }
model AdSpendDay     { date DateTime @db.Date; adWalletId String?; campaignRef String; storeId String?; countryId String?; itemId String?; amount Decimal; currencyCode String;
                       source String /* OMS_PULL MANUAL */; status String /* PENDING APPROVED REJECTED */; decidedById String?; expenseId String?; @@unique([date, campaignRef, source]) }
model Partner        { name String @unique; sharePercent Decimal @db.Decimal(5,2); isActive Boolean; sortOrder Int }
model PartnerMove    { partnerId String; kind String /* DRAW INJECTION */; walletId String; amount Decimal; currencyCode String; rate Decimal; amountBase Decimal; occurredOn DateTime @db.Date; reversalOfId String? @unique }
model DailyClosing   { walletId String; date DateTime @db.Date; bookBalance Decimal; countedBalance Decimal; difference Decimal; explanation String?; status String; recordedById String; approvedById String?; @@unique([walletId, date]) }
model ExchangeRate   { date DateTime @db.Date; currencyCode String; rate Decimal @db.Decimal(24,12); kind String /* AUTO MANUAL */; source String?; @@unique([date, currencyCode]) }
model CapitalSnapshot{ date DateTime @db.Date; scopeKind String /* ALL COUNTRY WAREHOUSE */; scopeId String @default(""); wallets Decimal; finished Decimal; materials Decimal; wip Decimal; transit Decimal; receivables Decimal; shippedOut Decimal; @@unique([date, scopeKind, scopeId]) }

// ── platform ──
model User { email String @unique; name String; passwordHash String; roleId String; status String }
model Role { name String @unique; isSystem Boolean }           model RolePermission { roleId String; permission String; @@unique([roleId, permission]) }
model UserScope { userId String; countryId String?; warehouseId String? } // rows confine; no rows = everything the role allows
model Session { userId String; tokenHash String @unique; expiresAt DateTime }
model AuditLog { at DateTime; userId String?; action String; entity String; entityId String; before Json?; after Json? } // append-only
model Setting { key String @unique; value Json }               model Secret { key String @unique; sealed String; hint String?; updatedById String }
model LayoutPreset { roleId String; surface String /* SIDEBAR DASHBOARD TABLE:<key> PANEL */; layout Json; @@unique([roleId, surface]) }
model UserLayout   { userId String; surface String; layout Json; @@unique([userId, surface]) }
model SavedFilter  { ownerUserId String?; roleId String?; screen String; name String; filter Json }
model SystemLink { system String @unique /* a row per system, data not code: OMS MEDIABUYER REPLIES WORKSPACE COMMAND, later STUDIO TREND CLIPPER N8N */; baseUrl String; tokenSecretKey String?; webhookSecretKey String?; status String; lastOkAt DateTime? }
model SystemToken { name String @unique; system String; tokenHash String @unique; prefix String; scopes String[]; revokedAt DateTime?; lastUsedAt DateTime? }
model Inbox  { source String; seq BigInt; type String; key String; payload Json; receivedAt DateTime; processedAt DateTime?; error String?; @@unique([source, key]); @@index([source, seq]) }
model Outbox { target String; type String; key String @unique; orderingKey String; payload Json; status String /* PENDING SENT FAILED */; attempts Int; nextAttemptAt DateTime?; deliveredAt DateTime? }
model Cursor { source String @unique; lastSeq BigInt }
model AiProvider { kind String /* ANTHROPIC OPENAI_COMPAT GEMINI LOCAL */; name String; baseUrl String?; keySecretKey String?; sortOrder Int; monthlyBudget Decimal?; isLocal Boolean; isActive Boolean }
model Proposal { kind String; title String; payload Json; reason String; status String /* PENDING APPROVED REJECTED EXECUTED UNDONE */; createdBy String /* AI RULE USER */; decidedById String?; executedAt DateTime?; undoRef String? }
```

`OrderRef` and `OrderLineRef` hold ids, numbers, pieces and amounts only. A guard test (`no-customer-field.test.ts`) fails the build if any model or contract schema contains `name|phone|address|email` of a customer; the pattern is Command's `contracts/schemas/pii.ts`.

---

## 9. Permissions (one screen)

One catalogue in `src/core/permissions/catalog.ts`, one screen «الأدوار والصلاحيات». No feature has its own permission screen. A role is a named set of keys; `UserScope` rows confine a person to countries or warehouses (a keeper sees her warehouse). Seeded system roles (names editable): المالك · محاسب · أمين مستودع · مسؤول تجميع · مدقّق (second hand) · قراءة فقط.

Keys: `dashboard.view` · `admin.countries` `admin.warehouses` `admin.links` `admin.units` `admin.suppliers` `admin.expense_types` · `items.view` `items.manage` `costs.view` · `batches.receive` `batches.add_cost` · `assembly.open` `assembly.pull` `assembly.finish` · `transfers.send` `transfers.receive` · `damage.request` `damage.approve` · `counts.count` `counts.approve` · `wallets.view` `wallets.manage` `wallets.move` `wallets.transfer` `closing.record` `closing.approve` · `expenses.create` `expenses.void` · `ads.topup` `ads.approve` · `receivables.view` `receivables.settle` · `partners.manage` `partners.draw` · `capital.view` `profit.view` `analytics.view` · `ai.use` `ai.settings` `proposals.decide` · `links.manage` `tokens.manage` · `users.manage` `roles.manage` `layout.manage` `audit.view`.

Every API route asks «who are you and what may you do» first; a test lists every route file and fails on one that does not (the OMS guard `every-route-asks-who.test.ts`, ported).

---

## 10. Contracts

Rule for all of them: a published version never breaks. Adding an optional field inside `data` is the same version; removing, renaming or retyping a field, or adding a field to an envelope, is a new version that runs beside the old one until every consumer has moved. Each contract lives as a folder of JSON Schema (draft-07) + golden examples + a README in the repo that **owns** it; consumers hold a verbatim copy and a test against it.

Written first, adopted later (§1.3): every new contract below is first written in the ERP repository as PROPOSED, with its schemas and examples, and the ERP is built and tested against it. The repository named as owner adopts the folder in its own step of the last part of the plan, and from then on the ERP's folder is the verbatim copy. This is the ecosystem's own habit: the media buyer's `contracts/` hold proposals of the same kind.

| Contract | Owner repo | Direction | Purpose |
|---|---|---|---|
| `oms-app-events.v1` | AIresponse (copied in the OMS) | OMS → replies | unchanged, six events, never edited |
| `oms-mediabuyer.v1` | OMS | OMS → media buyer | unchanged; `unit_cost_usd` is nullable and becomes `null` after go-live |
| `oms-command.v1` | OMS | OMS → Command | unchanged; `finance.wallets` and `finance.expenses_daily` become empty and `stock[].unit_cost` null only after Command reads `erp-command.v1` (S32, S37); `finance.courier_receivables` stays |
| `oms-lp.v1` | zaki-pages | Pages ↔ OMS | unchanged; `availableStock` is answered from the counter |
| **`oms-erp.v1`** | OMS | both ways | new: registry, event log, counter and mirror doors |
| **`erp-oms.v1`** | ERP | OMS → ERP reads | new: store movements, wallet list, expense types |
| **`erp-command.v1`** | ERP | ERP → Command | new: capital, wallets, receivables, expenses, stock value and aging |
| **`erp-mediabuyer.v1`** | ERP | ERP → media buyer | new: unit cost and profit per product, approved ad expense |
| OMS `GET /api/v1/products` with `fields=restock` | OMS | OMS → the replies bot and system 7 | existing door; one opt-in field «بيرجع إمتى», fed by the ERP. No new contract with either replies system |
| Workspace `POST /api/v1/tasks`, `POST /api/v2/messages` | zaki-workspace | ERP → Workspace | existing doors, the ERP is a client |
| **`workspace-erp.v1`** | zaki-workspace | Workspace → ERP | new, small: the read-only export of «مخزون التصنيع»'s data for the one-time import; the signed delivery of an approved money form |
| **`erp-workspace.v1`** | ERP | ERP → Workspace | new: stock and assembly orders in the ERP's model and words, for «مخزون التصنيع» in تيم ذكي to show |

### 10.1 `oms-erp.v1` — read doors (OMS), scope `erp.read`

- `GET /api/v1/erp/registry` → `{ system:"oms", version:"1", generated_at, data:{ countries[], stores[{id,name,country_id,currency,is_test,status}], warehouses[], couriers[{code,name,country_id}], products[{id,store_id,sku,name,erp_item_id,variants[{id,label,option_values,erp_variant_id}]}], campaigns[{id,code,external_id,store_id,product_id,platform,ad_account_id}], expense_categories[] } }`
- `GET /api/v1/erp/events?after=<seq>&limit=<≤500>` → `{ items:[{seq,type,key,at,data}], next_after, latest_seq }` — the transactional outbox `erp_outbox`, in `seq` order, never pruned before 90 days.
- `GET /api/v1/erp/counters?warehouse_id=&after_key=&limit=` → one page of `{warehouse_id,item_key,variant_key,available,reserved,shipped,last_seq}` for reconciliation.
- Poke: an installed-apps event `erp.events_available` with `data:{latest_seq}` (added to `EXTRA_APP_EVENTS` beside `owner.stop_requested` and `pages.order_status`; the six replies events stay six). The ERP pulls on the poke and also every 60 s, so a lost poke costs at most a minute and a disconnection loses nothing.

Event types and `data` (no customer field in any of them):

| type | data |
|---|---|
| `stock.reserved` · `stock.released` · `stock.shipped` · `stock.unshipped` · `stock.delivered` | `{order_id, order_number, store_id, order_item_id, warehouse_id, item_key, variant_key, qty, counter_seq}` |
| `stock.return_received` | the same + `{to_warehouse_id, sound_qty, damaged_qty, missing_qty, courier_fee_charged}` |
| `order.facts` (at confirmation and on every later change of lines or state) | `{order_id, order_number, store_id, country_id, currency, state, campaign_id, lines:[{order_item_id,item_key,variant_key,pieces,delivered_pieces}], total, delivery_fee}` |
| `expense.recorded` · `expense.voided` | `{expense_id, store_id, country_id, type_id, amount, currency, wallet_id, commission_amount, occurred_on, note}` — `note` is free text typed by staff; the OMS form warns «بلا أسماء زباين» and the ERP never sends notes to a model |
| `statement.matched` | `{statement_id, store_id, courier_code, courier_name, currency, total, orders:[{order_id, collected, courier_fee, lines:[{order_item_id,item_key,variant_key,delivered_pieces}]}]}` |
| `statement.approved` | `{statement_id, receipts:[{receipt_id, wallet_id, amount, currency, occurred_on}], gap, gap_explanation_code}` |
| `statement.order_corrected` | `{statement_id, order_id, collected, courier_fee, lines:[…]}` (new full figures) |
| `collection.recorded` (cash taken by hand for an order with no agent) | `{order_id, store_id, wallet_id, amount, currency, occurred_on, lines:[…]}` |
| `payout.requested` | `{payout_id, kind:"COMMISSION"|"PAYSLIP", store_id, wallet_id, amount, currency, period, role}` — a role, never a person's name |
| `ads.manual_spend` | `{entry_id, store_id, product_id, day, amount, currency}` |
| `product.changed` · `store.changed` · `courier.changed` | the registry row |

### 10.2 `oms-erp.v1` — write doors (OMS), scope `erp.write`, header `Idempotency-Key` required

- `POST /api/v1/erp/stock/apply` body `{ops:[{op:"RECEIPT"|"ISSUE"|"CORRECT", warehouse_id, item_key, variant_key, qty, doc:{type,id,number}}]}` → `200 {applied:[{…, available, reserved, shipped, seq}]}` or `409 {code:"NOT_ENOUGH_AVAILABLE", rows:[{…, available}]}`; all ops of one call succeed or none.
- `PUT /api/v1/erp/mirror` body `{countries?, warehouses?, wallets?:[{id,name,currency,kind,country_id,store_ids[],is_active}], expense_types?}` — upsert by id; the OMS never deletes, it stops rows.
- `PUT /api/v1/erp/warehouse-links` body `{store_id, links:[{warehouse_id, priority, is_active}]}` — replaces the store's list.
- `PUT /api/v1/erp/product-links` body `{links:[{product_id, erp_item_id, variants:[{variant_id, erp_variant_id}]}]}`.
- `PUT /api/v1/erp/reference-costs` body `{items:[{product_id, amount, currency}]}` → writes `product_fixed_costs` (§5.7).
- `PUT /api/v1/erp/restock` body `{items:[{product_id, expected_on, expected_qty}]}` (a null `expected_on` clears it) → one row per product in `erp_restock`. `GET /api/v1/products` answers `restock_expected_on` **only** when the caller asks `fields=restock`; without it the door's answer is what it is today, key for key (its own test freezes the default keys). Added in S32.

Keys are issued on the OMS's existing «رموز الأنظمة» screen (`/api/settings/system-tokens`, `system: "ERP"`); the two scopes are added to `src/lib/v1/system-token.ts` and `token-granter.ts`. Replays answer the stored response (`src/lib/v1/idempotency.ts`).

### 10.3 `erp-oms.v1` (ERP), scope `oms.read`

- `GET /api/v1/store-movements?store_id=&from=&to=&cursor=` → the store's own movements on its linked wallets `{number, wallet_id, direction, amount, currency, type, occurred_on}`; no balances of other stores.
- `GET /api/v1/store-summary?store_id=&month=` → net of the store for the month with its formula text (for the OMS dashboard tile that replaces «صافي الربح الحقيقي»).

### 10.4 `erp-command.v1`, `erp-mediabuyer.v1` (ERP)

- `GET /api/v1/command/snapshot?from=&to=` scope `command.read` → envelope `{system:"erp",version:"1",generated_at,range,data}`; `data`: `capital{wallets,finished,materials,wip,transit,receivables,total,shipped_out}` per scope · `wallets[{id,name,currency,balance,country}]` · `receivables[{kind,debtor,age_bucket,amount,currency}]` (`age_bucket` is one of `0-7 · 8-14 · 15+`, the three buckets Command's schema already has) · `expenses_daily[{date,type,level,country,store,amount_base}]` · `stock[{item,warehouse,on_hand,unit_cost_base,value_base,oldest_batch_days}]` · `profit{cash,real,by_store[],by_item[]}`. Money as decimal strings, each figure with `formula` and `tag: real|estimate`. Aggregates only.
- `GET /api/v1/items/economics?cursor=` scope `mediabuyer.read` → `{code, name, unit_cost_base, stock_units, stock_days, ad_spend_approved_30d, delivered_30d, profit_per_piece_30d}`.
- «تكفي كم يوم» stays where the media buyer reads it today, on the OMS products door (`fields=stock_days`), answered from the counter after S27; the ERP's `stock_days` is the warehouse view (it also counts what is being assembled).
- The replies systems get no ERP contract. The bot that answers customers today (`zaki-chatbot`) and system 7 (`AIresponse`) both read the OMS products door, so «بيرجع إمتى» is one more field on that door (§10.2): the ERP writes the date when a purchase or an assembly order is opened or lands for an item whose متاح is zero or under its alert level, and clears it when the goods are in.

### 10.5 Delivery, order and duplicates

Both outboxes are written in the same database transaction as the change they describe. The consumer stores `(source, key)` in `Inbox` with a unique index and processes in `seq` order per `orderingKey` (warehouse+item for stock, wallet for money). A message is retried with backoff until delivered (no five-attempt cap for ERP links; after one hour of failures the link turns red on both dashboards). Result: on disconnection events queue, and after it each one is applied exactly once.

### 10.6 Workspace and AI

- Workspace tasks: the ERP calls the existing `POST {workspace}/api/v1/tasks` (permission `tasks.write`, header `Idempotency-Key`) to open keeper tasks: «جرد مخزن عين ترما», «استلم نقل T-000045», «فرق مطابقة: قطرة طنين −3». The board id per warehouse is a setting.
- Workspace cards: a notice that is not a task (the nightly reconciliation result, a link that is down) is posted through the existing `POST {workspace}/api/v2/messages` (permission `messages.write`) into a topic chosen in settings. Both doors are off in Workspace until the owner switches them on («باب الربط الخارجي», «باب الرسائل»); the ERP's link card says so when it gets `404 door.not_found`.
- Office money (`workspace-erp.v1`): staff keep asking in Workspace, where «طلب مصروف» and «تحويل بين الصناديق» and their approvers already are. When such a request is APPROVED, Workspace delivers a signed event `approval.approved` `{request_id, purpose: "expense" | "transfer", amount_minor, currency, box, decided_at}` to `POST {erp}/api/hooks/workspace` — no title, no free text, no person. The ERP opens a draft «مصروف بانتظار التسجيل» (or a draft transfer), with the box mapped to a wallet in the link settings. Nothing is posted until a holder of `expenses.create` completes and saves it: an approval in Workspace is a request, the money moves in the ERP. Off by default on both sides.
- The one-time import of «مخزون التصنيع»'s data (`workspace-erp.v1`): `GET {workspace}/api/v1/manufacturing/export?spaceId=` under Workspace's own door rules (a token the owner makes, a new permission `manufacturing.export`, cost fields only when the maker holds `manufacturing.cost`). It answers materials, units, suppliers, lots with what is left of each and its effective price (the latest correction, else its costing; unpriced lots flagged), the latest version of each recipe, and the open orders. No proof photo and no person crosses. It is read by the import wizard; the three CSV files Workspace already downloads are accepted as a fallback.
- «مخزون التصنيع» shows the one model (`erp-workspace.v1`, owned by the ERP, scope `workspace.read`): `GET {erp}/api/v1/workspace/stock?warehouse_id=&cursor=` → `{items:[{code, name, kind, unit, on_hand, low, batches:[{number, received_on, left, unit_cost?}], url}]}` and `GET {erp}/api/v1/workspace/assembly-orders?status=&cursor=` → `{items:[{number, product, warehouse, state: "OPEN"|"DONE"|"CANCELLED", planned, produced, pulled:[{material, qty, value?}], unit_cost?, url}]}`. `url` opens the matching ERP screen; every field marked `?` is answered only to a key made by a holder of `costs.view`. تيم ذكي draws what these answer and computes nothing.
- AI providers are pluggable, in an owner-ordered fallback chain with budgets (Command's `AiProvider` design): Anthropic by API key; any OpenAI-compatible endpoint by URL + key (GPT, Gemini through its compatible endpoint, the owner's own server). «تسجيل دخول» is offered only where the provider gives an official OAuth for API use; a consumer chat login cannot drive an API and the settings screen says so. «موصِّل»: the ERP exposes a remote MCP endpoint with read tools over aggregates and one write tool, `propose_action`, so the owner's own assistant apps can connect to it. With no provider configured every screen still works.
- The assistant reads aggregates through typed tools, never raw rows with free text, and can only write a `Proposal`. The owner approves in «صندوق الموافقات»; the ERP's own service then executes, logs who/what/why, and keeps an undo reference. One kill switch stops execution while proposals keep arriving.
- No customer data exists in the ERP to leak. Ad tokens never leave the OMS.
- Overlap rule: the ERP owns the numbers (capital, profit, stock value). Command owns strategy (plans, envelopes, cross-system decisions) and reads those numbers through `erp-command.v1`; it stops deriving capital from the OMS's wallets and stock. The OMS «مركز الذكاء» keeps demand-side intelligence (orders, confirmation, channels) and drops cost-based grades, which become an ERP analytics view.

### 10.7 Systems to be linked later

The owner's content studio (studio.zakiai.io), trend.zakiai.io, clipper.zakiai.io and his n8n have no repository in this plan's reading, so no step touches them. The ERP is ready for them without code: `SystemLink` is data (name, URL, key, the events the system may receive), each shows as a card on «الربط», and the ERP's outbox is delivered with the ecosystem's signature (`X-Zaki-Event`, `X-Zaki-Delivery`, `X-Zaki-Timestamp`, `X-Zaki-Signature`), which n8n can receive as it is. A cost born in one of them (a video, a tool) arrives the way Workspace's approved request does: as a draft expense that a person completes. Zaki Link is a remote-desktop app with no business data and has no card.

---

## 11. The OMS general admin

Today every screen sits behind a chosen country and store (`geo-context.requireContext`), and «إضافة بلد» is on the entry picker. Target: a group «الإدارة العامة» in the OMS side menu that needs no store context, holding only what the OMS masters:

| Screen | Path | Notes |
|---|---|---|
| المتاجر | `/general/stores` | create/stop a store; its country is picked from the mirror |
| شركات الشحن | `/general/couriers` | company under a country, fees per governorate once; under it each store's own account (login, ids). A second store on the same account is refused (today's rule, kept) |
| البكسلات | `/general/pixels` | a pixel stands alone and is linked: عالمي / بلد / متجر (the `TrackingPixel.storeId/countryId` scope that exists) |
| البلدان والمخازن والمحافظ | `/general/registry` | read-only mirrors with «تُدار من نظام الإدارة العامة» and a link to the ERP; the country's operational fields are edited here |
| الربط | `/general/links` | the ERP link, system tokens |

Courier data model, additive: new `CourierCompany(id, companyId, countryId, name, adapterCode)`; `DeliveryProvider` (which already is «this store's account with this courier») gains `courierCompanyId`; `DeliveryFee` gains nullable `courierCompanyId` and the fee lookup becomes provider → its own fee row if any → the company's row for the governorate.
