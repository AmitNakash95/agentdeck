#!/usr/bin/env bash
# Starts the AgentDeck team server on this machine with Docker and prints the admin invite code.
#   ./setup.sh ["Team name"] [--lan | --local-only]
#   --lan         teammates on this network can reach it (plain HTTP: only on a network you trust)
#   --local-only  only this computer (the default for a new server)
# Safe to run again: it keeps the same token and data. (AgentDeck's Team → Create a team → This computer does the same.)
# A second server on the same computer (a test, another team): give it its own name and port, or it replaces the first:
#   AGENTDECK_PROJECT=agentdeck-test PORT=8790 ./setup.sh "Test team"
# from its own copy of this repository: the settings and the token are in the .env beside this file, one per folder.
set -euo pipefail
cd "$(dirname "$0")"
# shellcheck source=../deploy/preflight.sh
source ../deploy/preflight.sh
PROJECT="${AGENTDECK_PROJECT:-agentdeck}" # the Docker Compose project: its containers and its database volume
TEAM="AgentDeck team"
BIND_WANTED=""
for arg in "$@"; do
  case "$arg" in
    --lan) BIND_WANTED=0.0.0.0 ;;
    --local-only) BIND_WANTED=127.0.0.1 ;;
    *) TEAM="$arg" ;;
  esac
done

echo "Checking tools"
need docker "install Docker Desktop from https://docker.com/products/docker-desktop"
need node "brew install node"
need openssl "brew install openssl"
command -v docker >/dev/null && signed_in "docker info" "open Docker Desktop and wait until it is running"
done_preflight

# A value for .env that Docker Compose reads back as it was typed: in quotes, a # is no comment and a $ no variable.
# A backslash becomes a slash: Compose has rules of its own for them.
# shellcheck disable=SC1003 # the two backslashes are one, for tr
quoted() { printf '"%s"' "$(printf '%s' "$1" | tr '\r\n\\' '  /' | sed 's/"/\\"/g; s/\$/\\$/g')"; }
# What .env says, without those quotes.
setting() { sed -n "s/^$1=//p" .env | head -n 1 | sed -e '/^".*"$/{ s/^"//; s/"$//; s/\\\(.\)/\1/g; }'; }
# Sets one line of .env.
put() { local tmp; tmp="$(mktemp)"; grep -v "^$1=" .env > "$tmp" || true; echo "$1=$2" >> "$tmp"; cat "$tmp" > .env; rm -f "$tmp"; }

# The projects started from this folder, as Docker Compose wrote them on their containers. For a .env from before 0.18, which
# does not say whose it is.
from_here() {
  local dir
  for dir in "$PWD" "$(pwd -P)"; do
    docker ps -a --filter "label=com.docker.compose.project.working_dir=$dir" --format '{{.Label "com.docker.compose.project"}}'
  done | sort -u
}

if [ ! -f .env ]; then
  # New secrets cannot open a database made with other ones: the server would restart over and over.
  if [ -n "$(docker volume ls -q | grep -xF "${PROJECT}_db" || true)" ]; then
    echo "There is already a database for '$PROJECT' (the Docker volume ${PROJECT}_db), but no .env in this folder. Nothing was changed." >&2
    echo "Copy the .env of that server into $PWD and run this again: it holds its token and database password." >&2
    echo "For a second server instead, give it its own name and port: AGENTDECK_PROJECT=<name> PORT=<port> ./setup.sh" >&2
    exit 1
  fi
  token="$(openssl rand -hex 24)"
  password="$(openssl rand -hex 16)"
  if [ -z "$token" ] || [ -z "$password" ]; then
    echo "openssl could not make a token. Nothing was set up." >&2
    exit 1
  fi
  (umask 077 && printf 'TEAM_TOKEN=%s\nPOSTGRES_PASSWORD=%s\nPORT=%s\nTEAM_NAME=%s\nBIND=%s\nAGENTDECK_PROJECT=%s\n' "$token" "$password" "${PORT:-8787}" "$(quoted "$TEAM")" "${BIND_WANTED:-127.0.0.1}" "$PROJECT" > .env)
else
  owner="$(setting AGENTDECK_PROJECT)"
  if [ -z "$owner" ]; then
    # From before the project was written down: the one started from here. With no container left to ask, only the usual one.
    here="$(from_here)"
    if [ -n "$here" ]; then
      owner="${here%%$'\n'*}"
      case $'\n'"$here"$'\n' in *$'\n'"$PROJECT"$'\n'*) owner="$PROJECT" ;; esac
    elif [ "$PROJECT" = agentdeck ] || [ -n "$(docker compose -p "$PROJECT" ps -aq)" ]; then owner="$PROJECT"
    else
      echo "The .env in this folder does not say which server it belongs to. If that is '$PROJECT', add the line AGENTDECK_PROJECT=$PROJECT to it and run this again. If not, set '$PROJECT' up from another copy of this repository." >&2
      exit 1
    fi
    [ "$owner" != "$PROJECT" ] || put AGENTDECK_PROJECT "$PROJECT"
  fi
  if [ "$owner" != "$PROJECT" ]; then
    echo "The .env in this folder is the server '$owner', with its token and address. Set '$PROJECT' up from another copy of this repository." >&2
    exit 1
  fi
  if ! grep -q '^BIND=' .env; then
    # Servers set up before BIND existed listened on the network: keep that unless told otherwise.
    put BIND "${BIND_WANTED:-0.0.0.0}"
  elif [ -n "$BIND_WANTED" ]; then
    put BIND "$BIND_WANTED"
  fi
  [ -z "${PORT:-}" ] || put PORT "$PORT"
  # Before 0.18 the name was written without quotes, and Compose cut it at a # or a $.
  name="$(sed -n 's/^TEAM_NAME=//p' .env | head -n 1)"
  case "$name" in \"* | \'*) ;; *[\#\$]*) put TEAM_NAME "$(quoted "$name")" ;; esac
fi
# .env alone decides: a variable of the same name in this shell would win over it.
unset PORT TEAM_NAME TEAM_TOKEN POSTGRES_PASSWORD BIND
if ! docker compose -p "$PROJECT" up -d --build --wait; then
  echo >&2
  echo "The server did not start. If the port is already taken (\"port is already allocated\" above), run this again with another one: PORT=8790 ./setup.sh" >&2
  exit 1
fi
TOKEN="$(sed -n 's/^TEAM_TOKEN=\([^,]*\).*/\1/p' .env)"
PORT="$(setting PORT)"
NAME="$(setting TEAM_NAME)"
print_invite "http://127.0.0.1:${PORT:-8787}" "$TOKEN" selfhosted "${NAME:-$TEAM}"
BIND="$(setting BIND)"
if [ "$BIND" = "0.0.0.0" ]; then
  LAN="$(ipconfig getifaddr en0 2>/dev/null || hostname -I 2>/dev/null | awk '{print $1}' || true)"
  [ -n "$LAN" ] && echo " Teammates on your network reach it at http://$LAN:${PORT:-8787} (invites from the app use this address)."
  echo " Plain HTTP: tokens cross the network unencrypted. Use --local-only on networks you don't trust."
else
  echo " Only this computer can reach it. Run again with --lan to let teammates on your network join."
fi
