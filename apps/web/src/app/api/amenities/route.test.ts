import { describe, expect, it } from "vitest";

import { POST } from "./route";

const ask = (body: string) => POST(new Request("http://localhost/api/amenities", { method: "POST", body }));

describe("POST /api/amenities", () => {
  it("answers for each flat, in order", async () => {
    const response = await ask(JSON.stringify({ addresses: ["Blk 206 Serangoon Central, Singapore", "not an address"] }));
    expect(response.status).toBe(200);
    const { flats } = await response.json();
    expect(flats[0].groups.shopping.list.map((place: { name: string }) => place.name)).toContain("NEX");
    expect(flats[1]).toBeNull();
  });

  it("rejects a bad request", async () => {
    expect((await ask(JSON.stringify({ addresses: ["Blk 1"], mode: "fly" }))).status).toBe(400);
    expect((await ask("nope")).status).toBe(400);
    expect((await ask(JSON.stringify({ addresses: [] }))).status).toBe(400);
  });
});
