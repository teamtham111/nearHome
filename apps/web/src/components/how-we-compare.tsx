import type { ReactNode } from "react";
import Link from "next/link";
import { MeasureTabs, type Measure } from "@/components/how-we-compare-measures";
import { BlockIcons } from "@/components/result-cards";
import { FUTURE_VALUE_NAME, STANDARD_GROWTH, STANDARD_YEARS, projectValue } from "@/lib/future-value";
import { PRIORITY_WEIGHTS_BY_RANK, TIE_THRESHOLD, fairPriceScore, futureValueScore, leaseScore, spaceScore } from "@/lib/methodology-scoring";
import { topBottomLabel } from "@/lib/percentile-labels";
import { HDB_LOAN_RATE, HDB_MAX_LENGTH, STANDARD_TERMS, USUAL_AGENT_FEE, purchaseResult, salePrice } from "@/lib/purchase";

/** The page's sections, in order. */
export const COMPARE_SECTIONS = [
  { id: "best-match", label: "Best match" },
  { id: "top-bottom", label: "What “Top 32%” means" },
  { id: "value", label: "Value for money" },
  { id: "space-lease", label: "Space and lease" },
  { id: "investment", label: FUTURE_VALUE_NAME },
  { id: "transport", label: "Public transport" },
  { id: "driving", label: "Driving" },
  { id: "schools", label: "School access" },
  { id: "not-scored", label: "Shown, not scored" },
  { id: "missing-data", label: "Missing data" },
];

// The two sample flats, with the same figures as the sample comparison (demo/fixtures.ts).
// Transport and driving are the share of HDB blocks each flat beats, in the order of the buttons.
export const SAMPLE_FLATS = [
  {
    name: "Segar", address: "470 Segar Road", asking: 480_000, estimate: 507_600, area: 90, lease: 74,
    transport: [42, 3, 19, 0, 9], driving: [7, 17, 18], schoolsWithin1Km: 4, schools1To2Km: 5,
  },
  {
    name: "Serangoon", address: "206 Serangoon Central", asking: 548_000, estimate: 528_598, area: 64, lease: 58,
    transport: [99, 91, 95, 97, 47], driving: [48, 68, 59], schoolsWithin1Km: 6, schools1To2Km: 11,
  },
];
type SampleFlat = (typeof SAMPLE_FLATS)[number];

const RANKS = ["First priority", "Second priority", "Third priority"];

const money = (amount: number) => `$${Math.abs(amount).toLocaleString("en-SG")}`;
const signed = (amount: number) => `${amount < 0 ? "−" : "+"}${money(amount)}`;
const average = (values: number[]) => values.reduce((sum, value) => sum + value, 0) / values.length;
const purchase = ({ asking, estimate, lease }: SampleFlat) =>
  purchaseResult(asking, salePrice(estimate, projectValue(estimate, lease, STANDARD_YEARS, STANDARD_GROWTH)).price, STANDARD_TERMS);
// Mirrors the school rule in apps/api/app/engines/preference_scoring.py: up to five schools count in each ring.
const schoolScore = (flat: SampleFlat) => Math.min(5, flat.schoolsWithin1Km) * 15 + Math.min(5, flat.schools1To2Km) * 5;
const priceGap = ({ asking, estimate }: SampleFlat) => {
  const percent = ((asking - estimate) / estimate) * 100;
  return `${Math.abs(percent).toFixed(1)}% ${percent < 0 ? "below" : "above"}`;
};

type Row = { value: string; score: number };

