#!/usr/bin/env bash
# Deploys the AgentDeck team server to AWS. Needs: aws CLI (signed in), terraform, Docker with buildx.
#   ./deploy.sh [region]
# Terraform shows each plan and asks before creating anything.
set -euo pipefail
cd "$(dirname "$0")"
REGION="${1:-eu-central-1}"
VARS=(-var "region=$REGION")

terraform init -input=false >/dev/null
echo "Step 1/3: the image registry (ECR)"
terraform apply "${VARS[@]}" -target=aws_ecr_repository.server
REGISTRY="$(terraform output -raw registry)"

echo "Step 2/3: build and push the server image (linux/arm64 for Fargate ARM)"
aws ecr get-login-password --region "$REGION" | docker login --username AWS --password-stdin "${REGISTRY%%/*}"
TAG="$(git -C ../.. rev-parse --short HEAD 2>/dev/null || date +%s)"
IMAGE="$REGISTRY:$TAG"
docker buildx build --platform linux/arm64 --tag "$IMAGE" --push ../../server

echo "Step 3/3: database, secrets, ECS service, load balancer and CloudFront (CloudFront takes a few minutes)"
terraform apply "${VARS[@]}" -var "image=$IMAGE"

echo
echo "AgentDeck team server is live. In AgentDeck open Team > AWS and enter:"
echo "  Server URL: $(terraform output -raw url)"
echo "  Team token: run 'terraform -chdir=$(pwd) output -raw team_token'"
