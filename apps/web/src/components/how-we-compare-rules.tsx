import { BlockIcons } from "@/components/result-cards";
import { MethodologyDiagram } from "@/components/methodology-diagrams";
import { FUTURE_VALUE_NAME } from "@/lib/future-value";
import { topBottomLabel } from "@/lib/percentile-labels";
import {
  PRIORITY_WEIGHTS_BY_RANK,
  TIE_THRESHOLD,
  affordabilityScore,
  futureValueScore,
  leaseScore,
  rescaledWeights,
  round1,
  spaceScore,
} from "@/lib/methodology-scoring";

/** The "full rules" part of the How we compare flats page, in page order. */
export const RULES_SECTIONS = [
  { id: "best-match-rules", label: "How the best match is worked out" },
  { id: "one-flat", label: "One flat, start to finish" },
  { id: "singapore-ranking", label: "How the Singapore ranking works" },
  { id: "what-each-line-measures", label: "What each line measures" },
  { id: "missing-data", label: "Missing data and close calls" },
];

const pct = (weight: number) => `${Math.round(weight * 100)}%`;
const money = (value: number) => `$${value.toLocaleString("en-SG")}`;

// Worked example: the same Bishan and Serangoon flats the walkthrough uses.
const SAMPLE = { askingPrice: 838_000, budget: 900_000, floorAreaSqm: 112, leaseYears: 63 };
const BISHAN_TRANSPORT_BEATS = [71, 62, 66, 90, 86];
const BISHAN_TRANSPORT = BISHAN_TRANSPORT_BEATS.reduce((sum, value) => sum + value, 0) / BISHAN_TRANSPORT_BEATS.length;
const SAMPLE_GAIN = 7.5;
const SERANGOON_SCORES = [100, 7, 84];

function Curve({ path, ticks }: { path: string; ticks: Array<[number, string]> }) {
  return (
    <svg className="nh-hw-curve" viewBox="0 0 160 66" aria-hidden="true">
      <line x1="4" y1="46" x2="156" y2="46" stroke="#d4d4c7" />
      <path d={path} fill="none" stroke="#174d45" strokeWidth="2.5" strokeLinejoin="round" />
      {ticks.map(([x, label]) => (
        <g key={label}>
          <line x1={x} y1="46" x2={x} y2="50" stroke="#8f948c" />
          <text x={x} y="62" fontSize="10" fill="#586761" textAnchor="middle">{label}</text>
        </g>
      ))}
    </svg>
  );
}

function FairPriceCurve() {
  return (
    <svg className="nh-hw-curve" viewBox="0 0 160 66" aria-hidden="true">
      <line x1="4" y1="46" x2="156" y2="46" stroke="#d4d4c7" />
      <line x1="80" y1="4" x2="80" y2="50" stroke="#8f948c" strokeDasharray="2 3" />
      <path d="M8 6L152 40" fill="none" stroke="#174d45" strokeWidth="2.5" />
      <text x="8" y="62" fontSize="10" fill="#586761">Below</text>
      <text x="80" y="62" fontSize="10" fill="#586761" textAnchor="middle">Estimate</text>
      <text x="152" y="62" fontSize="10" fill="#586761" textAnchor="end">Above</text>
    </svg>
  );
}

function SchoolRings() {
  return (
    <svg className="nh-hw-curve" viewBox="0 0 160 66" aria-hidden="true">
      <circle cx="34" cy="33" r="28" fill="none" stroke="#b8cbbd" />
      <circle cx="34" cy="33" r="14" fill="rgba(23,77,69,.08)" stroke="#b8cbbd" />
      <circle cx="40" cy="27" r="3" fill="#174d45" />
      <circle cx="56" cy="43" r="3" fill="#174d45" />
      <circle cx="16" cy="48" r="3" fill="#174d45" />
      <text x="72" y="27" fontSize="10" fill="#586761">Inner ring 15 pts</text>
      <text x="72" y="45" fontSize="10" fill="#586761">Outer ring 5 pts</text>
    </svg>
  );
}