/** A bar per sample flat, from 0 to 100. `fromMiddle` grows it from 50, so a loss runs left and a gain right. */
function ScoreGraph({ title, rows, ends, fromMiddle = false }: { title: string; rows: Row[]; ends: [string, string, string]; fromMiddle?: boolean }) {
  return (
    <div className={`nh-hc-graph ${fromMiddle ? "nh-hc-graph-middle" : ""}`}>
      <h4>{title}</h4>
      {rows.map(({ value, score }, index) => (
        <div className="nh-hc-row" key={SAMPLE_FLATS[index].name}>
          <span><b>{SAMPLE_FLATS[index].name}</b> {value}</span>
          <div className="nh-hc-track" aria-hidden="true">
            {fromMiddle
              ? <i className={score < 50 ? "nh-hc-loss" : "nh-hc-gain"} style={{ left: `${Math.min(score, 50)}%`, width: `${Math.abs(score - 50)}%` }} />
              : <i style={{ width: `${score}%` }} />}
          </div>
          <strong aria-label={`Score ${score.toFixed(1)}`}>{score.toFixed(1)}</strong>
        </div>
      ))}
      <div className="nh-hc-row nh-hc-scale">
        <span />
        <div>{ends.map((text, index) => <span key={index}>{text && <><b>{index * 50}</b>{text}</>}</span>)}</div>
        <small>Score</small>
      </div>
    </div>
  );
}

const rows = (value: (flat: SampleFlat) => string, score: (flat: SampleFlat) => number): Row[] =>
  SAMPLE_FLATS.map((flat) => ({ value: value(flat), score: score(flat) }));
const rankingRows = (beats: (flat: SampleFlat) => number[]) =>
  rows((flat) => topBottomLabel(average(beats(flat))) ?? "", (flat) => average(beats(flat)));

const MAP = { width: 1428, height: 1202 };
const [SEGAR] = SAMPLE_FLATS;
const place = (beats: number) => topBottomLabel(beats);

const TRANSPORT: Measure[] = [
  {
    id: "first", title: "Nearest stop", image: "nearest-stop", ...MAP,
    how: "We look at the 8 closest bus stops within a 10-minute walk, and MRT or LRT stations within 20 minutes, along real walking paths. We add the walk to the usual wait at the morning peak, which is half the time between buses.",
    example: `Segar: 3 min walk and about 1 min wait for the next of 3 buses. That’s 4 min, ${place(SEGAR.transport[0])}.`,
    better: "Shorter is better. The ranking also counts a bus ride to the nearest station, and gives walking and waiting extra weight.",
  },
  {
    id: "direct", title: "Towns reachable via direct buses", image: "direct-buses", ...MAP,
    how: "We start from every bus stop within a 10-minute walk and count the towns you can reach without changing. There are 37: every HDB town, plus busy places such as Orchard and Changi Airport. Each counts once, however many buses go there.",
    example: `Segar: 3 towns, Bukit Panjang, Choa Chu Kang and Orchard. ${place(SEGAR.transport[1])}.`,
    better: "More is better. The ranking uses trips of up to 60 min, with walking and waiting.",
  },
  {
    id: "change", title: "Towns reachable with one bus change", image: "one-bus-change", ...MAP,
    how: "The same 37 towns, but you may change to one more bus on the way. It includes the towns on a direct bus, so it’s never the lower number.",
    example: `Segar: 3 without changing and 6 more with one change. That’s 9, ${place(SEGAR.transport[2])}.`,
    better: "More is better. The ranking uses trips of up to 60 min, with walking and waiting.",
  },
  {
    id: "train", title: "Train accessibility", image: "trains", width: 2292, height: 1202,
    how: "We count the MRT and LRT stations you can ride to within 30 minutes, with any changes. The walk to your station isn’t included, because “Nearest stop” covers it.",
    example: `Segar: 28 stations, ${place(SEGAR.transport[3])}.`,
    better: "More is better. The ranking stays at 30 min when you choose another time on the map.",
  },
  {
    id: "backup", title: "Backup bus stop / MRT station", image: "backup-stop", ...MAP,
    how: "If your nearest stop is down, this is the next quickest way in that uses none of the same buses or train lines. A stop down the road with the same buses doesn’t count.",
    example: `Segar: 9 min to Segar LRT, against 4 min usually. ${place(SEGAR.transport[4])}.`,
    better: "Shorter is better. A block with no such backup ranks last.",
  },
];

