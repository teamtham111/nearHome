#!/usr/bin/env bash
# Assemble a minimal Docker build context for the cloud measurement job. Usage: stage.sh <osrm-data-dir> <out-dir>
set -euo pipefail
OSRM="$1"; OUT="$2"; ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
rm -rf "$OUT" && mkdir -p "$OUT/osrm" "$OUT/data_pipeline/fixtures" "$OUT/apps/api"
cp "$ROOT"/deploy/cloud-job/{Dockerfile,entrypoint.sh,requirements.txt} "$OUT/"
for f in "$OSRM"/singapore.osrm*; do cp "$f" "$OUT/osrm/"; done
for f in sla_major_roads.geojson sla_osm_major_road_mapping.json hdb_carparks.json singapore-drive.graphml; do
  cp "$ROOT/data_pipeline/fixtures/$f" "$OUT/data_pipeline/fixtures/"
done
rsync -a --exclude tests --exclude __pycache__ "$ROOT/apps/api/app" "$OUT/apps/api/"
du -sh "$OUT"
