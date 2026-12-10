# erp-mediabuyer.v1 — what the ERP answers the media buyer

**Status: PROPOSED.** Published by the ERP (02 §10.4); read after the owner's gate (S20).

| Door | Scope | Answer |
|---|---|---|
| `GET /api/v1/items/economics?cursor=&limit=` | `mediabuyer.read` | `items-economics.schema.json` — per sold product: `unit_cost_base`, `stock_units`, `stock_days`, `ad_spend_approved_30d`, `delivered_30d`, `profit_per_piece_30d`; paged by `next_cursor` (the last code). |

## Rules
- A key from «رموز الأنظمة» with `mediabuyer.read` and the cost mark; else `401` / `403 costs.required`.
- Decimal strings; the window is the last thirty days (the field names say so); the ad spend is the APPROVED spend only. `null` where it cannot be known (no stock → no unit cost; no delivery → no days, no profit per piece).
- No customer field; one row per product code.
