# zaki-erp
الإدارة العامة: المخازن والتجميع والمحافظ والأرباح — erp.zakiai.io

- `AGENTS.md` — the rules every agent follows here.
- `docs/plan/` — the approved plan (the spec) with the owner's amendment of 10/12 (`AMENDMENT-2026-12-10.md`). Open `docs/plan/07-mockup-preview.html` in a browser for the clickable look.
- `docs/design-direction.md` — the look: research, three references, the chosen direction.
- `docs/screens/` — 360 px screenshots.
- `BACKLOG_P2.md` — what was noticed outside a step's scope.

## Run it

Needs Node 24 and PostgreSQL 16. The environment has exactly three variables (see `.env.example`); everything else is typed in the ERP's own settings screens.

```bash
npm ci
npx prisma migrate deploy        # applies the hand-written migrations; never resets
npm run dev
```

First run: open `/setup?token=<BOOTSTRAP_TOKEN>` once to create the owner.

## Checks (what CI runs)

```bash
npm run typecheck && npm run lint && npm run scan:secrets && npm run lint:migrations
npm test                         # unit + guard tests; the DB tests make and drop a Postgres of their own when DATABASE_URL is set
npm run build
npm run test:e2e -- --trace off  # Playwright at 360 px, on a database nobody has been set up in
```
