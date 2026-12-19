#!/usr/bin/env bash
# Assemble a small Docker build context for the Public Transport job. Usage: stage-pt.sh <out-dir>
set -euo pipefail
OUT="$1"; ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
rm -rf "$OUT" && mkdir -p "$OUT/data_pipeline" "$OUT/apps/api"
cp "$ROOT"/deploy/cloud-job/{Dockerfile.pt,entrypoint-pt.sh,requirements.txt} "$OUT/"
# The reference data the Public Transport engine reads; the 90 MB transactions file and the drive graph are not needed.
rsync -a --exclude hdb_transactions.json --exclude singapore-drive.graphml "$ROOT/data_pipeline/fixtures" "$OUT/data_pipeline/"
rsync -a --exclude tests --exclude __pycache__ "$ROOT/apps/api/app" "$OUT/apps/api/"
du -sh "$OUT"
