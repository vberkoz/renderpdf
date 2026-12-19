#!/bin/bash

set -e

export AWS_PAGER=""

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ROOT_DIR="$(cd "${SCRIPT_DIR}/.." && pwd)"
TEMPLATE_FILE="${ROOT_DIR}/infra/cloudformation.yaml"
PARAMETERS_FILE="${ROOT_DIR}/parameters.json"
FALLBACK_PARAMETERS_FILE="${ROOT_DIR}/infra/parameters.json"
ECR_LIFECYCLE_POLICY_FILE="${ROOT_DIR}/infra/ecr-lifecycle-policy.json"

STACK_NAME="renderpdf"
ANALYTICS_FUNCTION_NAME="${STACK_NAME}-analytics-node"
PADDLE_ROTATOR_FUNCTION_NAME="${STACK_NAME}-paddle-key-rotator"
WEBHOOK_WORKER_FUNCTION_NAME="${STACK_NAME}-webhook-worker"
ACCOUNT_LINKER_FUNCTION_NAME="${STACK_NAME}-account-linker"
REGION="us-east-1"
PROFILE="basil"
ACCOUNT_ID=$(aws sts get-caller-identity --profile ${PROFILE} --query Account --output text)
ECR_REPO="${ACCOUNT_ID}.dkr.ecr.${REGION}.amazonaws.com/${STACK_NAME}"
# CloudFormation sends templates <= 51,200 bytes inline. Larger templates are
# uploaded here by the CLI; this private bucket already exists with the stack.
CFN_ARTIFACT_BUCKET="${STACK_NAME}-packages-${ACCOUNT_ID}"
CFN_ARTIFACT_PREFIX="cloudformation"

push_image_with_retry() {
  local image="$1"
  local attempt=1
  local max_attempts=3

  while true; do
    if docker push "${image}"; then
      return 0
    fi

    if [ "${attempt}" -ge "${max_attempts}" ]; then
      return 1
    fi

    local delay=$((attempt * 5))
    echo "Push failed for ${image}; retrying in ${delay}s..."
    sleep "${delay}"
    attempt=$((attempt + 1))
  done
}

echo "Building Docker image..."
cd "${ROOT_DIR}/api"
docker build --platform linux/amd64 -t ${STACK_NAME}:latest .

echo "Building auth Lambda images..."
cd "${ROOT_DIR}/auth"
docker build --platform linux/amd64 -f Dockerfile.authorizer -t ${STACK_NAME}-authorizer:latest .
docker build --platform linux/amd64 -f Dockerfile.apikeys -t ${STACK_NAME}-apikeys:latest .

ANALYTICS_ZIP="$(mktemp -t renderpdf-analytics.XXXXXX).zip"
WEBHOOKS_ZIP="$(mktemp -t renderpdf-webhooks.XXXXXX).zip"
ACCOUNT_LINKER_ZIP="$(mktemp -t renderpdf-account-linker.XXXXXX).zip"
BATCH_BUILD_DIR="$(mktemp -d -t renderpdf-batch-build.XXXXXX)"
BATCH_ZIP="$(mktemp -t renderpdf-batch.XXXXXX).zip"
trap 'rm -rf "${ANALYTICS_ZIP}" "${WEBHOOKS_ZIP}" "${ACCOUNT_LINKER_ZIP}" "${BATCH_ZIP}" "${BATCH_BUILD_DIR}"' EXIT
echo "Packaging lightweight Go batch ZIP Lambda..."
cd "${ROOT_DIR}/api"
CGO_ENABLED=0 GOOS=linux GOARCH=amd64 go build -tags lambda.norpc -ldflags="-s -w" -o "${BATCH_BUILD_DIR}/bootstrap" .
chmod 755 "${BATCH_BUILD_DIR}/bootstrap"
zip -q -j "${BATCH_ZIP}" "${BATCH_BUILD_DIR}/bootstrap"
echo "Packaging native Node.js analytics Lambda..."
cd "${ROOT_DIR}/analytics"
zip -q -j "${ANALYTICS_ZIP}" *.js package.json -x "*.test.js" "test-*.js"
echo "Packaging webhook worker Lambda..."
cd "${ROOT_DIR}/webhooks"
zip -q -j "${WEBHOOKS_ZIP}" index.js
echo "Packaging Cognito account-linker Lambda..."
cd "${ROOT_DIR}/auth/account-linker"
zip -q -j "${ACCOUNT_LINKER_ZIP}" index.js

