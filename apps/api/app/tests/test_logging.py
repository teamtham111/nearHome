"""Provider tokens in request addresses must not reach the logs."""

import logging

import httpx

from app.core.logging import configure_logging


def test_request_addresses_are_not_logged(caplog):
    httpx_logger = logging.getLogger("httpx")
    previous = httpx_logger.level
    try:
        configure_logging()
        with caplog.at_level(logging.INFO), httpx.Client(
            transport=httpx.MockTransport(lambda _request: httpx.Response(200))
        ) as client:
            client.get("https://api.mapbox.com/directions", params={"access_token": "secret-value"})
    finally:
        httpx_logger.setLevel(previous)
    assert "secret-value" not in caplog.text