const DRIVING: Measure[] = [
  {
    id: "road", title: "Nearest major road", image: "nearest-road", ...MAP,
    how: "We time a real drive from the block to the nearest place where a car can join a major road, such as a slip road or junction. A road that looks close but has no way on doesn’t count.",
    example: `Segar: 4.8 min to Bukit Panjang Road. ${place(SEGAR.driving[0])}.`,
    better: "Shorter is better.",
  },
  {
    id: "peak", title: "Peak hour", image: "peak-hour", ...MAP,
    how: "How much longer two drives take at 8 am than at 11 am on a typical Tuesday: one to the nearest major road, and one to the city centre (Raffles Place). We take the average of the two.",
    example: `Segar: about 1 min longer to the major road and 7 min longer to the city centre. That’s 4.1 min on average, ${place(SEGAR.driving[1])}.`,
    better: "Less is better.",
  },
  {
    id: "next", title: "Next nearest major road", image: "next-road", ...MAP,
    how: "Your backup when the usual way is jammed. It’s the next quickest drive that avoids at least a third of your usual one, to the same road or a different one.",
    example: `Segar: 7.0 min to Bukit Panjang Road by another path, 2.2 min longer than usual. ${place(SEGAR.driving[2])}.`,
    better: "Less is better. A block with no backup ranks last.",
  },
];

function Section({ id, title, children }: { id: string; title: string; children: ReactNode }) {
  return <section id={id} className="nh-hc-section" aria-labelledby={`${id}-heading`}><h2 id={`${id}-heading`}>{title}</h2>{children}</section>;
}

function Picture({ image, alt, caption, width = MAP.width, height = MAP.height }: { image: string; alt: string; caption?: string; width?: number; height?: number }) {
  return (
    <figure>
      <img src={`/how-we-compare/${image}.webp`} alt={alt} width={width} height={height} loading="lazy" />
      {caption && <figcaption>{caption}</figcaption>}
    </figure>
  );
}

/** What the buyer pays and gets back for one sample flat, worked out as on the comparison page. */
function NetGainSum({ flat }: { flat: SampleFlat }) {
  const sum = purchase(flat);
  return (
    <div className="nh-hc-sum">
      <div>
        <h3>You put in <b className="nh-hc-down">{signed(-sum.putIn)}</b></h3>
        <dl>
          <dt>Down payment</dt><dd>{money(sum.downPayment)}</dd>
          <dt>Loan repaid</dt><dd>{money(sum.repaid)}</dd>
          <dt>Loan interest</dt><dd>{money(sum.interest)}</dd>
          <dt>Buyer’s stamp duty</dt><dd>{money(sum.duty)}</dd>
        </dl>
      </div>
      <div>
        <h3>You get back <b className="nh-hc-up">{signed(sum.getBack)}</b></h3>
        <dl>
          <dt>Sale price</dt><dd>{money(sum.sale)}</dd>
          <dt>Agent fee</dt><dd>{signed(-sum.fee)}</dd>
          <dt>Loan still owed</dt><dd>{signed(-sum.owed)}</dd>
        </dl>
      </div>
      <p><span>Net gain for {flat.address}</span><b className={sum.result < 0 ? "nh-hc-down" : "nh-hc-up"}>{signed(sum.result)}</b></p>
    </div>
  );
}

