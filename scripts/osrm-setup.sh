#!/usr/bin/env bash
# Build and run a local OSRM (MLD, car profile) on a Singapore OpenStreetMap extract.
# Needs Docker. Usage: scripts/osrm-setup.sh [data-dir]   (default: ~/osrm-data)
# The API reads OSRM_BASE_URL (default http://localhost:5000).
set -euo pipefail
DIR="${1:-$HOME/osrm-data}"
mkdir -p "$DIR" && cd "$DIR"
[ -f singapore.osm.pbf ] || curl -fsSL -o singapore.osm.pbf https://download.openstreetmap.fr/extracts/asia/singapore.osm.pbf
IMG=osrm/osrm-backend
docker run --rm -v "$PWD:/data" $IMG osrm-extract -p /opt/car.lua /data/singapore.osm.pbf
docker run --rm -v "$PWD:/data" $IMG osrm-partition /data/singapore.osrm
docker run --rm -v "$PWD:/data" $IMG osrm-customize /data/singapore.osrm
docker rm -f nearhome-osrm >/dev/null 2>&1 || true
docker run -d --name nearhome-osrm -p 5000:5000 -v "$PWD:/data" $IMG osrm-routed --algorithm mld --max-alternatives 3 /data/singapore.osrm
