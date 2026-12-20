#!/usr/bin/env bash
# Deploys the AgentDeck team server to Google Cloud. Needs: gcloud (signed in), terraform, a project with billing.
#   ./deploy.sh <project-id> [region]
# Terraform shows each plan and asks before creating anything.
set -euo pipefail
cd "$(dirname "$0")"
# shellcheck source=../preflight.sh
source ../preflight.sh
PROJECT="${1:?usage: ./deploy.sh <project-id> [region] [\"Team name\"]}"
REGION="${2:-europe-west1}"
TEAM="${3:-AgentDeck team}"
VARS=(-var "project=$PROJECT" -var "region=$REGION" -var "team_name=$TEAM")

echo "Checking tools"
need terraform "brew install terraform"
need gcloud "brew install --cask google-cloud-sdk"
need node "brew install node"
command -v gcloud >/dev/null && signed_in "gcloud auth print-access-token" "gcloud auth login && gcloud auth application-default login"
command -v gcloud >/dev/null && signed_in "gcloud projects describe $PROJECT" "check the project id, or create one at console.cloud.google.com (billing must be on)"
done_preflight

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

print_invite "$(terraform output -raw url)" "$(terraform output -raw team_token)" gcp "$TEAM"
