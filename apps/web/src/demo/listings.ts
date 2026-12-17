// The two fictional listing pages the walkthrough copies from.
export const DEMO_LISTING_PAGES = {
  "1": {
    address: "Blk 214 Bishan Street 23", town: "Bishan", price: "S$838,000", area: "112 sqm · 1,206 sqft", lease: "99-year lease · TOP 1990", flatType: "4A HDB · 3 bedrooms · 2 baths", transit: "Bishan MRT · 1 km / 12 min",
    ownerNote: "We’ve called this home for 11 years and have looked after it carefully. We’re moving closer to family, so we’re ready to pass it on. Open to reasonable offers after viewing.",
    photos: [
      { src: "/demo/listings/bishan-living.jpg", alt: "Bright Bishan flat living room with a broad window and greenery outside" },
      { src: "/demo/listings/bishan-dining.jpg", alt: "Dining area opening into the Bishan flat living room" },
      { src: "/demo/listings/bishan-kitchen.jpg", alt: "Clean, functional kitchen in the Bishan flat" },
    ],
  },
  "2": {
    address: "Blk 11 Holland Drive", town: "Queenstown", price: "S$598,888", area: "65 sqm · 700 sqft", lease: "99-year lease · TOP 1974", flatType: "3I Improved · 2 bedrooms · 1 bath", transit: "Holland Village MRT · 640 m / 8 min",
    ownerNote: "We’ve lived here for 8 years and kept the flat in good, comfortable condition. We’re relocating for work and would love a smooth handover. Price is open to a sensible conversation.",
    photos: [
      { src: "/demo/listings/holland-living.jpg", alt: "Cared-for Holland Drive flat living room with afternoon light" },
      { src: "/demo/listings/holland-dining.jpg", alt: "Dining area in the Holland Drive flat" },
      { src: "/demo/listings/holland-kitchen.jpg", alt: "Older but tidy kitchen in the Holland Drive flat" },
    ],
  },
};

export type DemoListingNumber = keyof typeof DEMO_LISTING_PAGES;

/** Roughly what selecting and copying a demo listing page puts on the clipboard. */
export function demoListingClipboardText(id: DemoListingNumber): string {
  const flat = DEMO_LISTING_PAGES[id];
  return [
    "Property listing site",
    `HDB RESALE · ${flat.town.toUpperCase()}`,
    flat.address,
    `${flat.town}, Singapore`,
    flat.price,
    `${flat.area} floor area`,
    flat.lease,
    flat.flatType,
    flat.transit,
    "Note from the owner",
    `“${flat.ownerNote}”`,
  ].join("\n");
}
