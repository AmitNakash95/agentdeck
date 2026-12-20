#!/usr/bin/env bash
# Deploys the AgentDeck team server to Google Cloud. Needs: gcloud (signed in), terraform, a project with billing.
#   ./deploy.sh <project-id> [region]
# Terraform shows each plan and asks before creating anything.
set -euo pipefail
cd "$(dirname "$0")"
PROJECT="${1:?usage: ./deploy.sh <project-id> [region]}"
REGION="${2:-europe-west1}"
VARS=(-var "project=$PROJECT" -var "region=$REGION")

terraform init -input=false >/dev/null
echo "Step 1/3: APIs and the image registry"
terraform apply "${VARS[@]}" -target=google_artifact_registry_repository.agentdeck
REGISTRY="$(terraform output -raw registry)"

echo "Step 2/3: build the server image in Cloud Build (no local Docker needed)"
TAG="$(git -C ../.. rev-parse --short HEAD 2>/dev/null || date +%s)"
IMAGE="$REGISTRY/server:$TAG"
gcloud builds submit ../../server --project "$PROJECT" --region "$REGION" --tag "$IMAGE"

echo "Step 3/3: database, secrets and the Cloud Run service"
terraform apply "${VARS[@]}" -var "image=$IMAGE"

echo
echo "AgentDeck team server is live. In AgentDeck open Team > Google Cloud and enter:"
echo "  Server URL: $(terraform output -raw url)"
echo "  Team token: run 'terraform -chdir=$(pwd) output -raw team_token'"
