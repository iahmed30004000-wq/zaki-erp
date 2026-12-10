# erp-command.v1 — what the ERP answers the command centre

**Status: PROPOSED.** The ERP publishes it (02 §10.4); the command centre reads it after the owner's gate (S20), in its own repository. Nothing here calls a live site.

| Door | Scope | Answer |
|---|---|---|
| `GET /api/v1/command/snapshot?from=&to=` | `command.read` | `snapshot.schema.json` — capital with its rows and the grey lines under it, wallets, receivables by age (`0-7 · 8-14 · 15+`, the edges are a setting), daily expenses, stock per item, profit (cash, real, by store, by item). Without `from`/`to` the profit is the month so far. |

## Rules
- `Authorization: Bearer <key>` — a key made on the ERP's «رموز الأنظمة»; it must hold `command.read` and the cost mark (only a holder of the cost key can make one). Otherwise `401 {"code":"auth.bad_key"}` (nothing more is said) or `403 {"code":"costs.required"}`.
- **Money is a decimal string**, never a JSON number. A figure that is computed carries its `formula` in words and a `tag`: `real`, or `estimate` while a currency has no rate or the books do not agree with themselves.
- **Aggregates only**: a wallet, a store, an item, a day. No order, no customer, no phone, no address.
- Nothing on this path writes to the books (the key's «آخر استعمال» is the only row touched).
