#!/bin/sh
# Saves the whole team database (lessons, members, shared items, history) to one file. Run it on a schedule and keep the
# copies on another machine, with a copy of .env (the admin token and database password are not in the database).
#   ./backup.sh [file]          AGENTDECK_PROJECT picks the server (the one set up from this folder, if not given)
set -eu
out=${1:-"agentdeck-team-$(date +%Y%m%d-%H%M%S).sql"}
case "$out" in /*) ;; *) out="$PWD/$out" ;; esac
cd "$(dirname "$0")"
project=${AGENTDECK_PROJECT:-$(sed -n 's/^AGENTDECK_PROJECT=//p' .env 2>/dev/null || true)}
# .env alone decides: a variable of the same name in this shell would win over it.
unset PORT TEAM_NAME TEAM_TOKEN POSTGRES_PASSWORD BIND
umask 077
# A backup that did not finish leaves nothing behind.
trap 'rm -f "$out.part"' EXIT
trap 'exit 1' HUP INT TERM
docker compose -p "${project:-agentdeck}" exec -T db pg_dump --clean --if-exists --no-owner -U agentdeck agentdeck > "$out.part"
mv "$out.part" "$out"
echo "Saved $out. It holds your team's knowledge: keep it private."
