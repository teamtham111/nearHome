// The drawings of the laundry day look. Every score is washing: one shirt is one point out of 10.

/** A score out of 100 as a number of shirts. */
export const shirtsFor = (score: number) => Math.max(0, Math.min(10, Math.round(score / 10)));

export type ShirtTone = "better" | "weaker" | "even" | "fresh";

/** A bamboo pole pushed out of the window, threaded through the sleeves. A shorter `len` gives bigger shirts, for narrow columns. */
export function Pole({ score, tone, len = 254 }: { score: number; tone: ShirtTone; len?: number }) {
  const count = shirtsFor(score);
  const step = (len - 6) / 10;
  const w = Math.min(21, step * 0.86);
  const c = w / 21;
  const h = 38;
  const y = (x: number) => 31 - 9 * (x / len);
  return (
    <svg className={`ld-pole is-${tone}`} viewBox={`0 0 ${len + 4} 78`} role="img" aria-label={`${count} out of 10`}>
      <path d={`M0 ${y(0)}L${len} ${y(len)}`} className="ld-bamboo" fill="none" />
      {[0.13, 0.34, 0.55, 0.75, 0.95].map((t) => <path key={t} d={`M${t * len} ${y(t * len) - 2.6}v5.2`} className="ld-node" />)}
      {Array.from({ length: count }, (_, k) => {
        const x = 5 + k * step;
        return <path key={k} transform={`translate(${x.toFixed(1)} ${(y(x + w / 2) - 2.4).toFixed(2)}) rotate(-2)`} className="ld-shirt" d={`M0 0h${7 * c}q${3.5 * c} 4.5 ${7 * c} 0H${w}v11h-${3.4 * c}V${h}H${3.4 * c}V11H0z`} />;
      })}
      <path d="M0 25v12" className="ld-socket" />
    </svg>
  );
}

const CORD_SHIRT = "M0 0h5.61q2.89 3.72 5.78 0H17v9.92h-2.89V31H2.89V9.92H0z";

/** On a phone there are no poles: the same shirts hang on a cord inside the window. */
export function Cord({ score, tone }: { score: number; tone: ShirtTone }) {
  const count = shirtsFor(score);
  return (
    <svg className={`ld-cordline is-${tone}`} viewBox="0 0 200 36" role="img" aria-label={`${count} out of 10`}>
      <path className="ld-string" d="M0 4H200" />
      {Array.from({ length: count }, (_, k) => <path key={k} className="ld-shirt" transform={`translate(${k * 20 + 1.5} 3)`} d={CORD_SHIRT} />)}
    </svg>
  );
}

export const Louvre = () => <svg className="ld-louvre" viewBox="0 0 30 40" aria-hidden="true"><rect x="1" y="1" width="28" height="38" /><path d="M15 1v38M1 9h28M1 16.5h28M1 24h28M1 31.5h28" /></svg>;

/** The pillars on the ground floor. */
export const VoidDeck = ({ flats }: { flats: string[] }) => <div className="ld-floor ld-deck" aria-hidden="true"><span className="ld-lab" />{flats.map((id, i) => <div key={id} className={`ld-b${i}`}><i /><i /><i /><i /><i /></div>)}</div>;

// Drawn by hand, like a child's sun: uneven lines around a wobbly circle.
const sunLines = (bent: boolean) => Array.from({ length: 12 }, (_, k) => {
  const angle = ((k * 30 + [0, 4, -3, 2, -4, 3][k % 6]) * Math.PI) / 180;
  const from = bent ? 37 + (k % 3) : 38;
  const to = [57, 50, 55, 48][k % 4];
  const at = (r: number, a: number) => `${(Math.cos(a) * r).toFixed(1)} ${(Math.sin(a) * r).toFixed(1)}`;
  return `M${at(from, angle)}${bent ? `Q${at((from + to) / 2, angle + (k % 2 ? 0.05 : -0.05))} ` : "L"}${at(to, angle)}`;
}).join("");

export const Sun = ({ at, bent = false }: { at?: string; bent?: boolean }) => (
  <g transform={at} stroke="#ffab1f" strokeLinecap="round" strokeLinejoin="round">
    <path d="M-2 -27C14 -29 27 -17 27 -1C28 15 15 27 -1 27C-17 28 -28 15 -27 -1C-27 -16 -15 -27 3 -28" fill="#ffc04a" strokeWidth="5" />
    <path d={sunLines(bent)} fill="none" strokeWidth="6" />
  </g>
);

