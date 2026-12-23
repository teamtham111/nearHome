#!/usr/bin/env bash
# Build and deploy the NearHome FastAPI image to Cloud Run without printing secrets.
set -euo pipefail

require_command() {
  command -v "$1" >/dev/null 2>&1 || {
    echo "Missing required command: $1" >&2
    exit 1
  }
}

require_command gcloud

PROJECT_ID="${1:-${GOOGLE_CLOUD_PROJECT:-}}"
REGION="${CLOUD_RUN_REGION:-asia-southeast1}"
SERVICE_NAME="${CLOUD_RUN_SERVICE_NAME:-nearhome-api}"
ARTIFACT_REPOSITORY="${ARTIFACT_REGISTRY_REPOSITORY:-nearhome-api}"
RELEASE_IMAGE_NAME="${RELEASE_IMAGE_NAME:-nearhome-api}"
SERVICE_ACCOUNT="${CLOUD_RUN_SERVICE_ACCOUNT:-}"
TASK_QUEUE="${CLOUD_TASKS_QUEUE:-nearhome-enrichment}"
TASK_LOCATION="${CLOUD_TASKS_LOCATION:-$REGION}"
WORKER_URL="${ENRICHMENT_WORKER_URL:-}"
TASK_SERVICE_ACCOUNT="${CLOUD_TASKS_SERVICE_ACCOUNT_EMAIL:-}"
TASK_AUDIENCE="${CLOUD_TASKS_OIDC_AUDIENCE:-$WORKER_URL}"

: "${PROJECT_ID:?Pass a Google Cloud project ID as the first argument or set GOOGLE_CLOUD_PROJECT}"
: "${SERVICE_ACCOUNT:?Set CLOUD_RUN_SERVICE_ACCOUNT to the Cloud Run runtime service-account email}"
: "${WEB_URL:?Set WEB_URL to the exact production Vercel HTTPS origin}"
: "${CORS_ORIGINS:?Set CORS_ORIGINS to one or more exact Vercel HTTPS origins}"
: "${WORKER_URL:?Set ENRICHMENT_WORKER_URL to the private worker HTTPS URL}"
: "${TASK_SERVICE_ACCOUNT:?Set CLOUD_TASKS_SERVICE_ACCOUNT_EMAIL to the worker-invoker service account}"

DATABASE_URL_SECRET_NAME="${DATABASE_URL_SECRET_NAME:-nearhome-database-url}"
SECRET_KEY_SECRET_NAME="${SECRET_KEY_SECRET_NAME:-nearhome-secret-key}"
GOOGLE_MAPS_API_KEY_SECRET_NAME="${GOOGLE_MAPS_API_KEY_SECRET_NAME:-nearhome-google-maps-api-key}"
ONEMAP_EMAIL_SECRET_NAME="${ONEMAP_EMAIL_SECRET_NAME:-nearhome-onemap-email}"
ONEMAP_PASSWORD_SECRET_NAME="${ONEMAP_PASSWORD_SECRET_NAME:-nearhome-onemap-password}"
# Production runs Gemini; the key secret follows the provider unless set explicitly.
LLM_PROVIDER="${LLM_PROVIDER:-gemini}"
if [[ "$LLM_PROVIDER" == "gemini" ]]; then
  LLM_API_KEY_SECRET_NAME="${LLM_API_KEY_SECRET_NAME:-${GEMINI_API_KEY_SECRET_NAME:-nearhome-gemini-api-key}}"
else
  LLM_API_KEY_SECRET_NAME="${LLM_API_KEY_SECRET_NAME:-${GROQ_API_KEY_SECRET_NAME:-nearhome-groq-api-key}}"
fi
LLM_MODEL="${LLM_MODEL:-}"
if [[ -z "$LLM_MODEL" ]]; then
  if [[ "$LLM_PROVIDER" == "gemini" ]]; then
    LLM_MODEL="gemini-3.8-flash"
  else
    LLM_MODEL="openai/gpt-oss-20b"
  fi
