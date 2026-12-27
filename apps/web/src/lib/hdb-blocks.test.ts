import { describe, expect, it } from "vitest";

import raw from "@/data/hdb-blocks.json";
import { hdbBlock, locateBlock, type BlockBook } from "@/lib/hdb-blocks";

const real = raw as unknown as BlockBook;

const small: BlockBook = {
  blocks: { "HOME STREET": { "1A": [1.3, 103.8] } },
  postal: { "123456": "1A|HOME STREET" },
};

describe("hdbBlock", () => {
  it("reads the block and street however the listing writes them", () => {
    for (const address of ["Blk 291 Bukit Batok East Avenue 6", "291 BT BATOK EAST AVE 6, Singapore 650291", "Block 291, Bt Batok East Ave 6"]) {
      expect(hdbBlock(address)).toEqual({ block: "291", street: "BUKIT BATOK EAST AVENUE 6" });
    }
    expect(hdbBlock("8 St. George's Lane")).toEqual({ block: "8", street: "SAINT GEORGES LANE" });
    expect(hdbBlock("420 D Northshore Drive")?.block).toBe("420D");
    expect(hdbBlock("Orchard Road")).toBeNull();
  });
});

describe("locateBlock", () => {
  it("uses the block and street, then the postal code", () => {
    expect(locateBlock(small, "1A Home St")).toEqual([1.3, 103.8]);
    expect(locateBlock(small, "Some Condo Name, Singapore 123456")).toEqual([1.3, 103.8]);
    expect(locateBlock(small, "2 Home Street")).toBeNull();
  });

  it("finds every HDB block in the data file by its address", () => {
    const missed = Object.entries(real.blocks).flatMap(([street, blocks]) =>
      Object.keys(blocks).filter((block) => locateBlock(real, `Blk ${block} ${street}`) !== blocks[block]).map((block) => `${block} ${street}`));
    expect(missed).toEqual([]);
    expect(Object.keys(real.postal).length).toBeGreaterThan(10_000);
  });
});
