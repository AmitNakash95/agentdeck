#!/bin/sh
# Puts the team database back as it was in a file made by backup.sh. Everything saved since then is replaced.
# All or nothing: if the file cannot be restored in full, the database stays as it is.
#   ./restore.sh file.sql       AGENTDECK_PROJECT picks the server, as in setup.sh
set -eu
file=${1:?usage: ./restore.sh file.sql}
case "$file" in /*) ;; *) file="$PWD/$file" ;; esac
grep -q "PostgreSQL database dump complete" "$file" || { echo "$file is not a complete backup. Nothing was changed." >&2; exit 1; }
cd "$(dirname "$0")"
dc() { docker compose -p "${AGENTDECK_PROJECT:-agentdeck}" "$@"; }
dc stop server
# Started again whether or not the restore works.
trap 'dc start server' EXIT
dc exec -T db psql -q -v ON_ERROR_STOP=1 --single-transaction -U agentdeck agentdeck < "$file" > /dev/null
echo "Restored from $file."
