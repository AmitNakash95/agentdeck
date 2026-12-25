#!/bin/sh
# Saves the whole team database (lessons, members, shared items, history) to one file. Run it on a schedule and keep the
# copies on another machine, with a copy of .env (the admin token and database password are not in the database).
#   ./backup.sh [file]          AGENTDECK_PROJECT picks the server, as in setup.sh
set -eu
out=${1:-"agentdeck-team-$(date +%Y%m%d-%H%M%S).sql"}
case "$out" in /*) ;; *) out="$PWD/$out" ;; esac
cd "$(dirname "$0")"
umask 077
docker compose -p "${AGENTDECK_PROJECT:-agentdeck}" exec -T db pg_dump --clean --if-exists --no-owner -U agentdeck agentdeck > "$out.part"
mv "$out.part" "$out"
echo "Saved $out. It holds your team's knowledge: keep it private."
