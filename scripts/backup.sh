#!/usr/bin/env bash
# Copies the database, proves that the copy can be restored, and locks it with a password.
# Needs: DATABASE_URL, BACKUP_PASSWORD, and CHECK_URL (an empty database to try the copy in).
set -euo pipefail
[ "${#BACKUP_PASSWORD}" -ge 20 ] || { echo 'BACKUP_PASSWORD must be at least 20 characters.' >&2; exit 1; }
out="${1:-backup}"
trap 'rm -f "$out.dump"' EXIT

pg_dump --format=custom --no-owner --no-privileges --dbname="$DATABASE_URL" --file="$out.dump"
pg_restore --no-owner --no-privileges --exit-on-error --dbname="$CHECK_URL" "$out.dump"
count='select (select count(*) from "user") as people, (select count(*) from team) as teams, (select count(*) from message) as messages, (select count(*) from task) as tasks'
restored=$(psql "$CHECK_URL" -XAtc "$count")
# A copy without a single account is a broken copy, not a quiet day.
[ "${restored%%|*}" -gt 0 ] || { echo 'The copy has no accounts in it.' >&2; exit 1; }
echo "Restored and counted (people|teams|messages|tasks): $restored"

gpg --batch --yes --pinentry-mode loopback --passphrase-fd 3 --symmetric --cipher-algo AES256 --output "$out.gpg" "$out.dump" 3<<<"$BACKUP_PASSWORD"
echo "Locked copy: $out.gpg ($(du -h "$out.gpg" | cut -f1))"