echo "Creating ECR repository if not exists..."
aws ecr describe-repositories --repository-names ${STACK_NAME} --region ${REGION} --profile ${PROFILE} 2>/dev/null || \
  aws ecr create-repository --repository-name ${STACK_NAME} --region ${REGION} --profile ${PROFILE}

aws ecr describe-repositories --repository-names ${STACK_NAME}-authorizer --region ${REGION} --profile ${PROFILE} 2>/dev/null || \
  aws ecr create-repository --repository-name ${STACK_NAME}-authorizer --region ${REGION} --profile ${PROFILE}

aws ecr describe-repositories --repository-names ${STACK_NAME}-apikeys --region ${REGION} --profile ${PROFILE} 2>/dev/null || \
  aws ecr create-repository --repository-name ${STACK_NAME}-apikeys --region ${REGION} --profile ${PROFILE}

echo "Applying ECR image retention policy..."
for repository in "${STACK_NAME}" "${STACK_NAME}-authorizer" "${STACK_NAME}-apikeys"; do
  aws ecr put-lifecycle-policy \
    --repository-name "${repository}" \
    --lifecycle-policy-text "file://${ECR_LIFECYCLE_POLICY_FILE}" \
    --region ${REGION} \
    --profile ${PROFILE}
done

echo "Logging into ECR..."
aws ecr get-login-password --region ${REGION} --profile ${PROFILE} | docker login --username AWS --password-stdin ${ECR_REPO}

echo "Tagging and pushing image..."
docker tag ${STACK_NAME}:latest ${ECR_REPO}:latest
push_image_with_retry "${ECR_REPO}:latest"

docker tag ${STACK_NAME}-authorizer:latest ${ACCOUNT_ID}.dkr.ecr.${REGION}.amazonaws.com/${STACK_NAME}-authorizer:latest
push_image_with_retry "${ACCOUNT_ID}.dkr.ecr.${REGION}.amazonaws.com/${STACK_NAME}-authorizer:latest"

docker tag ${STACK_NAME}-apikeys:latest ${ACCOUNT_ID}.dkr.ecr.${REGION}.amazonaws.com/${STACK_NAME}-apikeys:latest
push_image_with_retry "${ACCOUNT_ID}.dkr.ecr.${REGION}.amazonaws.com/${STACK_NAME}-apikeys:latest"

LAMBDA_ARTIFACT_BUCKET="${STACK_NAME}-pdfs-${ACCOUNT_ID}"
LAMBDA_BATCH_ZIP_KEY="lambda/batch-bootstrap.zip"
echo "Uploading lightweight Go batch ZIP artifact to s3://${LAMBDA_ARTIFACT_BUCKET}/${LAMBDA_BATCH_ZIP_KEY}..."
aws s3 cp "${BATCH_ZIP}" "s3://${LAMBDA_ARTIFACT_BUCKET}/${LAMBDA_BATCH_ZIP_KEY}" \
  --region ${REGION} \
  --profile ${PROFILE}

echo "Deploying CloudFormation stack..."
if [ -f "${PARAMETERS_FILE}" ]; then
  aws cloudformation deploy \
    --template-file "${TEMPLATE_FILE}" \
    --s3-bucket "${CFN_ARTIFACT_BUCKET}" \
    --s3-prefix "${CFN_ARTIFACT_PREFIX}" \
    --stack-name ${STACK_NAME} \
    --capabilities CAPABILITY_IAM \
    --region ${REGION} \
    --profile ${PROFILE} \
    --parameter-overrides "file://${PARAMETERS_FILE}"
elif [ -f "${FALLBACK_PARAMETERS_FILE}" ]; then
  aws cloudformation deploy \
    --template-file "${TEMPLATE_FILE}" \
    --s3-bucket "${CFN_ARTIFACT_BUCKET}" \
    --s3-prefix "${CFN_ARTIFACT_PREFIX}" \
    --stack-name ${STACK_NAME} \
    --capabilities CAPABILITY_IAM \
    --region ${REGION} \
    --profile ${PROFILE} \
    --parameter-overrides "file://${FALLBACK_PARAMETERS_FILE}"