function CorridorDiagram() {
  return (
    <svg className="nh-hw-diagram" viewBox="0 0 520 200" role="img" aria-label="Buses 52, 88 and 162 run along the same road to Toa Payoh and count as one corridor. Bus 410 goes to Ang Mo Kio and is a second corridor. The flat reaches 2 areas by direct bus, not 4.">
      <rect x="20" y="88" width="18" height="26" rx="2" fill="#182e2b" />
      <text x="29" y="132" fontSize="12" fill="#182e2b" textAnchor="middle">Home</text>
      <path d="M40 100H82" stroke="#8f948c" strokeDasharray="3 3" />
      <circle cx="90" cy="100" r="7" fill="#fff" stroke="#174d45" strokeWidth="2.5" />
      <text x="90" y="132" fontSize="12" fill="#182e2b" textAnchor="middle">Bus stop</text>
      <rect x="150" y="18" width="250" height="56" rx="8" fill="#e2ebe2" />
      <path d="M97 96C130 60 150 46 180 38H390" fill="none" stroke="#174d45" strokeWidth="2.5" />
      <path d="M97 98C130 66 150 52 180 46H390" fill="none" stroke="#174d45" strokeWidth="2.5" />
      <path d="M97 100C130 72 150 58 180 54H390" fill="none" stroke="#174d45" strokeWidth="2.5" />
      <text x="200" y="32" fontSize="11" fill="#0f342e">Bus 52, 88, 162: same road</text>
      <text x="200" y="68" fontSize="11" fill="#0f342e" fontWeight="600">Corridor 1 (counts once)</text>
      <text x="410" y="50" fontSize="12" fill="#182e2b">To Toa Payoh</text>
      <rect x="150" y="128" width="250" height="44" rx="8" fill="#e2ebe2" />
      <path d="M97 100H122C150 100 150 150 182 150H390" fill="none" stroke="#174d45" strokeWidth="2.5" />
      <text x="200" y="142" fontSize="11" fill="#0f342e">Bus 410</text>
      <text x="200" y="166" fontSize="11" fill="#0f342e" fontWeight="600">Corridor 2</text>
      <text x="410" y="154" fontSize="12" fill="#182e2b">To Ang Mo Kio</text>
      <text x="20" y="194" fontSize="12" fill="#586761">This flat reaches 2 areas by direct bus, not 4.</text>
    </svg>
  );
}

function DriveNotDistanceDiagram() {
  return (
    <svg className="nh-hw-diagram" viewBox="0 0 460 150" role="img" aria-label="The PIE is about 100 metres from home in a straight line, but there is no way on there, so it doesn't count. The drive to the nearest slip road takes 6 minutes, and that is the time we use.">
      <rect x="0" y="20" width="460" height="22" fill="#e3e1da" />
      <text x="452" y="35" fontSize="11" fill="#586761" textAnchor="end">Major road (for example PIE)</text>
      <rect x="60" y="104" width="16" height="22" rx="1" fill="#182e2b" />
      <text x="68" y="142" fontSize="11" fill="#182e2b" textAnchor="middle">Home</text>
      <path d="M68 102V50" stroke="#b3261e" strokeWidth="2" strokeDasharray="4 4" />
      <text x="64" y="61" fontSize="13" fill="#b3261e" textAnchor="end" fontWeight="700">×</text>
      <text x="80" y="72" fontSize="11" fill="#b3261e">About 100 m in a straight line,</text>
      <text x="80" y="86" fontSize="11" fill="#b3261e">but no way on: doesn&apos;t count</text>
      <path d="M78 118H250C285 118 300 90 300 46" fill="none" stroke="#1e6b34" strokeWidth="2.5" />
      <circle cx="300" cy="44" r="4" fill="#1e6b34" />
      <text x="312" y="92" fontSize="11" fill="#1e6b34">Slip road: 6 min,</text>
      <text x="312" y="106" fontSize="11" fill="#1e6b34">this one counts</text>
    </svg>
  );
}

