"""Listing fetches must stay on public addresses and end at a fixed deadline."""

from __future__ import annotations

import asyncio
import json
import os
import socket
import sys
import time

import httpx
import pytest

from app.services.smart_paste import public_network, retrieval

PAGE = b"<title>4-room HDB</title><p>217 Bishan Street 23</p><p>S$928,000</p><p>1,108 sqft, 4-room HDB for sale</p>"


def _resolve_to(monkeypatch, *addresses: str):
    async def fake_getaddrinfo(_self, _host, port, **_kwargs):
        return [(socket.AF_INET, socket.SOCK_STREAM, 6, "", (address, port)) for address in addresses]

    monkeypatch.setattr(asyncio.base_events.BaseEventLoop, "getaddrinfo", fake_getaddrinfo)


@pytest.mark.parametrize(
    "address,public",
    [
        ("8.8.8.8", True),
        ("2606:4700::1111", True),
        ("10.0.0.1", False),
        ("169.254.169.254", False),
        ("100.64.0.1", False),
        ("0.0.0.0", False),
        ("224.0.0.1", False),
        ("fd00::1", False),
        ("::ffff:169.254.169.254", False),
        ("64:ff9b::a9fe:a9fe", False),
        ("2002:a9fe:a9fe::1", False),
    ],
)
def test_public_address_check(address, public):
    assert public_network.is_public_address(address) is public


@pytest.mark.parametrize("addresses", [("169.254.169.254",), ("8.8.8.8", "10.0.0.1")])
def test_public_name_that_resolves_to_a_private_address_is_refused(monkeypatch, addresses):
    _resolve_to(monkeypatch, *addresses)
    with pytest.raises(retrieval.ListingRetrievalError) as exc_info:
        retrieval._fetch_via_http("http://listing.example.com/1")
    assert exc_info.value.code == "UNSUPPORTED_LISTING_URL"


def test_connection_is_pinned_to_the_checked_address(monkeypatch):
    _resolve_to(monkeypatch, "93.184.216.34")
    seen: list[httpx.Request] = []

    async def capture(_self, request):
        seen.append(request)
        return httpx.Response(200, headers={"content-type": "text/html"}, content=PAGE)

    monkeypatch.setattr(httpx.AsyncHTTPTransport, "handle_async_request", capture)
    result = retrieval._fetch_via_http("https://listing.example.com/1")

    assert "217 Bishan Street 23" in result.cleaned_text
    assert seen[0].url.host == "93.184.216.34"
    assert seen[0].headers["host"] == "listing.example.com"
    assert seen[0].extensions["sni_hostname"] == "listing.example.com"


@pytest.mark.parametrize("slow_part", ["headers", "body"])
def test_slow_server_is_cut_off_at_the_total_deadline(monkeypatch, slow_part):
    """Each byte arrives well inside the read timeout, so only the total limit can stop it."""

    async def drip(_reader, writer):
        if slow_part == "body":
            writer.write(b"HTTP/1.1 200 OK\r\nContent-Type: text/html\r\n\r\n")
        else:
            writer.write(b"HTTP/1.1 200 OK\r\nX-Slow: ")
        try:
            while True:
                writer.write(b"x")
                await writer.drain()
                await asyncio.sleep(0.05)
        except OSError:
            pass
        finally:
            writer.close()

    real_fetch = retrieval._fetch_page

    async def fetch_from_drip_server(_url):
        server = await asyncio.start_server(drip, "127.0.0.1", 0)
        port = server.sockets[0].getsockname()[1]
        try:
            return await real_fetch(f"http://127.0.0.1:{port}/")
        finally:
            server.close()

    monkeypatch.setattr(retrieval, "_fetch_page", fetch_from_drip_server)
    monkeypatch.setattr(retrieval, "validate_listing_url", lambda url: url)
    monkeypatch.setattr(retrieval, "PublicOnlyTransport", httpx.AsyncHTTPTransport)
    monkeypatch.setattr(retrieval, "TOTAL_FETCH_DEADLINE_SECONDS", 0.5)

    started = time.monotonic()
    with pytest.raises(retrieval.ListingRetrievalError) as exc_info:
        retrieval._fetch_via_http("http://slow.example.com/")
    assert exc_info.value.code == "LISTING_PAGE_TIMEOUT"
    assert time.monotonic() - started < 3


