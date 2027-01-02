import { describe, expect, it } from "vitest";
import { flatName, flatType } from "./flat-name";

describe("flatName", () => {
  it.each([
    ["470 Segar Road", "470", "Segar Road"],
    ["Blk 470 Segar Road · 4-room", "470", "Segar Road"],
    ["BLOCK 206A Serangoon Central, #08-123, Singapore 550206", "206A", "Serangoon Central"],
    ["Segar Road, Blk 470", "470", "Segar Road"],
    ["470, Segar Road", "470", "Segar Road"],
    ["Ang Mo Kio Ave 3 S(560123)", "", "Ang Mo Kio Ave 3"],
  ])("reads %s", (name, number, street) => {
    expect(flatName(name)).toMatchObject({ number, street });
  });
  it("keeps a name it can't read", () => expect(flatName("My flat").short).toBe("My flat"));
});

it("writes flat types the same way", () => {
  expect([flatType("4 ROOM"), flatType("5-room"), flatType("EXECUTIVE"), flatType(null)]).toEqual(["4-room", "5-room", "Executive", ""]);
});
