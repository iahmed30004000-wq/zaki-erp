# erp-workspace.v1 — what the ERP answers the task system (مدير المهمات)

**Status: PROPOSED.** Published by the ERP (02 §10.5); read after the owner's gate (S20).

| Door | Scope | Answer |
|---|---|---|
| `GET /api/v1/workspace/stock?cursor=&limit=` | `workspace.read` | `stock.schema.json` — items with their batches that still hold some. |
| `GET /api/v1/workspace/assembly-orders?state=&cursor=&limit=` | `workspace.read` | `assembly-orders.schema.json` — `OPEN · DONE · CANCELLED`, each with a `url` that opens it in the ERP (a path until the owner sets the ERP's address). |

## Rules
- A key from «رموز الأنظمة» with `workspace.read`. **Prices are not in the answer** (`value_base`, `unit_cost_base`, `total_cost_base` do not exist) unless the key was made by a holder of the cost key.
- Decimal strings; no customer field.
- The other direction — the ERP opening tasks and cards in the task system, and the task system's `approval.approved` — is `workspace-erp.v1`.