fi
if [[ -z "${LLM_BASE_URL:-}" ]]; then
  if [[ "$LLM_PROVIDER" == "gemini" ]]; then
    LLM_BASE_URL="https://generativelanguage.googleapis.com/v1beta/openai/"
  else
    LLM_BASE_URL="https://api.groq.com/openai/v1"
  fi
fi
EGRESS_DIAGNOSTICS_TOKEN_SECRET_NAME="${EGRESS_DIAGNOSTICS_TOKEN_SECRET_NAME:-nearhome-egress-diagnostics-token}"

gcloud config set project "$PROJECT_ID" >/dev/null
gcloud services enable \
  run.googleapis.com \
  artifactregistry.googleapis.com \
  cloudbuild.googleapis.com \
  secretmanager.googleapis.com \
  cloudtasks.googleapis.com

if ! gcloud artifacts repositories describe "$ARTIFACT_REPOSITORY" --location "$REGION" >/dev/null 2>&1; then
  gcloud artifacts repositories create "$ARTIFACT_REPOSITORY" \
    --repository-format=docker \
    --location "$REGION" \
    --description="NearHome Cloud Run API images"
fi

required_secrets=(
  "$DATABASE_URL_SECRET_NAME"
  "$SECRET_KEY_SECRET_NAME"
  "$GOOGLE_MAPS_API_KEY_SECRET_NAME"
  "$ONEMAP_EMAIL_SECRET_NAME"
  "$ONEMAP_PASSWORD_SECRET_NAME"
  "$LLM_API_KEY_SECRET_NAME"
)
for secret_name in "${required_secrets[@]}"; do
  gcloud secrets describe "$secret_name" >/dev/null
  gcloud secrets add-iam-policy-binding "$secret_name" \
    --member="serviceAccount:$SERVICE_ACCOUNT" \
    --role="roles/secretmanager.secretAccessor" \
    --quiet >/dev/null
done

# Optional: Mapbox token for saved-place driving journeys. Without it those
# journeys show as unavailable; nothing falls back to a paid provider.
MAPBOX_TOKEN_SECRET_NAME="${MAPBOX_TOKEN_SECRET_NAME:-nearhome-mapbox-access-token}"
OPTIONAL_SECRET_MAPPINGS=""
if gcloud secrets describe "$MAPBOX_TOKEN_SECRET_NAME" >/dev/null 2>&1; then
  gcloud secrets add-iam-policy-binding "$MAPBOX_TOKEN_SECRET_NAME" \
    --member="serviceAccount:$SERVICE_ACCOUNT" \
    --role="roles/secretmanager.secretAccessor" \
    --quiet >/dev/null
  OPTIONAL_SECRET_MAPPINGS=",MAPBOX_ACCESS_TOKEN=$MAPBOX_TOKEN_SECRET_NAME:latest"
fi

RELEASE_SHA="$(git rev-parse HEAD)"
IMAGE="$REGION-docker.pkg.dev/$PROJECT_ID/$ARTIFACT_REPOSITORY/$RELEASE_IMAGE_NAME:${RELEASE_SHA:0:12}"
# The API Dockerfile lives in the monorepo, not at the repository root. Use
# the explicit Cloud Build definition so Cloud Build receives the entire
# context (including reference fixtures) while building the correct file.
gcloud builds submit . --config cloudbuild.yaml --substitutions="_IMAGE=$IMAGE,_GIT_SHA=$RELEASE_SHA"
IMAGE_DIGEST="$(gcloud artifacts docker images describe "$IMAGE" --format='value(image_summary.digest)')"
if [[ -z "$IMAGE_DIGEST" ]]; then
  echo "Could not resolve immutable digest for release image: $IMAGE" >&2
  exit 1
fi
DEPLOY_IMAGE="${IMAGE%@*}@${IMAGE_DIGEST}"

