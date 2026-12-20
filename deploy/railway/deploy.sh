#!/usr/bin/env bash
# Deploys the AgentDeck team server to Railway: the server plus a Postgres database, with an HTTPS domain.
#   ./deploy.sh ["Team name"]
# Needs the Railway CLI (brew install railway) signed in (railway login). Re-running redeploys the same project.
set -euo pipefail
cd "$(dirname "$0")"
# shellcheck source=../preflight.sh
source ../preflight.sh
TEAM="${1:-AgentDeck team}"
SERVICE=agentdeck-server

echo "Checking tools"
need railway "brew install railway"
need node "brew install node"
need openssl "brew install openssl"
command -v railway >/dev/null && signed_in "railway whoami" "railway login"
done_preflight

STATE=.railway-team # remembers the admin token between runs (git-ignored)
# shellcheck disable=SC1090 # our own state file, written below
if [ -f "$STATE" ]; then source "$STATE"; else
  TEAM_TOKEN="$(openssl rand -hex 24)"
  printf 'TEAM_TOKEN=%s\n' "$TEAM_TOKEN" > "$STATE" && chmod 600 "$STATE"
fi

cd ../../server
if ! railway status >/dev/null 2>&1; then
  echo "Creating the Railway project"
  railway init --name agentdeck
fi
if ! railway variables --service Postgres >/dev/null 2>&1; then
  echo "Adding Postgres"
  railway add --database postgres
fi
if ! railway variables --service "$SERVICE" >/dev/null 2>&1; then
  railway add --service "$SERVICE"
fi
echo "Setting the server's variables"
# shellcheck disable=SC2016 # ${{Postgres.DATABASE_URL}} is a Railway reference, expanded by Railway
railway variables --service "$SERVICE" --skip-deploys \
  --set "TEAM_TOKEN=$TEAM_TOKEN" \
  --set "TEAM_NAME=$TEAM" \
  --set "AGENTDECK_KIND=railway" \
  --set 'DATABASE_URL=${{Postgres.DATABASE_URL}}' >/dev/null
echo "Deploying (builds server/Dockerfile)"
railway up --service "$SERVICE" --ci
DOMAIN="$(railway domain --service "$SERVICE" 2>/dev/null | grep -Eo '[a-z0-9.-]+\.up\.railway\.app' | head -1)"
[ -n "$DOMAIN" ] || { echo "Deployed, but no domain found: run 'railway domain --service $SERVICE' and use that URL." >&2; exit 1; }

echo "Waiting for the server to answer"
for _ in $(seq 1 30); do curl -fs "https://$DOMAIN/health" >/dev/null && break; sleep 5; done
print_invite "https://$DOMAIN" "$TEAM_TOKEN" railway "$TEAM"
