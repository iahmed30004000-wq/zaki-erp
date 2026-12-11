# STATE — where the build stands

Kept current after every step. Read this first in a new session, then `AGENTS.md`, then the step in `docs/plan/03-build-plan.md`.

## Now
- **Part one (S00–S19, the ERP by itself): done and merged.** CI green on every merge. The look pass before the gate is merged (PR 22). The three review subagents are in `.claude/agents/` (PR 23).
- **S20 (the gate):** the owner reviewed the stages built so far and said «كمّل» (10/12). The `gate-report` script was *not* built (the supervisor said not to).
- **Next: S21** — baseline figures and the reference snapshot. **It lives in the order system's repository** (`iahmed30004000-wq/zaki-ai-OSM`), read-only on data. Part two (S21–S38) changes live sites: each step there is its own branch and PR in *that* repository, never touching production by hand.

## Merged steps (this repository, squash PRs)
| Step | PR |
|---|---|
| A (plan, AGENTS.md, amendment of 10/12) | 1 |
| S00 shell, login, roles, layout, themes, guards, CI | 2 |
| S01 currencies and ledger | 3 |
| S02 registry | 4 |
| S03 the link, `oms-erp.v1`, the order-system stand-in | 5 |
| S04 items, variants, recipes, product links | 6 |
| S05 wallets, movements, transfers, daily closing | 7 |
| S06 expenses, store↔warehouse links | 8 |
| S07 partners and draws | 9 |
| S08 batches, FIFO, receiving | 10 |
| S09 assembly orders | 11 |
| S10 transfers between warehouses | 12 |
| S11 damage and receivables | 13 |
| S12 counts | 14 |
| S13 stock link, reconcile | 15 |
| S14 money link | 16 |
| S15 ads | 17 |
| S16 capital and profit | 18 |
| S17 analytics | 19 |
| S18 doors, task-system link, drafts, restock date | 20 |
| S19 assistant, providers, proposals | 21 |
| look pass before the gate | 22 |
| review subagents + the rule | 23 |

## Open items the owner or the supervisor should know
- The OpenAI-compatible provider shape and the `/api/mcp` wire format are **not verified against the vendors' docs** (the sandbox could not reach those hosts); proven only against stand-ins. Listed in `BACKLOG_P2.md` («From S19»). The supervisor ruled: no new network hosts, keep the stand-ins.
- Contracts to the other systems are **proposed** (`contracts/*/README`); they become agreed when the owner of each system accepts them.
- `BACKLOG_P2.md` holds everything noticed and not fixed, by step.

## Environment notes
- Local checks need `DATABASE_URL`, `ENCRYPTION_KEY`, `BOOTSTRAP_TOKEN` (a local Postgres 16). Without a database the DB tests skip loudly.
- The stand-ins used by the browser tests: `tools/fake-oms` (4010), `tools/fake-workspace` (4011), `tools/fake-ai` (4012); each refuses to start without its `FAKE_*=yes`.