def test_extra_link_fetches_are_refused_instead_of_waiting(monkeypatch):
    monkeypatch.setattr(retrieval._url_fetch_slots, "acquire", lambda blocking=True: False)
    with pytest.raises(retrieval.ListingRetrievalError) as exc_info:
        retrieval.retrieve_listing_content("https://www.propertyguru.com.sg/listing/1")
    assert exc_info.value.code == "LISTING_FETCH_BUSY"
    assert exc_info.value.status_code == 503


async def _ask_proxy(payload: bytes) -> bytes:
    proxy = public_network.PublicOnlyProxy()
    port = await proxy.start()
    try:
        reader, writer = await asyncio.open_connection("127.0.0.1", port)
        writer.write(payload)
        writer.write_eof()
        answer = await asyncio.wait_for(reader.read(), 5)
        writer.close()
        return answer
    finally:
        proxy.close()


@pytest.mark.parametrize(
    "payload",
    [
        b"GET http://169.254.169.254/computeMetadata/v1/ HTTP/1.1\r\nHost: x\r\n\r\n",
        b"GET http://127.1/ HTTP/1.1\r\nHost: x\r\n\r\n",
        b"CONNECT 127.0.0.1:443 HTTP/1.1\r\n\r\n",
        b"CONNECT metadata.google.internal:80 HTTP/1.1\r\n\r\n",
        b"CONNECT 8.8.8.8:22 HTTP/1.1\r\n\r\n",
    ],
)
async def test_browser_proxy_refuses_private_destinations(payload):
    assert (await _ask_proxy(payload)).startswith(b"HTTP/1.1 403")


async def test_browser_proxy_forwards_public_requests(monkeypatch):
    received: list[bytes] = []

    async def upstream(reader, writer):
        received.append(await reader.readuntil(b"\r\n\r\n"))
        writer.write(b"HTTP/1.1 200 OK\r\nContent-Length: 2\r\n\r\nok")
        writer.close()

    server = await asyncio.start_server(upstream, "127.0.0.1", 0)
    port = server.sockets[0].getsockname()[1]

    async def allow(_host, _port):
        return ["127.0.0.1"]

    monkeypatch.setattr(public_network, "resolve_public_addresses", allow)
    try:
        answer = await _ask_proxy(
            f"GET http://listing.example.com:{port}/a?b=1 HTTP/1.1\r\n"
            "Host: listing.example.com\r\nProxy-Connection: keep-alive\r\n\r\n".encode()
        )
    finally:
        server.close()
    assert answer.endswith(b"ok")
    assert received[0].startswith(b"GET /a?b=1 HTTP/1.1\r\n")
    assert b"Host: listing.example.com" in received[0]
    assert b"Proxy-Connection" not in received[0]


def _fake_browser(monkeypatch, tmp_path, body: str):
    script = tmp_path / "fake-python"
    script.write_text(f"#!{sys.executable}\n{body}\n")
    script.chmod(0o755)
    monkeypatch.setattr(retrieval.sys, "executable", str(script))


def test_browser_process_does_not_receive_api_secrets(monkeypatch, tmp_path):
    monkeypatch.setenv("GOOGLE_MAPS_API_KEY", "secret-value")
    monkeypatch.setenv("DATABASE_URL", "postgresql://secret-value")
    _fake_browser(monkeypatch, tmp_path, "import json, os\nprint(json.dumps({'env': dict(os.environ)}))")
    seen = retrieval._run_browser_process("https://listing.example.com/")
    assert "secret-value" not in json.dumps(seen)
    assert "DATABASE_URL" not in seen["env"]


def test_stuck_browser_process_is_killed(monkeypatch, tmp_path):
    pid_file = tmp_path / "pid"
    _fake_browser(
        monkeypatch, tmp_path, f"import os, time\nopen({str(pid_file)!r}, 'w').write(str(os.getpid()))\ntime.sleep(60)"
    )
    monkeypatch.setattr(retrieval.settings, "playwright_timeout_seconds", 1)
    monkeypatch.setattr(retrieval, "BROWSER_PROCESS_OVERHEAD_SECONDS", 1)
    started = time.monotonic()
    with pytest.raises(retrieval.ListingRetrievalError):
        retrieval._fetch_via_headless_browser("https://listing.example.com/")
    assert time.monotonic() - started < 10
    with pytest.raises(ProcessLookupError):
        os.kill(int(pid_file.read_text()), 0)
