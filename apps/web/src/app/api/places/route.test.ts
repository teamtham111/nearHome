import { describe, expect, it } from "vitest";

import { POST } from "./route";

const ask = (body: string) => POST(new Request("http://localhost/api/places", { method: "POST", body }));

describe("POST /api/places", () => {
  it("answers every place for each flat, in order", async () => {
    const response = await ask(JSON.stringify({ flats: [{ address: "11 Holland Drive" }, { address: "not an address" }] }));
    expect(response.status).toBe(200);
    const body = await response.json();
    expect(body.flats[0]).toHaveLength(body.places.length);
    expect(body.flats[1]).toBeNull();
  });

  it("rejects a bad request", async () => {
    expect((await ask("nope")).status).toBe(400);
    expect((await ask(JSON.stringify({ flats: [] }))).status).toBe(400);
  });
});