SECRET_MAPPINGS="DATABASE_URL=$DATABASE_URL_SECRET_NAME:latest,SECRET_KEY=$SECRET_KEY_SECRET_NAME:latest,GOOGLE_MAPS_API_KEY=$GOOGLE_MAPS_API_KEY_SECRET_NAME:latest,ONEMAP_EMAIL=$ONEMAP_EMAIL_SECRET_NAME:latest,ONEMAP_PASSWORD=$ONEMAP_PASSWORD_SECRET_NAME:latest,LLM_API_KEY=$LLM_API_KEY_SECRET_NAME:latest$OPTIONAL_SECRET_MAPPINGS"
if gcloud secrets describe "$EGRESS_DIAGNOSTICS_TOKEN_SECRET_NAME" >/dev/null 2>&1; then
  gcloud secrets add-iam-policy-binding "$EGRESS_DIAGNOSTICS_TOKEN_SECRET_NAME" \
    --member="serviceAccount:$SERVICE_ACCOUNT" --role="roles/secretmanager.secretAccessor" --quiet >/dev/null
  SECRET_MAPPINGS+=",EGRESS_DIAGNOSTICS_TOKEN=$EGRESS_DIAGNOSTICS_TOKEN_SECRET_NAME:latest"
fi
ENV_VARS="^|^APP_ENV=production|DEMO_MODE=false|LOG_LEVEL=INFO|JOB_EXECUTION_MODE=cloud_tasks|GCP_PROJECT_ID=$PROJECT_ID|CLOUD_TASKS_LOCATION=$TASK_LOCATION|CLOUD_TASKS_QUEUE=$TASK_QUEUE|ENRICHMENT_WORKER_URL=$WORKER_URL|CLOUD_TASKS_SERVICE_ACCOUNT_EMAIL=$TASK_SERVICE_ACCOUNT|CLOUD_TASKS_OIDC_AUDIENCE=$TASK_AUDIENCE|CLOUD_TASKS_DISPATCH_DEADLINE_SECONDS=600|MAX_ENRICHMENT_JOB_ATTEMPTS=3|ENRICHMENT_JOB_STALE_SECONDS=660|MAX_CONCURRENT_ENRICHMENTS=1|ENABLE_PLAYWRIGHT_FALLBACK=true|PLAYWRIGHT_TIMEOUT_SECONDS=25|PLAYWRIGHT_MAX_CONCURRENCY=1|SMART_PASTE_MAX_CONCURRENT_URL_FETCHES=2|LLM_PROVIDER=$LLM_PROVIDER|LLM_MODEL=$LLM_MODEL|LLM_BASE_URL=$LLM_BASE_URL|ENABLE_EGRESS_DIAGNOSTICS=false|DATABASE_POOL_SIZE=3|DATABASE_MAX_OVERFLOW=5|DATABASE_POOL_RECYCLE_SECONDS=300|WEB_URL=$WEB_URL|CORS_ORIGINS=$CORS_ORIGINS"

gcloud run deploy "$SERVICE_NAME" \
  --image "$DEPLOY_IMAGE" \
  --region "$REGION" \
  --service-account "$SERVICE_ACCOUNT" \
  --allow-unauthenticated \
  --execution-environment gen2 \
  --min-instances 0 \
  --max-instances 1 \
  --cpu 1 \
  --memory 2Gi \
  --concurrency 4 \
  --timeout 600 \
  --cpu-throttling \
  --set-env-vars "$ENV_VARS" \
  --set-secrets "$SECRET_MAPPINGS"

SERVICE_URL="$(gcloud run services describe "$SERVICE_NAME" --region "$REGION" --format='value(status.url)')"
echo "NearHome API deployed: $SERVICE_URL"
echo "Release image: $DEPLOY_IMAGE"
echo "Set NEXT_PUBLIC_API_BASE_URL=$SERVICE_URL in Vercel, then set WEB_URL/CORS_ORIGINS to the final Vercel URL and redeploy."
