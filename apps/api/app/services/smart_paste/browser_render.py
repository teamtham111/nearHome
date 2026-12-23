"""Render one listing page in Chromium, as a separate process.

The API starts this module with ``python -m``, passes the URL on stdin and
reads one JSON object from stdout. Running it separately means that the API can
stop a stuck page at a fixed deadline, and that Chromium does not inherit the
API's secrets. Do not import application settings here.
"""

from __future__ import annotations

import asyncio
import json
import sys

from app.services.smart_paste.public_network import PublicOnlyProxy

SETTLE_MS = 1_500
USER_AGENT = (
    "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 "
    "(KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36"
)
_SKIPPED_RESOURCES = {"image", "media", "font"}


async def render(source_url: str, timeout_ms: int, max_bytes: int) -> dict[str, object]:
    from playwright.async_api import Route, async_playwright

    async def skip_heavy_resources(route: Route) -> None:
        if route.request.resource_type in _SKIPPED_RESOURCES:
            await route.abort()
        else:
            await route.continue_()

    proxy = PublicOnlyProxy()
    port = await proxy.start()
    try:
        async with async_playwright() as playwright:
            browser = await playwright.chromium.launch(
                headless=True,
                downloads_path="/tmp",
                # "<-loopback>" sends loopback addresses to the proxy too, which refuses them.
                proxy={"server": f"http://127.0.0.1:{port}", "bypass": "<-loopback>"},
                args=[
                    # Cloud Run's container sandbox requires this Chromium flag.
                    "--no-sandbox",
                    "--disable-dev-shm-usage",
                    # WebRTC and QUIC would otherwise send UDP around the proxy.
                    "--force-webrtc-ip-handling-policy=disable_non_proxied_udp",
                    "--disable-quic",
                ],
            )
            try:
                context = await browser.new_context(
                    user_agent=USER_AGENT,
                    viewport={"width": 1366, "height": 900},
                    accept_downloads=False,
                    service_workers="block",
                )
                await context.route("**/*", skip_heavy_resources)
                page = await context.new_page()
                response = await page.goto(source_url, timeout=timeout_ms, wait_until="domcontentloaded")
                # Give a short grace period for a client-side challenge/redirect to settle.
                await page.wait_for_timeout(SETTLE_MS)
                html = await page.content()
                too_large = len(html.encode("utf-8", errors="ignore")) > max_bytes
                return {
                    "url": page.url,
                    "status": response.status if response else None,
                    "too_large": too_large,
                    "html": "" if too_large else html,
                }
            finally:
                await browser.close()
    finally:
        proxy.close()


def main() -> int:
    request = json.load(sys.stdin)
    try:
        result = asyncio.run(render(request["url"], request["timeout_ms"], request["max_bytes"]))
    except Exception as exc:
        # The type is enough to diagnose; the message can contain page content.
        json.dump({"error": type(exc).__name__}, sys.stdout)
        return 1
    json.dump(result, sys.stdout)
    return 0


if __name__ == "__main__":
    sys.exit(main())
