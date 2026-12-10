#!/bin/sh
set -e
# Fails hard (and the platform restarts the container) if DATABASE_URL is wrong, a migration is broken, or the database is unreachable.
# Migrations are additive and hand-written; `migrate deploy` applies only the ones not yet recorded. It never resets anything.
./node_modules/.bin/prisma migrate deploy
exec node server.js
