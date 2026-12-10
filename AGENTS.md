# AGENTS.md — rules for every agent that works in this repository

This is the ERP «الإدارة العامة» (stock, assembly, wallets, profit) of a cash-on-delivery e-commerce business in Syria and Jordan. The owner is Ahmad; he is not a programmer. A supervisor (Claude, in the owner's main chat) answers questions, checks PRs and relays his decisions.

The repository is **public**. Nothing private goes into it: no secret, no customer, no personal figure of the owner.

## 1. The spec

The approved plan (version 3, 2026-12-09) is in `docs/plan/`, copied verbatim from `iahmed30004000-wq/zaki-ai-OSM`, branch `claude/erp-plan`, folder `docs/erp-plan/`. **The plan is the spec.** Read all of it before writing code:

| File | What it holds |
|---|---|
| `00-summary.html` | the owner's Arabic summary |
| `01-analysis.md` | what exists in the other systems and what is reused |
| `02-architecture.md` | boundaries, data model, contracts (§4.0 the words, §4.5 the assembly order) |
| `03-build-plan.md` | steps S00–S38 and the rules «How to work» |
| `04-ui.md` | every screen, the clarity limits, the shared pieces |
| `05-migration-golive.md` | migration and launch (not before the gate) |
| `06-open-decisions.md` | open decisions, each built with the plan's default |
| `07-mockup-preview.html` | the clickable look; one file, open it in a browser |

**Amendment of 10/12 (the assembly order).** The owner changed how the assembly order works. It is applied in `02-architecture.md` §4.5, `04-ui.md` and the mockup, and listed in `docs/plan/AMENDMENT-2026-12-10.md`. Where it differs from the rest of the plan, the amendment wins. The owner's own words: «طلب التجميع أهم شي».

Already ruled by the owner: stock is **FIFO, each batch at its own price** (`06-open-decisions.md` §a, option 1). Every other open decision is built with the default the plan names.

## 2. What you may and may not touch

- Every other system is **live** and is never touched by this repository's work: the order system «مدير الطلبات» (crm.zakiai.io), «تيم ذكي», «مدير المهمات», «مركز القيادة», «مدير الردود», «مدير صفحات الهبوط». Where the ERP needs one of them, use the contract and the stand-in the plan describes (`tools/fake-oms`, `tools/fake-workspace`). Never edit the Workspace repository or any other repository.
- Tested code the plan names in «What is ported, not rebuilt» (`03-build-plan.md`) is **copied into this repo with attribution** (a header comment: source repo, path, commit) and extended; it is not rewritten from scratch.
- The scope of the current job is steps **S00–S19**, in order. **S20 is the owner's gate: stop there.** S21–S38 (the live sites) are never started by a build agent without the owner's written word «الإدارة العامة شغّالة».

## 3. Git

- Branch + PR only. **Never push to `main`.** One agent per branch. **Never force-push.**
- One step = one branch = one PR. Never start a step before the previous one is merged.
- Each PR starts with its **DEFINITION OF DONE**: what must work · the tests · the edge cases · the blockers, and the «Clarity check» line of each screen it adds (`04-ui.md` §2). Anything noticed outside it goes to `BACKLOG_P2.md`.
- Merge your own PR (squash) **only** when CI is green **and** the PR has no destructive migration; otherwise stop and report to the supervisor.
- A merge is not a deploy. Deploy only to `erp-test` (erp-test.zakiai.io), and only when the step says so. Production (erp.zakiai.io) is the owner's.
- **Review before every PR and before every merge.** Before opening a PR, and again before merging it, run the `code-reviewer`, `security-auditor` and `performance-engineer` subagents (`.claude/agents/`, reviewers only: they report, they never change code) on the diff. Fix every blocker; list should-fix items under "noticed, not fixed" in the PR.
- Commit messages and PR bodies carry the attribution lines the session gives; they never name a model.

## 4. Data and money

- **Never accept a database reset.** Migrations are hand-written, additive, each with a `rollback.sql`, and recorded with `prisma migrate resolve --applied`. A migration that drops or rewrites data is destructive: stop and report.
- All money and quantities use `Prisma.Decimal` / the helpers of `src/core/money`. `parseFloat`, `Number(` and `toFixed(` under `src/core/` fail the build (`no-float-in-core.test.ts`).
- Ledger, batches, stock moves, recipe versions and price corrections are append-only. A mistake is a reversing row, never an edit or a delete.
- **No customer name, phone or address anywhere** — not in a model, a contract, a log, a seed or a test (`no-customer-field.test.ts`).
- **No secret in the repo.** Bootstrap environment is only `DATABASE_URL`, `ENCRYPTION_KEY`, `BOOTSTRAP_TOKEN`. Every other key, token and link is typed into the ERP's own settings screens and stored sealed (AES-256-GCM, write-only, last four characters shown). Owner-specific figures (known unit costs, partner shares, wallet balances) are never committed; seeds hold only labelled samples.
- **No hard-coded business value.** Every number, label, list, threshold and rule is editable data (a setting or a table the owner edits). No country, store or person is named in code. This is the owner's standing rule.

## 5. UI

- Arabic, right-to-left, plain Jordanian/Syrian words. **No English word on screen.** Identifiers, files and commits are English.
- The words of `02-architecture.md` §2 and §4.0 and `04-ui.md` §4.5: «أمر تجميع · قيد التجميع · خلص · ملغي · الكل / متاح / محجوز / مشحون». «على الرف» and «المتوسط المرجّح» never appear.
- Phone first, designed at 360 px, no sideways scroll, touch targets ≥ 44 px, inputs 16 px, Western digits.
- The clarity limits of `04-ui.md` §2 are tests (`clarity-limits.test.ts`). One filled button per screen; one job per screen; details one tap away.
- **The look must be beautiful, not a rigid generic template** (owner, 10/12: «قالب جامد ما فيه جمالية»). Before the first screen of Step B, write `docs/design-direction.md`: research of modern premium inventory/ERP and fintech dashboards (lists, cards, motion, the carousel wheel), **three references** and the direction chosen on top of the OMS kit tokens. Every later screen keeps that level.
- **Effectiveness first.** Every screen follows the owner's real day: receive a batch → assemble → ship through the order system → statement money → profit. A step that does not serve that day is cut.
- Motion has a purpose and is off under `prefers-reduced-motion`.

## 6. Tests and gates

- Every behaviour change ships a test that **fails before and passes after**. Existing tests stay green.
- CI gates, all green before any merge: **typecheck · lint · unit tests · migration lint · a fresh `prisma migrate deploy` on an empty database · build**. Plus the guard tests the plan lists for the step.
- The 360 px screenshots a step asks for are saved in `docs/screens/`.

## 7. The framework

This Next.js differs from what you remember. **Read `node_modules/next/dist/docs/` before writing any route, layout or config**, and follow what it says over habit. Use the same major versions as the OMS `package.json` on the day S00 runs.

## 8. Reporting

- After each merged step, one short message in Arabic (Jordanian) to the supervisor: **الخطوة · شو صار · PR · الجاية**.
- A question for the supervisor is one message starting **«سؤال لـClaude:»** with your recommended answer; continue with that answer unless told otherwise.
- Stop and report, rather than guess, when: a destructive migration is needed, CI cannot be made green, a plan section contradicts another, or a live system would have to be touched.

## 9. The UI kit (`packages/zaki-ui`)

Vendored from the order system's kit (`iahmed30004000-wq/zaki-ai-OSM › packages/zaki-ui`, version in `packages/zaki-ui/VERSION`, copied at commit `7cc5527`). Its two licence texts travel with it: `fonts/OFL.txt` beside the fonts, and `REMIX-ICON-LICENSE.txt` beside `icons.svg` (the supervisor provides that text; `licences-travel.test.ts` waits for it). The browser is served a copy under `/zaki-ui/` made by `scripts/sync-kit.mjs` (generated, git-ignored).

**To refresh it:** copy the OMS folder over `packages/zaki-ui/` (keep `fonts/OFL.txt` and the Remix text), note the new `VERSION` and the OMS commit here and in the PR, run `npm run sync:kit && npm test`. Never edit the kit in place: a change the kit needs is made in the OMS repository by its own owner, then refreshed here. The themes in `src/styles/themes.ts` are ported the same way (attribution header at the top of the file).

## Compact instructions

When the conversation is compacted, keep: the current step and its branch/PR number; the standing rules above (never push to `main`, additive migrations with `rollback.sql`, no customer data anywhere, no secret in the repo, no fixed business value in code, Arabic RTL UI with no English word on screen); the owner's and supervisor's latest decisions (they are in `docs/STATE.md` — update it after every step); what is still owed (open items in `docs/STATE.md` and `BACKLOG_P2.md`); and the exact commands that gate a PR (typecheck, lint, unit tests, secrets scan, migration lint, fresh `prisma migrate deploy`, build, the 360 px e2e). Token rules: three reviewers only for sensitive steps (money, stock, migrations, permissions, contracts), otherwise one; local tests only for the files that changed; one CI check about every ten minutes.
