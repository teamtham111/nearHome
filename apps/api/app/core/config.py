"""Application configuration and production safety checks."""

import re
from pathlib import Path
from urllib.parse import urlparse

from pydantic import field_validator
from pydantic_settings import BaseSettings, SettingsConfigDict

# Repo root .env — works whether API is started from repo root or apps/api
_REPO_ROOT = Path(__file__).resolve().parents[4]
_ENV_FILE = _REPO_ROOT / ".env"
# apps/api/.env (gitignored) may hold provider tokens such as MAPBOX_ACCESS_TOKEN;
# it is read after the repo-root file, so its values win.
_API_ENV_FILE = Path(__file__).resolve().parents[2] / ".env"
_ENV_FILES = tuple(str(p) for p in (_ENV_FILE, _API_ENV_FILE) if p.exists())


class Settings(BaseSettings):
    model_config = SettingsConfigDict(
        env_file=_ENV_FILES or ".env",
        env_file_encoding="utf-8",
        extra="ignore",
    )

    app_env: str = "development"
    demo_mode: bool = True
    log_level: str = "INFO"
    # Injected when the immutable container image is built. It deliberately
    # has a safe fallback so health checks never fail for a locally built image.
    git_sha: str = "unknown"
    api_host: str = "0.0.0.0"
    api_port: int = 8080
    web_url: str = "http://localhost:3000"
    # Support both common loopback browser URLs for local development. Deployments
    # should override this with their exact frontend origin(s).
    cors_origins: str = "http://localhost:3000,http://127.0.0.1:3000"

    database_url: str = "postgresql+psycopg://nearhome:nearhome@localhost:5432/nearhome"
    database_pool_size: int = 3
    database_max_overflow: int = 2
    database_pool_recycle_seconds: int = 300
    redis_url: str = ""
    route_cache_namespace: str = "nearhome:routes:v1"
    route_request_concurrency: int = 4
    # Pause before the single retry of a failed routing request. The benchmark
    # job can afford to wait for a rate-limited provider to recover; a user
    # waiting on a live listing cannot.
    route_retry_pause_seconds_benchmark: float = 5.0
    route_retry_pause_seconds_live: float = 0.5
    job_execution_mode: str = "inline"
    max_concurrent_enrichments: int = 1
    gcp_project_id: str = ""
    cloud_tasks_location: str = "asia-southeast1"
    cloud_tasks_queue: str = "nearhome-enrichment"
    enrichment_worker_url: str = ""
    cloud_tasks_service_account_email: str = ""
    cloud_tasks_oidc_audience: str = ""
    cloud_tasks_dispatch_deadline_seconds: int = 600
    max_enrichment_job_attempts: int = 3
    enrichment_job_stale_seconds: int = 660

    enable_playwright_fallback: bool = True
    playwright_timeout_seconds: int = 25
    playwright_max_concurrency: int = 1
    # System user for the browser process. Set in the API image, where the API
    # runs as root; empty runs the browser as the current user.
    playwright_run_as_user: str = ""
    # Listing links fetched at the same time. Keep it below Cloud Run's
    # concurrency so slow pages always leave room for other requests.
    smart_paste_max_concurrent_url_fetches: int = 2
    # Disabled by default. When explicitly enabled on a tagged test revision,
    # this exposes only fixed, non-sensitive egress diagnostics behind a token.
    enable_egress_diagnostics: bool = False
    egress_diagnostics_token: str = ""

    google_maps_api_key: str = ""
    fair_price_model_artifact_path: str = ""
    onemap_email: str = ""
    onemap_password: str = ""
    # OneMap documents 250 requests/minute; keep a conservative spacing.
    onemap_min_request_interval_seconds: float = 0.3
    # Self-hosted OSRM (car profile) for free route-flexibility measurements.
    osrm_base_url: str = "http://localhost:5000"
    # Mapbox Directions (driving-traffic) for peak-hour delay. The hard cap is
    # per calendar month and per process-independent counter file; the free
    # tier is 100,000 requests a month, so the default pilot cap is far below it.
    mapbox_access_token: str = ""
    mapbox_monthly_request_cap: int = 1000
    mapbox_request_counter_path: str = "cache/mapbox_request_counter.json"
    # Minimum spacing between Mapbox requests in one process (Directions allows 300/minute per token).
    mapbox_min_request_interval_seconds: float = 0.25
    # Offline major-road artifacts. The build pipeline obtains the official
    # SLA geometry and OSM graph; enrichment must never download either.
    sla_major_roads_path: str = ""
    singapore_drive_graph_path: str = ""
    sla_osm_major_road_mapping_path: str = ""
    lta_account_key: str = ""
    # The legacy Groq settings stay available so existing deployments continue to work.
    llm_provider: str = "groq"
    llm_api_key: str = ""
    llm_model: str = ""
    llm_base_url: str = ""
    groq_api_key: str = ""
    groq_model: str = "openai/gpt-oss-20b"

    @property
    def effective_llm_api_key(self) -> str:
        if self.llm_api_key:
            return self.llm_api_key
        return self.groq_api_key if self.llm_provider.casefold() == "groq" else ""

    @property
    def effective_llm_model(self) -> str:
        if self.llm_model:
            return self.llm_model
        if self.llm_provider.casefold() == "gemini":
            return "gemini-3.8-flash"
        return self.groq_model

    @property
    def effective_llm_base_url(self) -> str:
        if self.llm_base_url:
            return self.llm_base_url
        if self.llm_provider.casefold() == "gemini":
            return "https://generativelanguage.googleapis.com/v1beta/openai/"
        return "https://api.groq.com/openai/v1"

    # Official HDB/data.gov.sg carpark sources. The availability feed is
    # public, but an optional data.gov.sg key raises production rate limits.
    data_gov_sg_api_key: str = ""
    hdb_carpark_availability_url: str = "https://api.data.gov.sg/v1/transport/carpark-availability"
    hdb_carpark_availability_cache_seconds: int = 60
    hdb_carpark_availability_stale_minutes: int = 15
    hdb_carpark_history_min_samples: int = 5
    hdb_carpark_static_source_updated_at: str | None = None

    # Block-level location features and benchmarks (docs/location-benchmarks.md).
    # Set BLOCK_FEATURE_REUSE_ENABLED=false to return to per-listing calculation.
    block_feature_reuse_enabled: bool = True
    # Stored block results are reused this long; after that the first listing
    # in the block recalculates with OneMap (free). Long enough that the
    # nationwide run only needs repeating every few months.
    block_feature_max_age_days_public_transport: int = 90
    block_feature_max_age_days_driving: int = 7
    block_feature_max_age_days_driving_baseline: int = 90
    # A stored block result that is incomplete because routing requests failed
    # is re-measured by later ``measure`` runs, at most this many attempts in
    # total (the first calculation counts), then left as incomplete evidence.
    block_feature_max_incomplete_attempts: int = 3
    # Google route-flexibility and peak-delay evidence for shortlisted homes.
    # true = request them from Google for each block (cached 7 days).
    # Off by default: listings read route flexibility (OSRM) and peak delay
    # (Mapbox) precomputed per block, so no paid routing call is made.
    google_driving_evidence_enabled: bool = False
    # off: no benchmark data in API responses; shadow: computed and returned
    # alongside the current scores but not displayed; on: displayed.
    location_benchmark_display: str = "shadow"

    smart_paste_prompt_version: str = "1.0.0"
    smart_paste_schema_version: str = "1.0.0"
    smart_paste_pipeline_version: str = "1.0.0"

    secret_key: str = "dev-secret-change-in-production"
    rate_limit_per_minute: int = 60
    # Per-session daily caps on the two endpoints that start paid calls. They
    # stop one visitor from using up the shared free allowance; the hard
    # stop for each provider is the monthly/daily usage counter below.
    smart_paste_daily_cap_per_session: int = 15
    enrichment_daily_cap_per_session: int = 10
    # The same limits per network address, across all of its comparisons, so
    # starting new comparisons does not reset them. Higher than the session
    # caps because homes and mobile networks share one address.
    smart_paste_daily_cap_per_client: int = 60
    enrichment_daily_cap_per_client: int = 40

    # Hard usage counters for metered providers (app/services/provider_usage.py).
    # Each request is counted in the database *before* it is sent, and once a
    # cap is reached the call is refused instead of being billed. Defaults sit
    # at about 80% of each provider's free allowance (checked 2026-12-18):
    #   Google Routes Compute Routes: 10,000 Essentials / 5,000 Pro a month.
    #     Every request is counted against the smaller Pro allowance because a
    #     request's SKU depends on options such as traffic awareness.
    #   Google Compute Route Matrix: billed per element (origins x destinations).
    #   Google Places: 10,000 Autocomplete / Place Details Essentials a month.
    #   Gemini Flash free tier: about 20 requests a day. Raise this only when
    #   the key is on a model or tier with a larger free allowance.
    # A cap of 0 refuses every call to that provider; a negative cap counts
    # requests (for /api/v1/provider-usage) without limiting them.
    google_routes_monthly_request_cap: int = 4000
    google_route_matrix_monthly_element_cap: int = 4000
    google_places_monthly_request_cap: int = 8000
    # Unlimited by default: the Gemini key is on prepaid credit, so spend is
    # bounded by the balance. Set e.g. 16 to stay inside the Flash free tier.
    llm_daily_request_cap: int = -1
    # Mapbox gives 100,000 free requests a month across the account. The
    # nationwide block run keeps its own cap (MAPBOX_MONTHLY_REQUEST_CAP and the
    # per-task caps); saved-place drives get this share.
    mapbox_journeys_monthly_request_cap: int = 30000
    # The Places endpoints are not used by the web app (address search goes
    # through OneMap), so they are switched off unless explicitly enabled.
    places_endpoints_enabled: bool = False

    # Saved-place journeys: "free" routes transit through OneMap and driving
    # through Mapbox typical traffic; "google" uses the Google route matrix.
    journey_routing_provider: str = "free"
    # Saved-place journeys (personal important locations) are reused for the
    # same home location, destination, mode and departure for this many days.
    journey_cache_max_age_days: int = 14
    # Smart Paste reuses the extraction of an identical listing text for this
    # many days instead of calling the LLM again. 0 turns reuse off.
    smart_paste_reuse_days: int = 30

    requirement_rule_version: str = "1.0.0"
    scoring_version: str = "2.0.0"
    recommendation_rule_version: str = "1.0.0"

    @field_validator("database_url")
    @classmethod
    def normalize_postgres_driver(cls, value: str) -> str:
        """Use the installed psycopg v3 driver for ordinary Supabase URLs."""
        if value.startswith("postgres://"):
            return "postgresql+psycopg://" + value.removeprefix("postgres://")
        if value.startswith("postgresql://"):
            return "postgresql+psycopg://" + value.removeprefix("postgresql://")
        return value

    @property
    def cors_origin_list(self) -> list[str]:
        return [o.strip() for o in self.cors_origins.split(",") if o.strip()]

    @property
    def is_production(self) -> bool:
        return self.app_env.casefold() == "production"

    @property
    def release_sha(self) -> str:
        return self.git_sha.strip() or "unknown"

    def validate_production(self) -> None:
        """Fail closed when a production process is configured unsafely.

        Values themselves are deliberately never included in the error text or
        application logs.  This runs before the API begins accepting traffic.
        """
        problems: list[str] = []
        if self.job_execution_mode not in {"inline", "arq", "cloud_tasks"}:
            problems.append("JOB_EXECUTION_MODE must be inline, arq, or cloud_tasks")
        if self.job_execution_mode == "arq" and not self.redis_url:
            problems.append("REDIS_URL is required when JOB_EXECUTION_MODE=arq")
        if self.cloud_tasks_dispatch_deadline_seconds < 15:
            problems.append("CLOUD_TASKS_DISPATCH_DEADLINE_SECONDS must be at least 15")
        if self.max_enrichment_job_attempts < 1:
            problems.append("MAX_ENRICHMENT_JOB_ATTEMPTS must be at least 1")
        if self.enrichment_job_stale_seconds <= self.cloud_tasks_dispatch_deadline_seconds:
            problems.append("ENRICHMENT_JOB_STALE_SECONDS must exceed the Cloud Tasks dispatch deadline")
        if self.max_concurrent_enrichments < 1:
            problems.append("MAX_CONCURRENT_ENRICHMENTS must be at least 1")
        if self.route_request_concurrency < 1:
            problems.append("ROUTE_REQUEST_CONCURRENCY must be at least 1")
        if self.smart_paste_max_concurrent_url_fetches < 1:
            problems.append("SMART_PASTE_MAX_CONCURRENT_URL_FETCHES must be at least 1")
        if self.playwright_timeout_seconds < 1 or self.playwright_max_concurrency < 1:
            problems.append("Playwright timeout and concurrency must both be at least 1")
        if not self.is_production:
            if problems:
                raise RuntimeError("Invalid runtime configuration: " + "; ".join(problems))
            return

        if self.demo_mode:
            problems.append("DEMO_MODE must be false")
        if not re.fullmatch(r"[0-9a-f]{40}", self.release_sha, flags=re.IGNORECASE):
            problems.append("GIT_SHA must be the full 40-character commit SHA when APP_ENV=production")
        if self.secret_key == "dev-secret-change-in-production" or len(self.secret_key) < 32:
            problems.append("SECRET_KEY must be a unique value of at least 32 characters")
        if not self.web_url.startswith("https://"):
            problems.append("WEB_URL must be the HTTPS production frontend origin")
        if not self.cors_origin_list:
            problems.append("CORS_ORIGINS must contain the production frontend origin")
        for origin in self.cors_origin_list:
            parsed = urlparse(origin)
            if parsed.scheme != "https" or not parsed.netloc or parsed.hostname in {"localhost", "127.0.0.1"}:
                problems.append("CORS_ORIGINS must contain only explicit HTTPS non-local origins")
                break
        if self.web_url.rstrip("/") not in {origin.rstrip("/") for origin in self.cors_origin_list}:
            problems.append("CORS_ORIGINS must include WEB_URL")
        if _is_loopback_url(self.database_url):
            problems.append("DATABASE_URL must not point to a loopback host")
        if not self.google_maps_api_key:
            problems.append("GOOGLE_MAPS_API_KEY is required when APP_ENV=production")
        if not self.onemap_email or not self.onemap_password:
            problems.append("ONEMAP_EMAIL and ONEMAP_PASSWORD are required when APP_ENV=production")
        if not self.effective_llm_api_key:
            problems.append("LLM_API_KEY (or legacy GROQ_API_KEY) is required when APP_ENV=production")
        if self.job_execution_mode != "cloud_tasks":
            problems.append("JOB_EXECUTION_MODE must be cloud_tasks when APP_ENV=production")
        required_task_settings = {
            "GCP_PROJECT_ID": self.gcp_project_id,
            "CLOUD_TASKS_LOCATION": self.cloud_tasks_location,
            "CLOUD_TASKS_QUEUE": self.cloud_tasks_queue,
            "ENRICHMENT_WORKER_URL": self.enrichment_worker_url,
            "CLOUD_TASKS_SERVICE_ACCOUNT_EMAIL": self.cloud_tasks_service_account_email,
        }
        for name, value in required_task_settings.items():
            if not value:
                problems.append(f"{name} is required when APP_ENV=production")
        if self.enrichment_worker_url and not self.enrichment_worker_url.startswith("https://"):
            problems.append("ENRICHMENT_WORKER_URL must be an HTTPS URL")
        if self.enable_egress_diagnostics and len(self.egress_diagnostics_token) < 32:
            problems.append(
                "EGRESS_DIAGNOSTICS_TOKEN must be a unique value of at least 32 characters when diagnostics are enabled"
            )

        if problems:
            raise RuntimeError("Invalid production configuration: " + "; ".join(problems))


def _is_loopback_url(value: str) -> bool:
    """Return whether a connection URL is visibly targeted at this machine."""
    hostname = urlparse(value).hostname
    return hostname in {"localhost", "127.0.0.1", "::1"}


settings = Settings()
