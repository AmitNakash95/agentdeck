#!/usr/bin/env bash
# Starts the AgentDeck team server on this machine with Docker and prints the admin invite code.
#   ./setup.sh ["Team name"]
# Safe to run again: it keeps the same token and data. (AgentDeck's Team → Create a team → This computer does the same.)
set -euo pipefail
cd "$(dirname "$0")"
# shellcheck source=../deploy/preflight.sh
source ../deploy/preflight.sh
TEAM="${1:-AgentDeck team}"

echo "Checking tools"
need docker "install Docker Desktop from https://docker.com/products/docker-desktop"
need node "brew install node"
command -v docker >/dev/null && signed_in "docker info" "open Docker Desktop and wait until it is running"
done_preflight

if [ ! -f .env ]; then
  printf 'TEAM_TOKEN=%s\nPOSTGRES_PASSWORD=%s\nPORT=8787\nTEAM_NAME=%s\n' "$(openssl rand -hex 24)" "$(openssl rand -hex 16)" "$TEAM" > .env
  chmod 600 .env
fi
docker compose -p agentdeck up -d --build --wait
TOKEN="$(sed -n 's/^TEAM_TOKEN=\([^,]*\).*/\1/p' .env)"
PORT="$(sed -n 's/^PORT=//p' .env)"
NAME="$(sed -n 's/^TEAM_NAME=//p' .env)"
print_invite "http://127.0.0.1:${PORT:-8787}" "$TOKEN" selfhosted "${NAME:-$TEAM}"
LAN="$(ipconfig getifaddr en0 2>/dev/null || hostname -I 2>/dev/null | awk '{print $1}' || true)"
[ -n "$LAN" ] && echo " Teammates on your network reach it at http://$LAN:${PORT:-8787} (invites from the app use this address)."
