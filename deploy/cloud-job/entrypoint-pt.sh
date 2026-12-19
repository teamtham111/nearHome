#!/bin/sh
# Load the OneMap credentials from the mounted secret and run the Public Transport measurement task.
set -e
if [ -f /secrets/onemap/env ]; then set -a; . /secrets/onemap/env; set +a; fi
exec python -m app.jobs.cloud_measure
