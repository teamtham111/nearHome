#!/bin/sh
# Start OSRM on localhost, load the OneMap credentials from the mounted secret, run the measurement task.
set -e
if [ -f /secrets/onemap/env ]; then set -a; . /secrets/onemap/env; set +a; fi
LD_LIBRARY_PATH=/opt/osrm-lib osrm-routed --algorithm mld --max-alternatives 3 --port 5000 \
  /osrm/singapore.osrm > /tmp/osrm.log 2>&1 &
for _ in $(seq 1 60); do
  python -c "import urllib.request as u; u.urlopen('http://localhost:5000/route/v1/driving/103.82,1.35;103.83,1.36?overview=false', timeout=2)" \
    >/dev/null 2>&1 && break
  sleep 1
done
exec python -m app.jobs.cloud_measure
