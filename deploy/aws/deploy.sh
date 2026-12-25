#!/usr/bin/env bash
# Deploys the AgentDeck team server to AWS. Needs: aws CLI (signed in), terraform, Docker with buildx.
#   ./deploy.sh [region]
# Terraform shows each plan and asks before creating anything.
set -euo pipefail
cd "$(dirname "$0")"
# shellcheck source=../preflight.sh
source ../preflight.sh
REGION="${1:-eu-central-1}"
TEAM="${2:-AgentDeck team}"
VARS=(-var "region=$REGION" -var "team_name=$TEAM")

echo "Checking tools"
need terraform "brew install terraform"
need aws "brew install awscli"
need docker "install Docker Desktop from https://docker.com/products/docker-desktop"
need node "brew install node"
command -v aws >/dev/null && signed_in "aws sts get-caller-identity" "aws configure   (or aws sso login)"
command -v docker >/dev/null && signed_in "docker info" "open Docker Desktop and wait until it is running"
done_preflight

terraform init -input=false >/dev/null
echo "Step 1/3: the image registry (ECR)"
terraform apply "${VARS[@]}" -target=aws_ecr_repository.server
REGISTRY="$(terraform output -raw registry)"

echo "Step 2/3: build and push the server image (linux/arm64 for Fargate ARM)"
aws ecr get-login-password --region "$REGION" | docker login --username AWS --password-stdin "${REGISTRY%%/*}"
# Tags cannot be reused (the registry is immutable), so deploying a commit again needs a new one.
TAG="$(git -C ../.. rev-parse --short HEAD 2>/dev/null || echo image)-$(date +%s)"
IMAGE="$REGISTRY:$TAG"
docker buildx build --platform linux/arm64 --tag "$IMAGE" --push ../../server

echo "Step 3/3: database, secrets, ECS service, load balancer and CloudFront (CloudFront takes a few minutes)"
terraform apply "${VARS[@]}" -var "image=$IMAGE"

echo "Waiting for CloudFront to answer (can take a few minutes)"
for _ in $(seq 1 60); do curl -fs "$(terraform output -raw url)/health" >/dev/null && break; sleep 10; done
print_invite "$(terraform output -raw url)" "$(terraform output -raw team_token)" aws "$TEAM"