export function HowWeCompareRules() {
  const two = rescaledWeights([true, true, false]);
  const budgetPct = (SAMPLE.askingPrice / SAMPLE.budget) * 100;
  const price = round1(affordabilityScore(SAMPLE.askingPrice, SAMPLE.budget));
  const space = round1(spaceScore(SAMPLE.floorAreaSqm));
  const lease = round1(leaseScore(SAMPLE.leaseYears));
  const bishanScores = [price, space, BISHAN_TRANSPORT];
  const parts = bishanScores.map((score, index) => round1(score * PRIORITY_WEIGHTS_BY_RANK[index]));
  const bishanTotal = round1(parts.reduce((sum, value) => sum + value, 0));
  const serangoonTotal = round1(SERANGOON_SCORES.reduce((sum, score, index) => sum + score * PRIORITY_WEIGHTS_BY_RANK[index], 0));
  const labels = ["Price vs budget", "Space", "Public transport"];

  return (
    <>
      <h2 className="nh-hw-rules-title">The full rules</h2>

      <section id="best-match-rules" className="nh-method-section nh-hw" aria-labelledby="best-match-rules-heading">
        <h2 id="best-match-rules-heading">How the best match is worked out</h2>
        <p className="nh-method-question">Each of your priorities gives every flat a score from 0 to 100. Your first priority counts {pct(PRIORITY_WEIGHTS_BY_RANK[0])}, the second {pct(PRIORITY_WEIGHTS_BY_RANK[1])} and the third {pct(PRIORITY_WEIGHTS_BY_RANK[2])}, and the flat with the highest total is the best match. A flat is never scored up or down because of the other flats on your list.</p>
        <div className="nh-mw-table-wrap">
          <table className="nh-mw-table nh-hw-table">
            <thead><tr><th scope="col">Priority</th><th scope="col">How the 0 to 100 score is set</th><th scope="col">Shape</th></tr></thead>
            <tbody>
              <tr>
                <th scope="row">Price vs budget</th>
                <td>100 if the asking price is 75% of your budget or less. Each 1% above that takes off 2 points, so it reaches 0 at 125% of your budget.<small>{money(SAMPLE.askingPrice)} on a {money(SAMPLE.budget)} budget is {budgetPct.toFixed(1)}%, so 100 − {(budgetPct - 75).toFixed(1)} × 2 = {price.toFixed(1)}</small></td>
                <td><Curve path="M4 6H48L122 42H156" ticks={[[48, "75%"], [122, "125%"]]} /></td>
              </tr>
              <tr>
                <th scope="row">Space</th>
                <td>0 at 60 sqm, rising evenly to 100 at 120 sqm.<small>{SAMPLE.floorAreaSqm} sqm scores {space.toFixed(1)}</small></td>
                <td><Curve path="M4 42H34L120 6H156" ticks={[[34, "60"], [120, "120 sqm"]]} /></td>
              </tr>
              <tr>
                <th scope="row">Lease left</th>
                <td>0 at 40 years, rising evenly to 100 at 80 years.<small>{SAMPLE.leaseYears} years scores {lease.toFixed(1)}</small></td>
                <td><Curve path="M4 42H34L120 6H156" ticks={[[34, "40 yrs"], [120, "80 yrs"]]} /></td>
              </tr>
              <tr>
                <th scope="row">Public transport</th>
                <td>The average of the flat&apos;s five Singapore rankings, as a &ldquo;beats&rdquo; figure. &ldquo;{topBottomLabel(BISHAN_TRANSPORT)}&rdquo; means it beats {BISHAN_TRANSPORT}% of HDB blocks, so it scores {BISHAN_TRANSPORT}.<small>Bishan beats {BISHAN_TRANSPORT_BEATS.join(", ")}%: average {BISHAN_TRANSPORT}</small></td>
                <td><BlockIcons betterThanPct={BISHAN_TRANSPORT} tone="better" /></td>
              </tr>
              <tr>
                <th scope="row">Driving</th>
                <td>The flat&apos;s Singapore ranking for the drive to the nearest major road, as a &ldquo;beats&rdquo; figure. &ldquo;{topBottomLabel(55)}&rdquo; means it beats 55% of HDB blocks, so it scores 55.<small>Bishan beats 55%: scores 55</small></td>
                <td className="nh-hw-shape-text">Ranked the same way as public transport, using one line</td>
              </tr>
              <tr>
                <th scope="row">Schools</th>
                <td>15 points for each school within 1 km and 5 for each school 1 to 2 km away, up to 100.<small>1 within 1 km and 4 more within 2 km: 15 + 20 = 35</small></td>
                <td><SchoolRings /></td>
              </tr>
              <tr>
                <th scope="row">Fair price</th>
                <td>50 when the asking price matches our estimate. Each 1% below the estimate adds 5 points and each 1% above takes 5 off. When we&apos;re less sure of the estimate, the effect is smaller.<small>0.6% above the estimate scores about 47</small></td>
                <td><FairPriceCurve /></td>
              </tr>
              <tr>
                <th scope="row">{FUTURE_VALUE_NAME}</th>
                <td>0 for no gain on the fair price estimate after 10 years, rising evenly to 100 for a gain of 20%. The asking price isn&apos;t counted. The market always grows 2.4% a year here, whatever you set on the card. A flat with under 50 years of lease left scores 0.<small>A gain of {SAMPLE_GAIN}% scores about {Math.round(futureValueScore(SAMPLE_GAIN))}</small></td>
                <td><Curve path="M4 42H34L120 6H156" ticks={[[34, "0%"], [120, "+20%"]]} /></td>
              </tr>
            </tbody>
          </table>
        </div>
        <p className="nh-hw-after">With two priorities the weights become {pct(two[0])} and {pct(two[1])}. With one, it is 100%. Tap a priority on the comparison page and the same sums run again straight away.</p>
      </section>

      <section id="one-flat" className="nh-method-section nh-hw" aria-labelledby="one-flat-heading">
        <h2 id="one-flat-heading">One flat, start to finish</h2>
        <p className="nh-method-question">Blk 214 Bishan Street 23: {money(SAMPLE.askingPrice)}, {SAMPLE.floorAreaSqm} sqm, {SAMPLE.leaseYears} years of lease. The buyer&apos;s budget is {money(SAMPLE.budget)} and their priorities are price vs budget, space, then public transport.</p>
        <div className="nh-hw-calc">
          {labels.map((label, index) => (
            <div key={label}>
              <span>{["1st", "2nd", "3rd"][index]} · {label}{index === 2 && <BlockIcons betterThanPct={BISHAN_TRANSPORT} tone="better" />}</span>
              <small>{bishanScores[index].toFixed(1)} × {pct(PRIORITY_WEIGHTS_BY_RANK[index])}</small>
              <b>{parts[index].toFixed(1)}</b>
            </div>
          ))}
          <div className="nh-hw-calc-total">
            <span>Bishan&apos;s total</span>
            <small>{parts.map((value) => value.toFixed(1)).join(" + ")}</small>
            <b>{bishanTotal.toFixed(1)}</b>
          </div>
        </div>
        <p className="nh-hw-after">Serangoon, worked out the same way, scores {SERANGOON_SCORES.join(", ").replace(/, (\d+)$/, " and $1")}, for a total of {serangoonTotal.toFixed(1)}. Bishan is ahead by {round1(bishanTotal - serangoonTotal).toFixed(1)} points, so it&apos;s the best match.</p>
      </section>

      <section id="singapore-ranking" className="nh-method-section nh-hw" aria-labelledby="singapore-ranking-heading">
        <h2 id="singapore-ranking-heading">How the Singapore ranking works</h2>
        <p className="nh-method-question">Every HDB block in Singapore is measured once on each public transport and driving line, and then lined up from worst to best. A flat&apos;s place in that line is what &ldquo;Top&rdquo; and &ldquo;Bottom&rdquo; describe.</p>
        <div className="nh-hw-strip" aria-label={`Bishan beats ${BISHAN_TRANSPORT}% of blocks, so it is ${topBottomLabel(BISHAN_TRANSPORT)}`}>
          <i style={{ left: `${BISHAN_TRANSPORT}%` }} />
          <span className="nh-hw-strip-l">Worst block</span>
          <span className="nh-hw-strip-m" style={{ left: `${BISHAN_TRANSPORT}%` }}>Bishan: beats {BISHAN_TRANSPORT}%, so {topBottomLabel(BISHAN_TRANSPORT)}</span>
          <span className="nh-hw-strip-r">Best block</span>
        </div>
        <div className="nh-method-grid">
          <div className="nh-method-card"><h3>Ties count as not beaten</h3><p>&ldquo;Beats 75%&rdquo; means 75% of blocks did strictly worse. Blocks with the same result aren&apos;t counted as beaten.</p></div>
          <div className="nh-method-card"><h3>Your list doesn&apos;t change it</h3><p>A block is always compared with every HDB block, never with the other flats you paste.</p></div>
          <div className="nh-method-card"><h3>Worst isn&apos;t the same as unavailable</h3><p>If the routes worked but there&apos;s nothing practical (no frequent bus, no station within reach), the block ranks last on that line. If our data or routing failed, the line shows as unavailable and is left out.</p></div>
          <div className="nh-method-card"><h3>Real minutes on screen</h3><p>The walk and wait for your quickest bus or train, and for your backup, are ranked on an effort figure where walking and waiting weigh more. What you see is the real time: walk plus typical wait.</p></div>
        </div>
      </section>

      <section id="what-each-line-measures" className="nh-method-section nh-hw" aria-labelledby="what-each-line-measures-heading">
        <h2 id="what-each-line-measures-heading">What each line measures</h2>
        <p className="nh-method-question">The definitions behind each row of the public transport and driving cards.</p>

        <h3 className="nh-hw-sub">Public transport</h3>
        <dl className="nh-method-terms nh-hw-terms">
          <dt>Walking and waiting time to your quickest bus or train</dt><dd>The easiest of three ways in: walk to a bus corridor, walk to a station, or take a feeder bus to a station. Typical wait is half the gap between buses at the morning peak.</dd>
          <dt>Areas you can reach by direct bus</dt><dd>Different bus corridors you can ride without changing, from every stop within a 400 m walk (about 5 minutes). A corridor only counts if its buses come at least every 15 minutes at the morning peak.</dd>
          <dt>Areas within 60 min by bus, changing once at most</dt><dd>How many of 32 well-known areas around Singapore you can reach, counting the walk and the waits. You start from any stop within a 10 min walk and change at the stop where you get off. Areas within a 15 min walk count too.</dd>
          <dt>Stations within 30 min by train</dt><dd>MRT and LRT stations you can reach within 30 minutes on the train.</dd>
          <dt>Walking and waiting time if your usual stop is down</dt><dd>The best way in that uses a different stop or station and a different bus corridor or rail line.</dd>
        </dl>
        <details className="nh-method-more">
          <summary>Diagram: what a bus corridor is <span aria-hidden="true">＋</span></summary>
          <p>A corridor is a stretch of road that buses run along towards one area. Several bus services can share a corridor, but they only count once, because they take you to the same place. A corridor counts only if a bus comes at least every 15 minutes at the morning peak.</p>
          <CorridorDiagram />
        </details>
        <details className="nh-method-more">
          <summary>Diagram: the three ways in <span aria-hidden="true">＋</span></summary>
          <MethodologyDiagram id="access-routes" />
        </details>

        <h3 className="nh-hw-sub">Driving and road access</h3>
        <dl className="nh-method-terms nh-hw-terms">
          <dt>Drive to the nearest major road</dt><dd>A confirmed drive to a real place where a car can join an expressway or major road, at a normal hour. A road that&apos;s close on the map but can&apos;t be joined doesn&apos;t count.</dd>
          <dt>Extra time at the morning peak</dt><dd>The same drives at 8 am on a weekday compared with 11 am, using typical traffic.</dd>
          <dt>Extra time to the next nearest major road</dt><dd>How much longer the backup drive takes when the usual one is jammed. The backup must avoid at least a third of the usual drive. It can join a different major road, or the same one by another path. A block with no such drive shows no backup available and ranks lowest.</dd>
        </dl>
        <details className="nh-method-more">
          <summary>Diagram: why we time the drive, not the distance <span aria-hidden="true">＋</span></summary>
          <p>On a map, a flat can look right next to an expressway. But being close isn&apos;t the same as being able to get on. There may be no slip road nearby, the road may run on a flyover or in a tunnel, or a fence or canal may sit in between.</p>
          <p>So we don&apos;t measure the straight-line distance. We plan a real drive from the block to a point where a car can legally join the road, such as a slip road or a junction, and check that the route works. In the example, the PIE is about 100 m away in a straight line, but the nearest slip road is a 6 minute drive, so the flat&apos;s time is 6 minutes.</p>
          <DriveNotDistanceDiagram />
        </details>

        <h3 className="nh-hw-sub">Schools</h3>
        <p className="nh-hw-plain">Straight-line distance from the flat to each school on the MOE list. Living within 1 or 2 km doesn&apos;t guarantee a place.</p>
      </section>

      <section id="missing-data" className="nh-method-section nh-hw" aria-labelledby="missing-data-heading">
        <h2 id="missing-data-heading">Missing data and close calls</h2>
        <div className="nh-method-grid">
          <div className="nh-method-card"><h3>When a priority can&apos;t be scored</h3><p>It&apos;s dropped for that flat and the other weights are rescaled (for example to {pct(two[0])} and {pct(two[1])}). The result is marked provisional.</p></div>
          <div className="nh-method-card"><h3>Too close to call</h3><p>If the flats&apos; totals are within {TIE_THRESHOLD} points, we say so instead of naming a winner.</p></div>
          <div className="nh-method-card"><h3>A block not ranked yet</h3><p>If any flat on your list hasn&apos;t been ranked across Singapore yet, public transport and driving fall back to our older score for every flat, so all flats are on the same scale. The result says so.</p></div>
        </div>
      </section>
    </>
  );
}
