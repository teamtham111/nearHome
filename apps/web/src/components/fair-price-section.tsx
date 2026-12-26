"use client";

import { useQuery } from "@tanstack/react-query";
import { useMemo, useRef, useState, type ReactNode } from "react";

import { SalesMapView, useNearView } from "@/components/map-stage";
import { FlatCards, Item, Key, ListAndMap, MapWaiting, SectionShell, usePick, type MapFlat, type OpenFlat } from "@/components/map-section";
import { RangeBar, SalesTable, fairPriceVerdict, finite, money, tonesFor } from "@/components/result-cards";
import type { FairPriceComparable, FairPriceData, SessionListing } from "@/lib/api";
import { comparableDate, displayedComparables, formatValuationDifference, resolveAskingPrice } from "@/lib/fair-price";
import { floorsIn } from "@/lib/map-evidence";
import { fetchMaps } from "@/lib/map-requests";
import { ASKING_YELLOW } from "@/lib/maps/map-style";
import type { SalesScene } from "@/lib/maps/sales-map";

/** Matches SALE_COLOURS in sales-map.ts, which loads only with the map. */
const COLOURS = { less: "#1f5fa8", same: "#5d6662", more: "#b04a12" };
/** Prices this close to the asking price count as about the same. */
const SAME = 0.03;

interface Sale { price: number; block: string; street: string; when: string; month: string; floors: [number, number] | null; area: number | null; kind: keyof typeof COLOURS }

const STREET_WORDS: Record<string, string> = { ST: "Street", AVE: "Avenue", RD: "Road", DR: "Drive", CTRL: "Central", CRES: "Crescent", CL: "Close", JLN: "Jalan", LOR: "Lorong", PL: "Place", TER: "Terrace", UPP: "Upper", BT: "Bukit", NTH: "North", STH: "South", CWEALTH: "Commonwealth", KG: "Kampong", TG: "Tanjong", PK: "Park", HTS: "Heights", GDNS: "Gardens" };
const streetName = (street: string) => street.split(/\s+/).map((word, index) => (index === 0 && word === "ST." ? "St." : STREET_WORDS[word] ?? word[0] + word.slice(1).toLowerCase())).join(" ");

function salesOf(fairPrice: FairPriceData | undefined, asking: number | null): Sale[] {
  if (!fairPrice) return [];
  return displayedComparables(fairPrice).flatMap((row: FairPriceComparable) => {
    const price = finite(row.resale_price);
    if (price === null || !row.block || !row.street) return [];
    const gap = asking ? price / asking - 1 : 0;
    return [{ price, block: row.block, street: row.street, when: comparableDate(row), month: row.transaction_date ?? row.month ?? "", floors: floorsIn(row.storey_range), area: finite(row.floor_area_sqm), kind: gap < -SAME ? "less" as const : gap > SAME ? "more" as const : "same" as const }];
  }).sort((a, b) => b.price - a.price);
}

const floorText = (floors: [number, number] | null) => (!floors ? "Floor not given" : floors[0] === floors[1] ? `Floor ${floors[0]}` : `Floors ${floors[0]} to ${floors[1]}`);
type Order = "recent" | "price";
const ORDERS: Array<{ key: Order; text: string; title: string }> = [{ key: "recent", text: "Most recent", title: "most recent first" }, { key: "price", text: "Highest price", title: "highest price first" }];

const short = (price: number) => `$${Math.round(price / 1000)}k`;