export function HowWeCompare() {
  return (
    <>
      <Section id="best-match" title="How the best match is chosen">
        <ul className="nh-hc-share" aria-label="How much each priority counts" style={{ gridTemplateColumns: PRIORITY_WEIGHTS_BY_RANK.map((weight) => `${weight * 100}fr`).join(" ") }}>
          {PRIORITY_WEIGHTS_BY_RANK.map((weight, index) => <li key={RANKS[index]}><b>{Math.round(weight * 100)}%</b><span>{RANKS[index]}</span></li>)}
        </ul>
      </Section>

      <Section id="top-bottom" title="What “Top 32%” means">
        <p>For buses, trains and driving, we measure every HDB block in Singapore, about 10,800 of them, and put them in order. “Top 32%” means the block does better than 68% of them. Below the middle we say “Bottom”, so “Bottom 41%” means it does better than only 41%.</p>
        <div className="nh-hc-two">
          <div className="nh-hc-box nh-hc-up"><strong>{place(68)}</strong><BlockIcons betterThanPct={68} tone="better" size="lg" /><small>Better than 68% of blocks</small></div>
          <div className="nh-hc-box nh-hc-down"><strong>{place(41)}</strong><BlockIcons betterThanPct={41} tone="worse" size="lg" /><small>Better than 41% of blocks</small></div>
        </div>
        <p className="nh-hc-fine">Each icon is a tenth of all HDB blocks. On the comparison page, green is the best flat on a line, red the weakest and grey in between. Blocks with the same result count as a tie, not as beaten.</p>
      </Section>

      <Section id="value" title="Value for money">
        <div className="nh-hc-split">
          <div>
            <p>We compare the asking price with our own estimate of what the flat would sell for. The estimate comes from a model trained on past HDB resale prices. It looks at the town, flat type and model, size, floor, remaining lease and date of sale. It never looks at the asking price, and it isn’t an official HDB valuation.</p>
            <p>The map shows similar flats that sold, on the blocks and floors where they sold. They let you check the estimate for yourself. The estimate isn’t an average of them.</p>
          </div>
          <Picture image="similar-sales" alt="3D map of blocks in Bukit Panjang with the prices and floors of similar flats that sold" caption={`${SEGAR.address}, asking ${money(SEGAR.asking)}, and similar sales nearby`} />
        </div>
        <ScoreGraph title="How the asking price becomes a score" rows={rows(priceGap, ({ asking, estimate }) => fairPriceScore(asking, estimate, 1))} ends={["10% above our estimate", "The same as our estimate", "10% below"]} />
        <p className="nh-hc-fine">Each 1% below our estimate adds 5 points and each 1% above takes off 5. When we’re less sure of an estimate, a gap counts for less: 80% as much at medium confidence, and half as much at low.</p>
      </Section>

      <Section id="space-lease" title="Space and remaining lease">
        <div className="nh-hc-pair">
          <div>
            <h3>Space</h3>
            <p>The floor area, from the listing. A bigger flat scores higher.</p>
            <ScoreGraph title="How floor area becomes a score" rows={rows(({ area }) => `${area} sqm`, ({ area }) => spaceScore(area))} ends={["60 sqm", "90 sqm", "120 sqm"]} />
          </div>
          <div>
            <h3>Remaining lease</h3>
            <p>The years left, from the listing or HDB’s records. A longer lease scores higher.</p>
            <ScoreGraph title="How the lease becomes a score" rows={rows(({ lease }) => `${lease} years`, ({ lease }) => leaseScore(lease))} ends={["40 years", "60 years", "80 years"]} />
          </div>
        </div>
      </Section>

      <Section id="investment" title={FUTURE_VALUE_NAME}>
        <p>This is what you might make or lose if you pay the asking price, live in the flat for {STANDARD_YEARS} years, then sell it. We call it the net gain.</p>
        <NetGainSum flat={SEGAR} />
        <p>The sale price starts from our estimate, not the asking price. We grow it with the market, then lower it for the {STANDARD_YEARS} years of lease used up. So if you pay more than our estimate, you start behind.</p>
        <ScoreGraph fromMiddle title="How the net gain becomes a score" rows={rows((flat) => signed(purchase(flat).result), (flat) => futureValueScore(purchase(flat).result))} ends={["Lose $200k", "Break even", "Make $200k"]} />
        <p>A flat with under 50 years of lease left scores 0. After {STANDARD_YEARS} years it would have under 40 left, and too few flats that old have sold to estimate a price.</p>
        <p className="nh-hc-fine">You can change the price, stay, market growth, loan and agent fee on the comparison page. The score doesn’t move with them. It always uses the listed price, {STANDARD_YEARS} years, {STANDARD_GROWTH}% market growth a year, a {HDB_MAX_LENGTH}-year HDB loan at {HDB_LOAN_RATE}% for 75% of the price, and a {USUAL_AGENT_FEE}% agent fee.</p>
      </Section>

      <Section id="transport" title="Public transport connectivity">
        <p>Five measures, each ranked against every HDB block. The score is the average of the five.</p>
        <MeasureTabs measures={TRANSPORT} flat={SEGAR.address} />
        <ScoreGraph title="How the rankings become a score" rows={rankingRows(({ transport }) => transport)} ends={["Worst block", "Middle", "Best block"]} />
      </Section>

      <Section id="driving" title="Driving connectivity">
        <p>Three measures, each ranked against every HDB block. The score is the average of the three.</p>
        <MeasureTabs measures={DRIVING} flat={SEGAR.address} />
        <ScoreGraph title="How the rankings become a score" rows={rankingRows(({ driving }) => driving)} ends={["Worst block", "Middle", "Best block"]} />
      </Section>

      <Section id="schools" title="School access">
        <div className="nh-hc-split">
          <div>
            <p>We measure the straight line from the flat to every school on the MOE list. The two rings are 1 km and 2 km. A school you chose has a yellow star.</p>
            <p>Each school within 1 km adds 15 points and each one from 1 to 2 km adds 5. We count up to five schools in each ring.</p>
            <p>Living within 1 or 2 km doesn’t guarantee a place, so check MOE’s registration rules.</p>
          </div>
          <Picture image="schools" alt="Map with rings 1 km and 2 km around a flat in Serangoon, numbered schools and a yellow star on the chosen one" caption="206 Serangoon Central: 6 schools within 1 km and 11 more within 2 km" />
        </div>
        <ScoreGraph title="How schools become a score" rows={rows((flat) => `${flat.schoolsWithin1Km} near, ${flat.schools1To2Km} more`, schoolScore)} ends={["No schools within 2 km", "", "5 near and 5 more"]} />
      </Section>

      <Section id="not-scored" title="Shown, but not scored">
        <p>These help you decide, but they don’t change the best match.</p>
        <div className="nh-hc-two nh-hc-two-plain">
          <div>
            <Picture image="amenities" alt="Map with supermarkets and malls numbered around 470 Segar Road" />
            <h3>Nearby amenities</h3>
            <p>Shops, healthcare and parks you can reach within a 15-minute walk, 30 minutes by public transport or a 15-minute drive. The times are estimates. Drives don’t include traffic or parking.</p>
          </div>
          <div>
            <Picture image="trip" alt="Map of a train trip from 470 Segar Road to Raffles Place, 54 minutes" width={1352} height={962} />
            <h3>Your trips</h3>
            <p>Add up to five places you go often. Choose public transport or driving, the day and the time you leave. We show the time and the route from each flat.</p>
          </div>
        </div>
      </Section>

      <Section id="missing-data" title="Missing data and close calls">
        <dl className="nh-hc-answers">
          <dt>Two flats are within {TIE_THRESHOLD} points</dt><dd>We say “Too close to call” instead of naming a best match.</dd>
          <dt>We can’t score a priority for a flat</dt><dd>We leave it out, share its weight among the others, and tell you what’s missing. We never fill in a guess.</dd>
          <dt>There’s no practical option</dt><dd>If a block has no backup stop or road, for example, it ranks last on that measure. That’s different from missing data.</dd>
          <dt>A block isn’t ranked yet</dt><dd>Public transport and driving then use our older score for every flat on your list, so they’re all on the same scale.</dd>
        </dl>
      </Section>

      <Link className="nh-hc-cta" href="/#start-comparison">Start comparing your flats →</Link>
      <p className="nh-hc-fine">Sample flats: {SAMPLE_FLATS.map(({ address }) => address).join(" and ")}. Their asking prices are made up, and their rankings are approximate. Maps © OpenStreetMap contributors.</p>
    </>
  );
}
