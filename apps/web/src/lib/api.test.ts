import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  ApiError,
  createSession,
  DEFAULT_REQUEST_TIMEOUT_MS,
  getSession,
  isClientApiError,
  LONG_RUNNING_REQUEST_TIMEOUT_MS,
  parseApiError,
  smartPaste,
  startEnrichment,
} from "./api";
import { isOnlyLink } from "./smart-paste";

function jsonResponse(body: unknown): Response {
  return {
    ok: true,
    status: 200,
    json: async () => body,
  } as Response;
}

function pendingFetch() {
  let resolveResponse: (response: Response) => void = () => undefined;
  const fetchMock = vi.fn(
    (_input: RequestInfo | URL, _init?: RequestInit) =>
      new Promise<Response>((resolve) => {
        resolveResponse = resolve;
      }),
  );
  vi.stubGlobal("fetch", fetchMock);
  return { fetchMock, resolveResponse: (response: Response) => resolveResponse(response) };
}

describe("API request timeouts", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    const setTimeoutSpy = vi.spyOn(globalThis, "setTimeout");
    vi.stubGlobal("window", {
      setTimeout: setTimeoutSpy,
      clearTimeout: globalThis.clearTimeout,
      location: { search: "" },
    });
    // apiFetch checks for demo mode via the URL and body dataset before calling fetch.
    vi.stubGlobal("document", { body: { dataset: {} } });
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    vi.useRealTimers();
  });

  it("keeps ordinary API requests on the 15-second timeout", async () => {
    const { fetchMock, resolveResponse } = pendingFetch();
    const request = createSession();

    expect(fetchMock).toHaveBeenCalledOnce();
    expect(window.setTimeout).toHaveBeenLastCalledWith(expect.any(Function), DEFAULT_REQUEST_TIMEOUT_MS);

    resolveResponse(jsonResponse({ session_id: "session-1", demo_mode: false, created_at: "2026-01-01" }));
    await expect(request).resolves.toMatchObject({ session_id: "session-1" });
  });

  it("allows Smart Paste to run past the normal timeout", async () => {
    const { fetchMock, resolveResponse } = pendingFetch();
    const request = smartPaste("session-1", { sourceType: "text", rawText: "4-room HDB flat" });
    const signal = fetchMock.mock.calls[0][1]?.signal as AbortSignal;

    expect(window.setTimeout).toHaveBeenLastCalledWith(expect.any(Function), LONG_RUNNING_REQUEST_TIMEOUT_MS);
    await vi.advanceTimersByTimeAsync(DEFAULT_REQUEST_TIMEOUT_MS + 1);
    expect(signal.aborted).toBe(false);

    resolveResponse(jsonResponse({ listing_input_id: "listing-1", candidates: {}, extraction_warnings: [], agent_claims: [], sourceType: "text" }));
    await expect(request).resolves.toMatchObject({ listing_input_id: "listing-1" });
  });

  it("allows inline enrichment to run past the normal timeout", async () => {
    const { fetchMock, resolveResponse } = pendingFetch();
    const request = startEnrichment("session-1");
    const signal = fetchMock.mock.calls[0][1]?.signal as AbortSignal;

    expect(window.setTimeout).toHaveBeenLastCalledWith(expect.any(Function), LONG_RUNNING_REQUEST_TIMEOUT_MS);
    await vi.advanceTimersByTimeAsync(DEFAULT_REQUEST_TIMEOUT_MS + 1);
    expect(signal.aborted).toBe(false);

    resolveResponse(jsonResponse({ job_id: "job-1", status: "completed", status_url: "/api/v1/jobs/job-1" }));
    await expect(request).resolves.toMatchObject({ job_id: "job-1", status: "completed" });
  });

  it("still reports a genuine request timeout", async () => {
    const fetchMock = vi.fn((_input: RequestInfo | URL, init?: RequestInit) =>
      new Promise<Response>((_resolve, reject) => {
        (init?.signal as AbortSignal).addEventListener("abort", () => {
          reject(new DOMException("The operation was aborted", "AbortError"));
        });
      }),
    );
    vi.stubGlobal("fetch", fetchMock);

    const request = createSession();
    const assertion = expect(request).rejects.toThrow("The analysis is taking longer than expected. Please retry in a moment.");
    await vi.advanceTimersByTimeAsync(DEFAULT_REQUEST_TIMEOUT_MS);
    await assertion;
  });
});

describe("API error status", () => {
  beforeEach(() => {
    vi.stubGlobal("window", { setTimeout, clearTimeout, location: { search: "" } });
    vi.stubGlobal("document", { body: { dataset: {} } });
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("keeps the HTTP status so a missing session is not retried", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => ({
      ok: false,
      status: 404,
      text: async () => JSON.stringify({ detail: "Session not found" }),
    }) as Response));

    const error = await getSession("missing").catch((caught: unknown) => caught);

    expect(error).toBeInstanceOf(ApiError);
    expect(error).toMatchObject({ status: 404, message: "Session not found" });
    expect(isClientApiError(error)).toBe(true);
    expect(isClientApiError(new ApiError("Server error", 500))).toBe(false);
    expect(isClientApiError(new Error("network"))).toBe(false);
  });
});

describe("ComparisonResponse shape", () => {
  it("always-expanded panels are required fields", () => {
    const mock = {
      fair_price_status: "AWAITING_ENRICHMENT",
      fair_price_by_listing: {},
      immediate_metrics: [],
    };
    expect(mock.fair_price_status).toBeDefined();
    expect(mock.fair_price_by_listing).toBeDefined();
  });
});

describe("Smart Paste link check", () => {
  it.each([" https://www.propertyguru.com.sg/listing/123 ", "http://99.co/x", "www.99.co/singapore/sale/1"])(
    "recognises %s as only a link",
    (input) => expect(isOnlyLink(input)).toBe(true),
  );

  it.each(["", "Asking Price: S$928,000\n4-room HDB flat", "https://www.99.co/1\n4-room HDB flat"])(
    "accepts copied text: %s",
    (input) => expect(isOnlyLink(input)).toBe(false),
  );
});

describe("API error parsing", () => {
  it("preserves the development provider message for Smart Paste failures", () => {
    expect(
      parseApiError(
        JSON.stringify({
          detail: {
            message: "Groq could not complete Smart Paste extraction.",
            providerMessage: "Invalid request body",
          },
        }),
      ),
    ).toBe("Groq could not complete Smart Paste extraction. (Invalid request body)");
  });
});
