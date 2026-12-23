FROM python:3.12-slim

ARG GIT_SHA=unknown
ENV GIT_SHA=${GIT_SHA}

WORKDIR /app

RUN apt-get update && apt-get install -y --no-install-recommends libpq-dev gcc && rm -rf /var/lib/apt/lists/*

COPY apps/api/pyproject.toml apps/api/
COPY apps/api/app apps/api/app
COPY apps/api/alembic apps/api/alembic
COPY apps/api/alembic.ini apps/api/
# Enrichment uses curated, repository-managed fixtures at runtime. Keep these
# in the immutable image so production never silently loses evidence data.
COPY data_pipeline/fixtures data_pipeline/fixtures
# Live workers must contain an immutable, graph-versioned Major Road mapping.
# A missing artifact is a deployment error, never a request-time fallback.
RUN test -s /app/data_pipeline/fixtures/sla_major_roads.geojson && \
    test -s /app/data_pipeline/fixtures/singapore-drive.graphml && \
    test -s /app/data_pipeline/fixtures/sla_osm_major_road_mapping.json
COPY scripts/start-api.sh scripts/start-api.sh

WORKDIR /app/apps/api

RUN pip install --no-cache-dir -e .
# Build the immutable fair-price artifact once. Runtime inference only loads
# this file and falls back to comparable evidence if it is incompatible.
RUN mkdir -p /app/model-artifacts/fair-price && \
    FAIR_PRICE_MODEL_ARTIFACT_PATH=/app/model-artifacts/fair-price \
    python -m app.engines.fair_price_catboost train --artifact-dir /app/model-artifacts/fair-price
ENV FAIR_PRICE_MODEL_ARTIFACT_PATH=/app/model-artifacts/fair-price
# Smart Paste's headless-browser fallback (for pages that block plain HTTP fetches).
# Installed outside /root so the unprivileged browser user can run it.
ENV PLAYWRIGHT_BROWSERS_PATH=/opt/playwright-browsers
RUN playwright install --with-deps chromium
# The browser opens pages chosen by visitors, so it runs as its own user, which
# cannot read the API process's environment (and the keys in it).
RUN useradd --system --user-group --no-create-home --shell /usr/sbin/nologin nearhome-browser
ENV PLAYWRIGHT_RUN_AS_USER=nearhome-browser
RUN chmod +x /app/scripts/start-api.sh
ENV TMPDIR=/tmp

EXPOSE 8080
CMD ["/app/scripts/start-api.sh"]
