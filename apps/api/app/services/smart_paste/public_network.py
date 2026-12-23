"""Keep listing-page fetches on the public internet.

A hostname is only trusted after it has been resolved: every address it
resolves to must be public, and the connection is then opened to that exact
address, so a second DNS answer cannot redirect it (DNS rebinding).

This module must not import application settings. It is also used by the
browser process, which deliberately runs without the API's secrets.
"""

from __future__ import annotations

import asyncio
import ipaddress
import socket
from contextlib import suppress
from urllib.parse import urlsplit

import httpx

ALLOWED_PORTS = frozenset({80, 443})
MAX_PROXY_HEADER_BYTES = 64 * 1024
CONNECT_TIMEOUT_SECONDS = 10.0

_NAT64_NETWORK = ipaddress.ip_network("64:ff9b::/96")
_BLOCKED_HOSTNAME_SUFFIXES = (".local", ".localhost", ".internal")


class BlockedDestinationError(Exception):
    """The destination is not a public internet address."""


def is_public_address(value: str) -> bool:
    try:
        ip = ipaddress.ip_address(value.split("%", 1)[0])
    except ValueError:
        return False
    if isinstance(ip, ipaddress.IPv6Address):
        if ip.ipv4_mapped is not None:
            return is_public_address(str(ip.ipv4_mapped))
        # Transition ranges embed an IPv4 address that could be private.
        if ip.sixtofour is not None or ip.teredo is not None or ip in _NAT64_NETWORK:
            return False
    return ip.is_global and not ip.is_multicast and not ip.is_reserved


def is_blocked_hostname(hostname: str) -> bool:
    """Reject destinations that are visibly not public, without using DNS."""
    host = hostname.lower().rstrip(".")
    if not host or host.endswith(_BLOCKED_HOSTNAME_SUFFIXES):
        return True
    if ":" in host:
        return not is_public_address(host)
    # The system resolver also accepts short, decimal, octal and hex IPv4
    # spellings (127.1, 2130706433, 0x7f000001), so read them the same way.
    try:
        return not is_public_address(socket.inet_ntoa(socket.inet_aton(host)))
    except (OSError, UnicodeError):
        pass
    # Single-label names (localhost, metadata) only exist on private networks.
    return "." not in host


async def resolve_public_addresses(hostname: str, port: int) -> list[str]:
    """Resolve a hostname, refusing it if any of its addresses is not public."""
    if port not in ALLOWED_PORTS or is_blocked_hostname(hostname):
        raise BlockedDestinationError(hostname)
    infos = await asyncio.get_running_loop().getaddrinfo(hostname, port, type=socket.SOCK_STREAM)
    addresses = list(dict.fromkeys(str(info[4][0]) for info in infos))
    if not addresses or not all(is_public_address(address) for address in addresses):
        raise BlockedDestinationError(hostname)
    # IPv4 first: Cloud Run has no outbound IPv6 by default.
    return sorted(addresses, key=lambda address: ":" in address)


class PublicOnlyTransport(httpx.AsyncHTTPTransport):
    """HTTP transport that connects only to verified public addresses."""

    async def handle_async_request(self, request: httpx.Request) -> httpx.Response:
        hostname = request.url.host
        port = request.url.port or (443 if request.url.scheme == "https" else 80)
        try:
            addresses = await resolve_public_addresses(hostname, port)
        except (OSError, UnicodeError) as exc:
            raise httpx.ConnectError("Name resolution failed", request=request) from exc
        # The Host header is already set from the original URL. The TLS name
        # is passed explicitly so certificates are checked against the hostname.
        pinned = httpx.Request(
            request.method,
            request.url.copy_with(host=addresses[0]),
            headers=request.headers,
            stream=request.stream,
            extensions={**request.extensions, "sni_hostname": request.url.raw_host.decode("ascii")},
        )
        return await super().handle_async_request(pinned)


class PublicOnlyProxy:
    """Loopback proxy that gives the browser access to public addresses only.

    Every browser connection passes through here, including redirects, frames,
    scripts and WebSockets, which in-page request interception does not fully
    cover.
    """

    def __init__(self) -> None:
        self._server: asyncio.Server | None = None

    async def start(self) -> int:
        self._server = await asyncio.start_server(self._handle, "127.0.0.1", 0, limit=MAX_PROXY_HEADER_BYTES)
        return int(self._server.sockets[0].getsockname()[1])

    def close(self) -> None:
        if self._server is not None:
            self._server.close()

    async def _handle(self, reader: asyncio.StreamReader, writer: asyncio.StreamWriter) -> None:
        upstream: asyncio.StreamWriter | None = None
        try:
            head = await reader.readuntil(b"\r\n\r\n")
            request_line, *header_lines = head[:-4].split(b"\r\n")
            method, target, version = request_line.decode("latin-1").split(" ", 2)
            is_tunnel = method.upper() == "CONNECT"
            parsed = urlsplit(f"//{target}" if is_tunnel else target)
            if not parsed.hostname or (not is_tunnel and parsed.scheme != "http"):
                raise BlockedDestinationError(target)
            port = parsed.port or (443 if is_tunnel else 80)
            addresses = await resolve_public_addresses(parsed.hostname, port)
            upstream_reader, upstream = await asyncio.wait_for(
                asyncio.open_connection(addresses[0], port), CONNECT_TIMEOUT_SECONDS
            )
            if is_tunnel:
                writer.write(b"HTTP/1.1 200 Connection Established\r\n\r\n")
            else:
                path = (parsed.path or "/") + (f"?{parsed.query}" if parsed.query else "")
                kept = [
                    line
                    for line in header_lines
                    if line.split(b":", 1)[0].strip().lower() not in {b"connection", b"proxy-connection"}
                ]
                # One request per connection, so a reused connection can never
                # carry a request meant for a different, unchecked host.
                lines = [f"{method} {path} {version}".encode("latin-1"), *kept, b"Connection: close"]
                upstream.write(b"\r\n".join(lines) + b"\r\n\r\n")
            await asyncio.gather(_pipe(reader, upstream), _pipe(upstream_reader, writer))
        except BlockedDestinationError:
            writer.write(b"HTTP/1.1 403 Forbidden\r\nContent-Length: 0\r\nConnection: close\r\n\r\n")
        except (OSError, ValueError, TimeoutError, asyncio.IncompleteReadError, asyncio.LimitOverrunError):
            writer.write(b"HTTP/1.1 502 Bad Gateway\r\nContent-Length: 0\r\nConnection: close\r\n\r\n")
        finally:
            for stream in (upstream, writer):
                if stream is not None:
                    with suppress(OSError):
                        stream.close()


async def _pipe(reader: asyncio.StreamReader, writer: asyncio.StreamWriter) -> None:
    with suppress(OSError):
        while chunk := await reader.read(64 * 1024):
            writer.write(chunk)
            await writer.drain()
        if writer.can_write_eof():
            writer.write_eof()
