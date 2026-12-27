import { BlockIcons } from "@/components/result-cards";
import { FUTURE_VALUE_NAME } from "@/lib/future-value";
import { topBottomLabel } from "@/lib/percentile-labels";
import { PRIORITY_WEIGHTS_BY_RANK, TIE_THRESHOLD } from "@/lib/methodology-scoring";

/** The sections of the comparison page, in the order they appear there. */
export const WALKTHROUGH_SECTIONS = [
  { id: "best-match", label: "Best match" },
  { id: "top-bottom", label: "Top and Bottom" },
  { id: "price-space", label: "Price and space" },
  { id: "fair-price-estimate", label: "Value for money" },
  { id: "investment-potential", label: FUTURE_VALUE_NAME },
  { id: "bus-train", label: "Public transport connectivity" },
  { id: "driving", label: "Driving connectivity" },
  { id: "schools-rings", label: "School access" },
  { id: "your-trips", label: "Your trips" },
  { id: "data-sources", label: "Where the data comes from" },
];

const pct = (weight: number) => `${Math.round(weight * 100)}%`;

function MeasureTable({ rows }: { rows: Array<[string, string, string, string]> }) {
  return (
    <div className="nh-mw-table-wrap">
      <table className="nh-mw-table">
        <thead><tr><th scope="col">Line</th><th scope="col">Unit</th><th scope="col">How it&apos;s compared</th></tr></thead>
        <tbody>
          {rows.map(([line, detail, unit, how]) => (
            <tr key={line}><th scope="row">{line}{detail && <small>{detail}</small>}</th><td>{unit}</td><td>{how}</td></tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export function MethodologyWalkthrough() {
  return (
    <>
      <section id="best-match" className="nh-method-section nh-mw" aria-labelledby="best-match-heading">
        <h2 id="best-match-heading">Best match</h2>
        <p className="nh-method-question">You pick up to three priorities. Your first counts {pct(PRIORITY_WEIGHTS_BY_RANK[0])}, the second {pct(PRIORITY_WEIGHTS_BY_RANK[1])} and the third {pct(PRIORITY_WEIGHTS_BY_RANK[2])}. Each flat gets a score from 0 to 100 on each priority, and the weighted total picks the best match.</p>
        <p>If two flats are within {TIE_THRESHOLD} points, we say &ldquo;Too close to call&rdquo; instead of naming one. Otherwise the ticks under the best match show which of your priorities it wins outright. On the comparison page you can tap the priority chips to add or remove one, and the best match updates straight away.</p>
        <div className="nh-mw-example" aria-label="Example: three priorities and their weights">
          {[["Value for money", 46.8, 32], ["Space", 86.7, 7], ["Public transport connectivity", 75, 84]].map(([label, a, b], index) => (
            <div key={String(label)} className="nh-mw-weight">
              <span className="nh-mw-chip"><b>{index + 1}</b>{label}</span>
              <span className="nh-mw-weight-pct">{pct(PRIORITY_WEIGHTS_BY_RANK[index])}</span>
              <span className="nh-mw-weight-scores">Bishan {a} · Serangoon {b}</span>
            </div>
          ))}
          <p className="nh-mw-total">Weighted total: <b>Bishan 66.4</b> · Serangoon 33.7</p>
        </div>
      </section>

      <section id="top-bottom" className="nh-method-section nh-mw" aria-labelledby="top-bottom-heading">
        <h2 id="top-bottom-heading">&ldquo;Top 32%&rdquo; and the block icons</h2>
        <p className="nh-method-question">Each bus, train and driving measure is ranked against every HDB block in Singapore. &ldquo;Top 32%&rdquo; means the block does better than 68% of them. Below the middle we say &ldquo;Bottom&rdquo;, so &ldquo;Bottom 41%&rdquo; means it does better than only 41%.</p>
        <p>The ten block icons show the same thing. Each icon is 10% of all HDB blocks, and the filled ones are the blocks this flat beats.</p>
        <div className="nh-mw-blocks">
          <div className="nh-rc-better"><b>{topBottomLabel(68)}</b><BlockIcons betterThanPct={68} tone="better" size="lg" /><small>beats 68%</small></div>
          <div className="nh-rc-worse"><b>{topBottomLabel(41)}</b><BlockIcons betterThanPct={41} tone="worse" size="lg" /><small>beats 41%</small></div>
        </div>
        <p className="nh-method-note">Green is the better flat on a line and red the weaker. With three or more flats, amber is in between. Equal values get no colour.</p>
      </section>

      <section id="price-space" className="nh-method-section nh-mw" aria-labelledby="price-space-heading">
        <h2 id="price-space-heading">Price and space</h2>
        <p className="nh-method-question">These come from the listing you pasted, your budget and our estimate. They are compared between your flats only, not ranked across Singapore.</p>
        <MeasureTable rows={[
          ["Asking price", "with how far over or under your budget", "$", "Lower is better"],
          ["Price per sqm", "", "$", "Lower is better"],
          ["Net gain", "what you could make or lose if you pay the asking price and sell after 10 years", "$", "More is better"],
          ["Floor area", "", "sqm", "More is better"],
          ["Remaining lease", "", "years", "More is better"],
        ]} />
      </section>

      <section id="fair-price-estimate" className="nh-method-section nh-mw" aria-labelledby="fair-price-estimate-heading">
        <h2 id="fair-price-estimate-heading">Is the asking price fair?</h2>
        <p className="nh-method-question">Our estimate comes from a model trained on past HDB resale prices. It looks at the town, flat type and model, size, floor and lease left. The shaded band is the likely range and the line is the estimate. The dot is the asking price.</p>
        <p>Within 2% of the estimate reads &ldquo;in line&rdquo;. Then come &ldquo;slightly above or below&rdquo; (up to 5%), &ldquo;above or below&rdquo; (up to 10%) and &ldquo;well above or below&rdquo; beyond that.</p>
        <p>Under the card you can switch between your flats to see the last 10 resale sales in each flat&apos;s own block. They show what similar units really sold for. The estimate is not an average of them.</p>
        <div className="nh-mw-range" aria-hidden="true">
          <div className="nh-rc-range">
            <span className="nh-rc-range-band" style={{ left: "22%", width: "50%" }} />
            <span className="nh-rc-range-estimate" style={{ left: "44%" }} />
            <span className="nh-rc-range-asking" style={{ left: "46%" }} />
          </div>
          <p>Asking $838,000 · Estimate $832,600 (+0.6%), in line with the estimate</p>
        </div>
      </section>

      <section id="investment-potential" className="nh-method-section nh-mw" aria-labelledby="investment-potential-heading">
        <h2 id="investment-potential-heading">{FUTURE_VALUE_NAME}</h2>
        <p className="nh-method-question">We work out how much money you might make or lose if you pay the asking price, live in the flat for 10 years, then sell it. We call this the net gain, and the ranking uses it.</p>
        <p>You put in the down payment, the loan payments and buyer&apos;s stamp duty. You get back the sale price, less the agent fee and the loan still owed. The sale price is our market estimate, grown with the market and lowered for the years of lease used up. The break-even price is the most you could pay and still get back what you put in. You can change the price, how long you stay, the market growth, the loan and the fee, but the ranking always uses the listed price and the choices the card starts from: 10 years, 2.4% market growth, a 25-year HDB loan at 2.6% and a 2% agent fee.</p>
        <p>The three market speeds come from HDB&apos;s Resale Price Index: 1.0% a year is the weakest 10 years since 2000, 2.4% is the average since the 1996 peak, and 4.2% is the last 10 years. The same speed is used for every town, because a block&apos;s past growth said little about its later growth. What a shorter lease costs comes from about 237,000 resale sales between 2017 and 2026.</p>
        <p>It&apos;s a projection, not a promise. The card leaves out renovation, legal fees, property tax, repairs, inflation and the rent you save. We don&apos;t project a flat once its lease would fall below 40 years, because too few flats that old have sold.</p>
      </section>

      <section id="bus-train" className="nh-method-section nh-mw" aria-labelledby="bus-train-heading">
        <h2 id="bus-train-heading">Public transport connectivity</h2>
        <p className="nh-method-question">Each line is measured for every HDB block in Singapore and ranked on its own. The headline &ldquo;Top X%&rdquo; for public transport is the average of the five.</p>
        <MeasureTable rows={[
          ["Walking and waiting time to your quickest bus or train", "walk plus typical wait", "min", "Shorter is better"],
          ["Towns within 60 min by direct bus", "out of 37 towns, with walking and waiting", "count", "More is better"],
          ["Towns within 60 min by bus, changing once at most", "the same 37 towns, so never fewer than by direct bus", "count", "More is better"],
          ["Stations within 30 min by train", "", "count", "More is better"],
          ["Walking and waiting time if your usual stop is down", "best route that doesn't share your usual stop or line", "min", "Shorter is better"],
        ]} />
      </section>

      <section id="driving" className="nh-method-section nh-mw" aria-labelledby="driving-heading">
        <h2 id="driving-heading">Driving connectivity</h2>
        <p className="nh-method-question">The same Singapore-wide ranking for three driving lines. The green sign shows the expressway you reach first.</p>
        <MeasureTable rows={[
          ["Drive to the nearest major road", "expressway or major road, at a normal hour", "min", "Shorter is better"],
          ["Extra time at the morning peak", "weekday 8 am compared with 11 am", "min", "Less is better"],
          ["Extra time to the next nearest major road", "the quickest drive to a major road that avoids at least a third of the usual one", "min", "Less is better"],
        ]} />
      </section>

      <section id="schools-rings" className="nh-method-section nh-mw" aria-labelledby="schools-rings-heading">
        <h2 id="schools-rings-heading">Schools near each flat</h2>
        <p className="nh-method-question">Each flat sits in the middle of two rings, 1 km and 2 km. The dots are schools from the MOE school list, placed by direction and distance. Your school is the yellow star.</p>
        <p>Distances are straight-line. Living within 1 or 2 km doesn&apos;t guarantee a place, so check MOE&apos;s registration rules. Schools are not ranked across Singapore.</p>
      </section>

      <section id="your-trips" className="nh-method-section nh-mw" aria-labelledby="your-trips-heading">
        <h2 id="your-trips-heading">Your trips</h2>
        <p className="nh-method-question">If you add a place you go often, we time the trip from each flat by public transport or by car, whichever you choose, at the day and time you leave. You also see the route on a map. The time shows under &ldquo;At a glance&rdquo; and is compared between your flats only.</p>
      </section>

      <section id="data-sources" className="nh-method-section nh-mw" aria-labelledby="data-sources-heading">
        <h2 id="data-sources-heading">Where the data comes from</h2>
        <ul className="nh-method-facts">
          <li>Listings: the pages you paste.</li>
          <li>Prices: HDB resale transactions on data.gov.sg.</li>
          <li>Public transport: LTA and OneMap.</li>
          <li>Roads: OneMap and OpenStreetMap, with Mapbox traffic for the peak-hour delay.</li>
          <li>Schools: the MOE school list.</li>
        </ul>
      </section>
    </>
  );
}