else
  aws cloudformation deploy \
    --template-file "${TEMPLATE_FILE}" \
    --s3-bucket "${CFN_ARTIFACT_BUCKET}" \
    --s3-prefix "${CFN_ARTIFACT_PREFIX}" \
    --stack-name ${STACK_NAME} \
    --capabilities CAPABILITY_IAM \
    --region ${REGION} \
    --profile ${PROFILE}
fi

echo "Deploying API Gateway prod stage..."
REST_API_ID=$(aws cloudformation describe-stack-resources \
  --stack-name ${STACK_NAME} \
  --logical-resource-id RestApi \
  --region ${REGION} \
  --profile ${PROFILE} \
  --query 'StackResources[0].PhysicalResourceId' \
  --output text)
if [ -n "${REST_API_ID}" ] && [ "${REST_API_ID}" != "None" ]; then
  aws apigateway create-deployment \
    --rest-api-id "${REST_API_ID}" \
    --stage-name prod \
    --description "Automated deployment from scripts/deploy.sh" \
    --region ${REGION} \
    --profile ${PROFILE} \
    --query 'id' \
    --output text
fi

echo "Updating Lambda function with new image..."
aws lambda update-function-code \
  --function-name ${STACK_NAME}-generate \
  --image-uri ${ECR_REPO}:latest \
  --region ${REGION} \
  --profile ${PROFILE} \
  --query 'LastUpdateStatus' \
  --output text

aws lambda update-function-code \
  --function-name ${STACK_NAME}-trial-generate \
  --image-uri ${ECR_REPO}:latest \
  --region ${REGION} \
  --profile ${PROFILE} \
  --query 'LastUpdateStatus' \
  --output text

aws lambda update-function-code \
  --function-name "${STACK_NAME}-batch-worker" \
  --image-uri ${ECR_REPO}:latest \
  --region ${REGION} \
  --profile ${PROFILE} \
  --query 'LastUpdateStatus' \
  --output text 2>/dev/null || echo "${STACK_NAME}-batch-worker not yet created"

for function_name in ${STACK_NAME}-batch-reconciler-zip ${STACK_NAME}-batch-outbox-dispatcher-zip; do
  aws lambda update-function-code \
    --function-name "${function_name}" \
    --zip-file "fileb://${BATCH_ZIP}" \
    --region ${REGION} \
    --profile ${PROFILE} \
    --query 'LastUpdateStatus' \
    --output text 2>/dev/null || echo "${function_name} not yet created"
done

aws lambda update-function-code \
  --function-name ${STACK_NAME}-authorizer \
  --image-uri ${ACCOUNT_ID}.dkr.ecr.${REGION}.amazonaws.com/${STACK_NAME}-authorizer:latest \
  --region ${REGION} \
  --profile ${PROFILE} \
  --query 'LastUpdateStatus' \
  --output text 2>/dev/null || echo "Authorizer function not yet created"

aws lambda update-function-code \
  --function-name ${STACK_NAME}-apikeys \
  --image-uri ${ACCOUNT_ID}.dkr.ecr.${REGION}.amazonaws.com/${STACK_NAME}-apikeys:latest \
  --region ${REGION} \
  --profile ${PROFILE} \
  --query 'LastUpdateStatus' \
  --output text 2>/dev/null || echo "API keys function not yet created"

aws lambda update-function-code \
  --function-name ${ANALYTICS_FUNCTION_NAME} \
  --zip-file fileb://${ANALYTICS_ZIP} \
  --region ${REGION} \
  --profile ${PROFILE} \
  --query 'LastUpdateStatus' \
  --output text 2>/dev/null || echo "Analytics function not yet created"

aws lambda update-function-code \
  --function-name ${PADDLE_ROTATOR_FUNCTION_NAME} \
  --zip-file fileb://${ANALYTICS_ZIP} \
  --region ${REGION} \
  --profile ${PROFILE} \
  --query 'LastUpdateStatus' \
  --output text 2>/dev/null || echo "Paddle key rotator function not yet created"

aws lambda update-function-code \
  --function-name ${WEBHOOK_WORKER_FUNCTION_NAME} \
  --zip-file fileb://${WEBHOOKS_ZIP} \
  --region ${REGION} \
  --profile ${PROFILE} \
  --query 'LastUpdateStatus' \
  --output text 2>/dev/null || echo "Webhook worker function not yet created"

