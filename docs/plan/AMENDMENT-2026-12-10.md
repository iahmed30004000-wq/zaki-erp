# Amendment of 10/12/2026 — the assembly order

Ruled by the owner on 10/12 («طلب التجميع أهم شي»). The files of this folder are copied **verbatim** from `iahmed30004000-wq/zaki-ai-OSM` (branch `claude/erp-plan`, `docs/erp-plan/`, commit `7cc5527`) in the first commit of the PR that added this folder; the amendment is the commits after it, so `git diff` between the two shows exactly what changed.

## What the owner ruled

1. **Components** (materials and accessories: عبوة، غطا، ستيكر، كرتونة…) are **one list**. Each carries a reference **«بيستعمل لـ»** = the products it can serve, many-to-many (example: عبوة 10 مل → كمأة ✓ طنين ✓). Editable on the component's card and inline.
2. **«أمر تجميع جديد»**: he picks the product (wheel / grid / list, the same picker as the stock screen).
3. The screen then shows every component referenced to that product, each line with: available quantity in the chosen warehouse, the FIFO batch it will come from and its unit price (price only with `costs.view`). A **«كل المكوّنات»** button shows the rest of the list to pick anything not referenced.
4. He ticks the components and types a quantity for each, then **«اسحب»** (FIFO, `AssemblyPull`, WIP ← STOCK_MATERIALS). He may pull again later and **«رجّع»** a pull.
5. **«أضف كلفة»** (wallet + optional commission) at any time.
6. **«جاهز»**: he types the pieces made (variants must sum to it) → finished batch to stock, unit cost = WIP value ÷ pieces.
7. A **recipe is optional**. If one exists its quantities pre-fill step 4; without one nothing is pre-filled. After «جاهز» the screen offers **«احفظها وصفة»** once.
8. Smooth, uncluttered, phone first: one screen, one main button at a time.
9. The **recipe is built by drag & drop**: drag components from the list onto the product and type each quantity per piece; reorder and remove by dragging. Real drag & drop that also works by touch — no arrow buttons.

## Where it is applied

| File | Change |
|---|---|
| `02-architecture.md` §4.5 | rewritten: components, the flow in eight steps, the drag & drop recipe builder. §2 gains «مكوّن» and «بيستعمل لـ»; §8 gains `ComponentUse` and `AssemblyPull.pullNo` |
| `04-ui.md` | `ProductPicker`, `ComponentLine`, `DragBuilder` (§4.3); the screen **أمر تجميع جديد** and its clarity check, the order page, the recipe builder (§5); words (§4.5); the mockup list (§9) |
| `03-build-plan.md` | **notes only**, so that S04 and S09 do not contradict the amendment: S04 (`ComponentUse`, the drag & drop builder, tests), S09 (a pointer to §4.5, files, tests). No other step is touched |
| `07-mockup-preview.html` | the new screen **أمر تجميع جديد** with the owner's example, the order page rebuilt on the same data, «احفظها وصفة», and the drag & drop recipe builder (mouse, touch, keyboard) |

## Decisions taken by the build agent inside the amendment (each one line, say if wrong)

- **Nothing is saved before the first «اسحب» or «أضف كلفة»**: leaving the new-order screen first leaves no empty order behind.
- **«كم قطعة؟»** appears only when the product has a recipe, and it only drives the pre-fill; the pieces made are always typed at «جاهز» (the recipe's figure is a tap-to-fill hint, never a default).
- **A reference only suggests**: it orders the screen and never blocks pulling an unreferenced component.
- **Dropping an unreferenced component on the product in the recipe builder also adds the reference** (with a quiet notice).
- **«احفظها وصفة»** writes version 1 = pulled net of returns ÷ pieces made; offered only when the product has no recipe.
- **«رجّع»** returns a whole pull or one line of it (`AssemblyPull.pullNo`), restoring the same lots.
- The mockup keeps one open order at a time; the real screen allows several.