/** The best match gets the sun: clear of the block's top right corner, with one wide beam that runs down across the block. */
export function Shine({ high = false }: { high?: boolean }) {
  const cx = 438;
  const cy = high ? -114 : -60;
  return (
    <svg className="ld-shine" viewBox="0 0 480 480" aria-hidden="true">
      <defs>
        <radialGradient id="ld-ray" gradientUnits="userSpaceOnUse" cx={cx} cy={cy} r="640"><stop offset=".05" stopColor="#ffd05e" stopOpacity=".46" /><stop offset=".45" stopColor="#ffd774" stopOpacity=".28" /><stop offset="1" stopColor="#ffd882" stopOpacity="0" /></radialGradient>
        <filter id="ld-soft" x="-20%" y="-20%" width="140%" height="140%"><feGaussianBlur stdDeviation="5" /></filter>
      </defs>
      <path d={`M${cx - 22} ${cy - 14}L-130 ${cy + 78}L310 600L${cx + 20} ${cy + 16}z`} fill="url(#ld-ray)" filter="url(#ld-soft)" />
      <Sun at={`translate(${cx} ${cy})`} bent />
    </svg>
  );
}

const Head = ({ y }: { y: number }) => <g transform={`translate(0 ${y})`}><circle cx="40" cy="7" r="6.5" fill="#c3c9d2" /><circle cx="40" cy="26" r="14.5" fill="#f1c6a0" /><path d="M25 27Q24 10 40 10t15 17q-3-9-10-11-8 5-20 11z" fill="#d5dae1" /><g fill="none" stroke="#3a2030" strokeWidth="1.3" strokeLinecap="round"><circle cx="34" cy="27" r="4.3" /><circle cx="46" cy="27" r="4.3" /><path d="M38.3 27h3.400M32 27.500q2-2.5 4 0M44 27.500q2-2.5 4 0" /></g><path d="M35 33.500q5 5.5 10 0z" fill="#a3322a" /><circle cx="29.5" cy="32" r="2.2" fill="#f09a86" /><circle cx="50.5" cy="32" r="2.2" fill="#f09a86" /></g>;
const dots = (pts: number[][]) => pts.map(([x, y]) => <circle key={`${x}${y}`} cx={x} cy={y} r="1.7" fill="#fff" />);
/** Grandma cheers from the winning roof, and sits with her fan while the flats are being checked. */
export const Grandma = ({ sitting = false }: { sitting?: boolean }) => { return !sitting ? <svg className="ld-gran" viewBox="0 0 80 100" role="img" aria-label="A grandma on the roof, cheering"><path d="M30 70h8.500v23H30zM41.5 70H50v23h-8.500z" fill="#5b3a4e" /><path d="M26 97q0-5 6-5h7v5zM54 97q0-5-6-5h-7v5z" fill="#a3322a" />
    <g fill="none" strokeLinecap="round"><path d="M29 50L13 27M51 50L67 27" stroke="#f1c6a0" strokeWidth="6.5" /><path d="M29 51L20 38M51 51L60 38" stroke="#e8638a" strokeWidth="9.5" /></g><circle cx="12" cy="24" r="4.5" fill="#f1c6a0" /><circle cx="68" cy="24" r="4.5" fill="#f1c6a0" />
    <path d="M27 46q13-7 26 0l4 28H23z" fill="#e8638a" />{dots([[32, 53], [40, 59], [48, 53], [31, 66], [49, 66]])}<Head y={3} /></svg>
  : <svg className="ld-gran is-sit" viewBox="0 0 80 100" role="img" aria-label="A grandma sitting on the roof with a fan"><path d="M20 47q0-5 5-5h30q5 0 5 5v32H20z" fill="#e4574a" stroke="#a3322a" /><path d="M22 78l-3 19M58 78l3 19" stroke="#a3322a" strokeWidth="4" strokeLinecap="round" />
    <path d="M27 51q13-7 26 0l3 25H24z" fill="#e8638a" />{dots([[33, 57], [40, 63], [47, 57], [32, 69]])}<path d="M25 73q15-5 30 0v9H50v12h-8.500V83h-3v11H30V82h-5z" fill="#5b3a4e" /><path d="M26 98q0-5 6-5h7v5zM54 98q0-5-6-5h-7v5z" fill="#a3322a" />
    <g fill="none" strokeLinecap="round"><path d="M28 56L25 68l9 4M52 56l8 9 5-8" stroke="#f1c6a0" strokeWidth="6" /><path d="M28 56l-2.5 8M52 56l4.5 5" stroke="#e8638a" strokeWidth="8.5" /></g><path d="M65 58l3-9" stroke="#8a4520" strokeWidth="2.5" strokeLinecap="round" /><ellipse cx="70" cy="40" rx="8.5" ry="10" transform="rotate(14 70 40)" fill="#eec27a" stroke="#a86c12" /><path d="M68.5 48.500l3-17M65.5 44l9-8" stroke="#a86c12" strokeWidth=".8" /><Head y={8} /></svg>; };
