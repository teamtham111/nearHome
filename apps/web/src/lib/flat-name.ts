/** A flat's address in the parts the blocks are drawn with. `number` is empty when the address has none. */
export interface FlatName { number: string; street: string; short: string }

/** "Blk 470 Segar Road, #08-123, Singapore 670470" becomes 470 and Segar Road. */
export function flatName(name: string): FlatName {
  const text = name.split(" · ")[0].replace(/\b(s|singapore)[\s(]*\d{6}\)?/gi, "").replace(/#\s*[\w-]+/g, "").replace(/\s+/g, " ").replace(/[\s,]+$/, "").trim();
  const parts = text.split(/\s*,\s*/).filter(Boolean);
  const block = /^(?:blk|block)?\.?\s*(\d+[a-z]{0,2})\b[\s,]*(.*)$/i;
  const named = /\b(?:blk|block)\.?\s*(\d+[a-z]{0,2})\b/i;
  const first = block.exec(text);
  const later = first ? null : named.exec(text);
  const number = (first?.[1] ?? later?.[1] ?? "").toUpperCase();
  const street = (first ? first[2].split(",")[0] : later ? parts.map((part) => part.replace(named, "").trim()).find(Boolean) ?? "" : parts[0] ?? text).trim();
  return { number, street, short: [number, street].filter(Boolean).join(" ") || name };
}

/** "4 ROOM" and "4-room" both become "4-room"; other types just lose their capitals. */
export const flatType = (type: string | null | undefined) => (type ?? "").trim().toLowerCase().replace(/^(\d)[\s-]*(rm|room)$/, "$1-room").replace(/^./, (letter) => letter.toUpperCase());
