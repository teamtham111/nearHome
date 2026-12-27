/** The most flats the map and amenity routes answer for at once. */
export const MAX_FLATS = 5;

/** The data file built by data_pipeline/build_hdb_blocks.py: every block's [latitude, longitude], by street and block number. */
export interface BlockBook {
  blocks: Record<string, Record<string, [number, number]>>;
  postal: Record<string, string>;
}

// Mirrors apps/api/app/utils/hdb_address.py, which wrote the keys in the data file.
const STREET_WORDS: Record<string, string> = {
  AVE: "AVENUE", AV: "AVENUE", RD: "ROAD", DR: "DRIVE", ST: "STREET", CTRL: "CENTRAL", CRES: "CRESCENT", CL: "CLOSE",
  JLN: "JALAN", LOR: "LORONG", LN: "LANE", PL: "PLACE", TER: "TERRACE", UPP: "UPPER", BT: "BUKIT", KG: "KAMPONG",
  TG: "TANJONG", NTH: "NORTH", STH: "SOUTH", CWEALTH: "COMMONWEALTH", MKT: "MARKET", PK: "PARK", HTS: "HEIGHTS",
  GDNS: "GARDENS", CTR: "CENTRE", SQ: "SQUARE", BLVD: "BOULEVARD", HWY: "HIGHWAY", WK: "WALK",
};

/** The block number and full street name in an HDB address, or null. */
export function hdbBlock(address: string): { block: string; street: string } | null {
  const tokens = address
    .normalize("NFKC")
    .toUpperCase()
    .replace(/['\u2018\u2019\u02bc\u02bb`]/g, "")
    .replace(/[^A-Z0-9\- ]/g, " ")
    .trim()
    .split(/\s+/);
  if (tokens[0] === "BLK" || tokens[0] === "BLOCK") tokens.shift();
  if (!tokens.length || !/^(\d+[A-Z]?|\d+-[A-Z])$/.test(tokens[0])) return null;
  let block = (tokens.shift() as string).replace("-", "");
  if (/^[A-Z]$/.test(tokens[0] ?? "")) block += tokens.shift();
  const street = tokens
    .filter((token) => token !== "SINGAPORE" && !/^\d{6}$/.test(token))
    .map((token) => STREET_WORDS[token] ?? token);
  // No street name starts with "Street", so a leading ST is "Saint".
  if (street.length > 1 && street[0] === "STREET") street[0] = "SAINT";
  return street.length ? { block, street: street.join(" ") } : null;
}

/** A block's [latitude, longitude], from its address or postal code. */
export function locateBlock(book: BlockBook, address: string): [number, number] | null {
  const parsed = hdbBlock(address);
  const exact = parsed && book.blocks[parsed.street]?.[parsed.block];
  if (exact) return exact;
  const postal = address.match(/\b\d{6}\b/)?.[0];
  const [block, street] = (postal && book.postal[postal]?.split("|")) || [];
  return (street && book.blocks[street]?.[block]) || null;
}