/** Our estimate for each flat, then every similar sale: one list by price or date, and the blocks and floors they sold on. */
export function FairPriceSection({ flats, listings, fairPrice, status, details, open, onOpen }: OpenFlat & {
  flats: MapFlat[];
  listings: SessionListing[];
  fairPrice: Record<string, FairPriceData>;
  status: string;
  details: ReactNode;
}) {
  const section = useRef<HTMLElement>(null);
  const near = useNearView(section);
  const [picked, pick] = usePick<number>(String(open));
  const [order, setOrder] = useState<Order>("price");
  const pending = status === "AWAITING_ENRICHMENT" || status === "NOT_STARTED";
  const rows = useMemo(() => flats.map((flat) => {
    const listing = listings.find((item) => item.listing_id === flat.id);
    const found = fairPrice[flat.id];
    const estimate = found && found.status !== "INSUFFICIENT_EVIDENCE" ? finite(found.central_estimate) : null;
    const asking = found ? finite(resolveAskingPrice(listing, found)) : finite(listing?.asking_price);
    return { found, estimate, asking, floors: floorsIn(listing?.storey_range), sales: salesOf(found, asking), low: finite(found?.range_low), high: finite(found?.range_high), pct: estimate === null ? null : formatValuationDifference(asking, estimate).percentage };
  }), [flats, listings, fairPrice]);
  const tones = tonesFor(rows.map((row) => row.pct), false);
  const row = rows[open];
  const requests = flats.map((flat, index) => ({ address: flat.address, sales: rows[index].sales.map(({ block, street }) => ({ block, street })) }));
  const query = useQuery({ queryKey: ["maps", "sales", requests], queryFn: ({ signal }) => fetchMaps("sales", requests, signal), enabled: near && !pending, staleTime: Infinity });
  const map = query.data?.[open] ?? null;
  const scene = useMemo((): SalesScene | null => map && {
    map, picked,
    own: { label: row.asking === null ? "This flat" : short(row.asking), note: row.floors ? "This flat" : "This block", floors: row.floors },
    sales: row.sales.flatMap((sale, index) => { const block = map.sales[index]; return block === null || !sale.floors ? [] : [{ index, block, floors: sale.floors, label: short(sale.price), note: floorText(sale.floors).toLowerCase(), kind: sale.kind }]; }),
  }, [map, picked, row]);

  const sale = picked === null ? null : row.sales[picked];
  const onMap = picked === null || !scene || scene.sales.some((item) => item.index === picked);
  const own = row.asking !== null && <Item key="own" own colour="var(--ink)" title={money(row.asking)} note="This flat" value="Asking" valueNote={floorText(row.floors)} />;
  // Sales keep their own numbers, which the map uses, whichever way the list is sorted.
  const ordered = row.sales.map((item, index) => ({ item, index }));
  if (order === "recent") ordered.sort((a, b) => b.item.month.localeCompare(a.item.month));
  const items: ReactNode[] = ordered.map(({ item, index }) => (
    <Item key={index} colour={COLOURS[item.kind]} title={money(item.price)} note={item.when} value={`Blk ${item.block} ${streetName(item.street)}`} valueNote={floorText(item.floors)} on={picked === index} onPick={() => pick(index)} />
  ));
  const place = row.sales.findIndex((item) => item.price < (row.asking ?? 0));
  // By price, this flat sits among the sales. By date it has no place, so it goes on top.
  if (own) items.splice(order === "recent" ? 0 : place < 0 ? items.length : place, 0, own);
  const blockSales = row.found?.block_recent_sales ?? [];
  return (
    <SectionShell id="sec-fair-price" demoId="comparison-fair-price" title="Fair price" intro="Our estimate of what each flat would sell for, from a model trained on HDB resale records. Then similar flats that sold, on the blocks and floors where they sold." sectionRef={section}>
      {pending ? (
        <p className="text-sm text-slate-600">The estimate appears once each flat&apos;s sales records have been checked.</p>
      ) : (
        <>
          <FlatCards
            flats={flats} open={open} onOpen={onOpen}
            card={(index) => {
              const { estimate, asking, pct, low, high } = rows[index];
              return {
                tone: tones[index],
                value: pct === null ? <span className="nh-mp-words">No reliable estimate yet</span> : `${pct > 0 ? "+" : pct < 0 ? "−" : ""}${Math.abs(pct).toFixed(1)}%`,
                below: (
                  <>
                    <small>Asking {money(asking)}{pct !== null && `. ${fairPriceVerdict(pct)}`}</small>
                    {estimate !== null && low !== null && high !== null && <span className="nh-mp-range"><RangeBar low={low} high={high} estimate={estimate} asking={asking} tone={tones[index]} /><small>Estimate {money(estimate)}. Likely range {money(low)} to {money(high)}</small></span>}
                  </>
                ),
              };
            }}
          />
          <p className="nh-mp-hint">In each bar, the shaded part is the likely range, the line is our estimate and the dot is the asking price.</p>
          <div data-demo-id="comparison-fair-price-comparables">
            <ListAndMap
              list={{ title: `${flats[open].name}: ${row.sales.length} most similar ${row.sales.length === 1 ? "sale" : "sales"}, ${ORDERS.find(({ key }) => key === order)?.title}`, body: row.sales.length ? <><div className="nh-mp-sort" role="group" aria-label="Sort similar sales"><span>Sort by</span>{ORDERS.map(({ key, text }) => <button key={key} type="button" aria-pressed={key === order} onClick={() => setOrder(key)}>{text}</button>)}</div><ul className="nh-mp-items">{items}</ul></> : <p className="nh-mp-hint">No similar sales to show for this flat.</p> }}
              map={scene ? <SalesMapView scene={scene} onPick={pick} /> : <MapWaiting query={query} found={Boolean(map)} />}
              caption={sale ? (
                <><b>{money(sale.price)}</b>{row.asking !== null && `, ${money(Math.abs(sale.price - row.asking))} ${sale.price < row.asking ? "less" : "more"} than this flat's asking price`}. Blk {sale.block} {streetName(sale.street)}, sold {sale.when}, {floorText(sale.floors).toLowerCase()}{sale.area !== null && `, ${sale.area} sqm`}.{!onMap && " We don't have this block on the map."}</>
              ) : (
                <><Key colour={ASKING_YELLOW} />This flat{row.asking !== null && <>, asking {money(row.asking)}. <Key colour={COLOURS.less} />Sold for less. <Key colour={COLOURS.same} />About the same. <Key colour={COLOURS.more} />Sold for more</>}. {!row.floors && "The whole block is yellow because this flat's floor wasn't given. "}Each band is drawn at the floors that sold.</>
              )}
            />
          </div>
          {blockSales.length > 0 && (
            <details className="nh-rc-more">
              <summary>Recent sales in this block</summary>
              <p className="mt-2 text-sm text-slate-600">The last {blockSales.length} resale {blockSales.length === 1 ? "transaction" : "transactions"} in the block of {flats[open].name}, newest first.</p>
              <SalesTable rows={blockSales} />
            </details>
          )}
        </>
      )}
      <details className="nh-rc-more">
        <summary>How the estimate was made</summary>
        <div className="mt-3">{details}</div>
      </details>
    </SectionShell>
  );
}
