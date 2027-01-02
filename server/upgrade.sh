#!/usr/bin/env bash
# Updates a team server started with ./setup.sh: backs it up, gets the newer files, restarts it and checks it answers.
#   ./upgrade.sh [--no-pull]     --no-pull: the files are already the ones you want. AGENTDECK_PROJECT picks the server.
set -euo pipefail
cd "$(dirname "$0")"
die() { echo "$1" >&2; exit 1; }
version() { sed -n 's/^  "version": "\(.*\)",$/\1/p' package.json; }

[ -f .env ] || die "No .env here: this server was not set up from this folder. Use ./setup.sh."
# .env alone decides: a variable of the same name in this shell would win over it.
unset PORT TEAM_NAME TEAM_TOKEN POSTGRES_PASSWORD BIND
# The projects started from this folder, as Docker Compose wrote them on their containers. For a .env from before 0.18, which
# does not say whose it is.
from_here() {
  local dir
  for dir in "$PWD" "$(pwd -P)"; do
    docker ps -a --filter "label=com.docker.compose.project.working_dir=$dir" --format '{{.Label "com.docker.compose.project"}}'
  done | sort -u
}
written="$(sed -n 's/^AGENTDECK_PROJECT=//p' .env)"
here=
[ -n "$written" ] || here="$(from_here)"
PROJECT="${AGENTDECK_PROJECT:-$written}"
if [ -z "$PROJECT" ]; then
  [ "$(printf '%s\n' "$here" | wc -l)" -le 1 ] || die "Several servers were started from this folder. Say which: AGENTDECK_PROJECT=<name> ./upgrade.sh, with one of: $(echo "$here" | tr '\n' ' ')"
  PROJECT="${here:-agentdeck}"
fi
[ -n "$(docker compose -p "$PROJECT" ps -q server)" ] || die "The server '$PROJECT' is not running. Start it with ./setup.sh first."
# Written down for the next time, also for backup.sh and restore.sh.
if [ -z "$written" ] && [ "$here" = "$PROJECT" ]; then printf '\nAGENTDECK_PROJECT=%s\n' "$PROJECT" >> .env; fi

backups="${AGENTDECK_BACKUPS:-$HOME/.agentdeck/server-backups}"
stamp="$(date +%Y%m%d-%H%M%S)"
(umask 077 && mkdir -p "$backups")
echo "1/3 Backing up to $backups/$PROJECT-$stamp.sql"
AGENTDECK_PROJECT="$PROJECT" ./backup.sh "$backups/$PROJECT-$stamp.sql" >/dev/null
# The image running now, kept for going back. After an upgrade that failed it is the broken one: then the kept one stays.
container="$(docker compose -p "$PROJECT" ps -q server)"
health="$(docker inspect -f '{{if .State.Health}}{{.State.Health.Status}}{{end}}' "$container")"
if [ "$health" = healthy ] || ! docker image inspect "$PROJECT-server:before-upgrade" >/dev/null 2>&1; then
  docker tag "$(docker inspect -f '{{.Image}}' "$container")" "$PROJECT-server:before-upgrade"
fi
# Only a clone of AgentDeck is updated with git: this folder can also be a copy, inside a repository of something else.
before=
if git ls-files --error-unmatch upgrade.sh >/dev/null 2>&1; then before="$(git rev-parse --short HEAD 2>/dev/null || true)"; fi
old="$(docker compose -p "$PROJECT" exec -T server node -p 'require("./package.json").version' 2>/dev/null </dev/null || true)"
pulled=

if [ "${1:-}" != "--no-pull" ] && [ -n "$before" ]; then
  echo "2/3 Getting the newer files"
  git pull --ff-only || die "Could not update the files (local changes, or not on a branch). Sort that out, or run ./upgrade.sh --no-pull."
  [ "$(git rev-parse --short HEAD)" = "$before" ] || pulled=1
else
  echo "2/3 Using the files in this folder"
  if [ "${1:-}" != "--no-pull" ]; then
    echo "    This folder is not a clone of AgentDeck, so nothing newer was fetched. To get a newer version, copy its server/ folder over this one (keep .env) and run ./upgrade.sh again."
  fi
fi

echo "3/3 Restarting with version $(version)"
if ! docker compose -p "$PROJECT" up -d --build --wait; then
  echo >&2
  echo "The new server did not come up. Your data is safe in $backups/$PROJECT-$stamp.sql" >&2
  echo "Go back:  docker tag $PROJECT-server:before-upgrade $PROJECT-server && docker compose -p $PROJECT up -d --no-build server" >&2
  exit 1
fi
if [ -n "$old" ] && [ "$old" = "$(version)" ]; then
  echo "Still on version $old: the files in this folder are not newer than the server that was running." >&2
else
  echo "Updated to $(version)."
fi
back="./restore.sh $backups/$PROJECT-$stamp.sql"
[ -z "$pulled" ] || back="$back after 'git checkout $before && docker compose -p $PROJECT up -d --build'"
echo "If something is wrong: restore with $back"
echo "The server from before this upgrade is kept as the image $PROJECT-server:before-upgrade. To run it again:  docker tag $PROJECT-server:before-upgrade $PROJECT-server && docker compose -p $PROJECT up -d --no-build server"
