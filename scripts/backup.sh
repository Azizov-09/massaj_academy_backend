#!/bin/sh
set -eu
umask 077
mkdir -p backups
stamp=$(date -u +%Y%m%dT%H%M%SZ)
docker compose exec -T postgres sh -c 'PGPASSWORD="$POSTGRES_PASSWORD" pg_dump -U "$POSTGRES_USER" -d "$POSTGRES_DB" -Fc' > "backups/academy-$stamp.dump"
test -s "backups/academy-$stamp.dump"
printf 'Created backups/academy-%s.dump\n' "$stamp"
