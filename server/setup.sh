#!/usr/bin/env bash
# Starts the AgentDeck team server on this machine with Docker and prints the admin invite code.
#   ./setup.sh ["Team name"] [--lan | --local-only]
#   --lan         teammates on this network can reach it (plain HTTP: only on a network you trust)
#   --local-only  only this computer (the default for a new server)
# Safe to run again: it keeps the same token and data. (AgentDeck's Team → Create a team → This computer does the same.)
# A second server on the same computer (a test, another team): give it its own name and port, or it replaces the first:
#   AGENTDECK_PROJECT=agentdeck-test PORT=8790 ./setup.sh "Test team"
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
command -v docker >/dev/null && signed_in "docker info" "open Docker Desktop and wait until it is running"
done_preflight

if [ ! -f .env ]; then
  printf 'TEAM_TOKEN=%s\nPOSTGRES_PASSWORD=%s\nPORT=%s\nTEAM_NAME=%s\nBIND=%s\n' "$(openssl rand -hex 24)" "$(openssl rand -hex 16)" "${PORT:-8787}" "$TEAM" "${BIND_WANTED:-127.0.0.1}" > .env
  chmod 600 .env
elif ! grep -q '^BIND=' .env; then
  # Servers set up before BIND existed listened on the network: keep that unless told otherwise.
  echo "BIND=${BIND_WANTED:-0.0.0.0}" >> .env
elif [ -n "$BIND_WANTED" ]; then
  tmp="$(mktemp)"; sed "s/^BIND=.*/BIND=$BIND_WANTED/" .env > "$tmp" && cat "$tmp" > .env && rm -f "$tmp"
fi
docker compose -p "$PROJECT" up -d --build --wait
TOKEN="$(sed -n 's/^TEAM_TOKEN=\([^,]*\).*/\1/p' .env)"
PORT="$(sed -n 's/^PORT=//p' .env)"
NAME="$(sed -n 's/^TEAM_NAME=//p' .env)"
print_invite "http://127.0.0.1:${PORT:-8787}" "$TOKEN" selfhosted "${NAME:-$TEAM}"
BIND="$(sed -n 's/^BIND=//p' .env)"
if [ "$BIND" = "0.0.0.0" ]; then
  LAN="$(ipconfig getifaddr en0 2>/dev/null || hostname -I 2>/dev/null | awk '{print $1}' || true)"
  [ -n "$LAN" ] && echo " Teammates on your network reach it at http://$LAN:${PORT:-8787} (invites from the app use this address)."
  echo " Plain HTTP: tokens cross the network unencrypted. Use --local-only on networks you don't trust."
else
  echo " Only this computer can reach it. Run again with --lan to let teammates on your network join."
fi
