# BACKLOG_P2 — noticed outside the step in hand

Each line: what · where it was seen · why it was not done now.

## من المراجعات

- **Login throttle for unknown emails.** Failures are counted on the user row, so a guess at an email that does not exist is not throttled per account (the answer and its cost are the same as for a wrong password). A per-address limiter belongs with the reverse-proxy setup (S35, deploy), not in the app. · S00 · needs the deploy topology.
- **TOTP screens.** `src/core/auth/totp.ts` and the login second step exist and are tested; the screen where a person turns the second step on («أمان حسابي») is not in S00's list. · S00 · offered to the owner after the gate.
- **User scopes (country / warehouse).** `UserScope` is in the schema; the screen that fills it needs countries and warehouses, which arrive in S02. · S00 → S02.
- **«Remix Icon License 1.0» text.** Not in the npm package and never written from memory; `licences-travel.test.ts` carries a TODO until the supervisor supplies it as `packages/zaki-ui/REMIX-ICON-LICENSE.txt`. · S00.
- **Standalone output and `next start`.** The e2e run uses `next start`, which warns that `output: 'standalone'` prefers `node .next/standalone/server.js`. It works; switching the e2e to the standalone server would also test the Docker path. · S00.