aws lambda update-function-code \
  --function-name ${ACCOUNT_LINKER_FUNCTION_NAME} \
  --zip-file fileb://${ACCOUNT_LINKER_ZIP} \
  --region ${REGION} \
  --profile ${PROFILE} \
  --query 'LastUpdateStatus' \
  --output text 2>/dev/null || echo "Account linker function not yet created"

echo "Waiting for Lambda update to complete..."
aws lambda wait function-updated \
  --function-name ${STACK_NAME}-generate \
  --region ${REGION} \
  --profile ${PROFILE}

aws lambda wait function-updated \
  --function-name ${STACK_NAME}-trial-generate \
  --region ${REGION} \
  --profile ${PROFILE}

for function_name in ${STACK_NAME}-batch-worker ${STACK_NAME}-batch-reconciler-zip ${STACK_NAME}-batch-outbox-dispatcher-zip; do
  aws lambda wait function-updated \
    --function-name "${function_name}" \
    --region ${REGION} \
    --profile ${PROFILE} 2>/dev/null || true
done

aws lambda wait function-updated \
  --function-name ${ANALYTICS_FUNCTION_NAME} \
  --region ${REGION} \
  --profile ${PROFILE} 2>/dev/null || true

aws lambda wait function-updated \
  --function-name ${PADDLE_ROTATOR_FUNCTION_NAME} \
  --region ${REGION} \
  --profile ${PROFILE} 2>/dev/null || true

aws lambda wait function-updated \
  --function-name ${WEBHOOK_WORKER_FUNCTION_NAME} \
  --region ${REGION} \
  --profile ${PROFILE} 2>/dev/null || true

aws lambda wait function-updated \
  --function-name ${ACCOUNT_LINKER_FUNCTION_NAME} \
  --region ${REGION} \
  --profile ${PROFILE} 2>/dev/null || true

echo "Getting stack outputs..."
WEBSITE_BUCKET=$(aws cloudformation describe-stacks --stack-name ${STACK_NAME} --region ${REGION} --profile ${PROFILE} --query 'Stacks[0].Outputs[?OutputKey==`WebsiteBucketName`].OutputValue' --output text 2>/dev/null || echo "")
CLOUDFRONT_ID=$(aws cloudformation describe-stacks --stack-name ${STACK_NAME} --region ${REGION} --profile ${PROFILE} --query 'Stacks[0].Outputs[?OutputKey==`CloudFrontDistributionId`].OutputValue' --output text 2>/dev/null || echo "")
if [ -z "$WEBSITE_BUCKET" ]; then
  echo "Error: Could not find WebsiteBucketName in stack outputs"
  exit 1
fi

if [ -n "$WEBSITE_BUCKET" ]; then
  echo "Deploying landing page to S3..."
  aws s3 sync "${ROOT_DIR}/landing/" s3://${WEBSITE_BUCKET}/ --profile ${PROFILE} --cache-control "no-cache" --follow-symlinks
  echo "Deploying dashboard app to main site..."
  aws s3 sync "${ROOT_DIR}/dashboard/" s3://${WEBSITE_BUCKET}/app/ --profile ${PROFILE} --cache-control "no-cache" --follow-symlinks
  echo "Removing retired static UI objects from S3..."
  for retired_prefix in "waitlist/" "app/admin/" "app/stats/"; do
    aws s3 rm "s3://${WEBSITE_BUCKET}/${retired_prefix}" --recursive --profile ${PROFILE} >/dev/null 2>&1 || true
  done
  for retired_key in "styles/waitlist.css" "styles/stats.css" "app/debug.html"; do
    aws s3 rm "s3://${WEBSITE_BUCKET}/${retired_key}" --profile ${PROFILE} >/dev/null 2>&1 || true
  done
fi

if [ -n "$CLOUDFRONT_ID" ]; then
  echo "Invalidating landing CloudFront cache..."
  aws cloudfront create-invalidation --distribution-id ${CLOUDFRONT_ID} --paths "/*" --profile ${PROFILE} --query 'Invalidation.Id' --output text
fi

echo "Deployment complete!"
aws cloudformation describe-stacks --stack-name ${STACK_NAME} --region ${REGION} --profile ${PROFILE} --query 'Stacks[0].Outputs' --output json
