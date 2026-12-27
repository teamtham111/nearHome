import type { CSSProperties, ReactNode } from "react";

// The two animated drawings on the homepage cards. Without the animation (reduced
// motion, or no JavaScript) they show their finished state.

const INK = "var(--ink)";
const TEAL = "var(--pine-mid)";
const PINE = "var(--pine)";
const AMBER = "var(--warn-mid)";
const DARK = "#17262b";

const timing = (delay: number, duration: number): CSSProperties => ({ animationDelay: `${delay.toFixed(2)}s`, animationDuration: `${duration}s` });

function Line({ d, color, width, delay, duration }: { d: string; color: string; width: number; delay: number; duration: number }) {
  return <path className="nh-fs-draw" d={d} pathLength={100} fill="none" stroke={color} strokeWidth={width} strokeLinecap="round" strokeLinejoin="round" strokeDasharray="100 200" style={timing(delay, duration)} />;
}

function Dot({ x, y, r, fill, stroke, delay }: { x: number; y: number; r: number; fill: string; stroke: string; delay: number }) {
  return <circle className="nh-fs-pop" cx={x} cy={y} r={r} fill={fill} stroke={stroke} strokeWidth={2} style={timing(delay, 0.35)} />;
}

function Walk({ from, to, count }: { from: [number, number]; to: [number, number]; count: number }) {
  return (
    <>
      {Array.from({ length: count }, (_, index) => {
        const along = index / (count - 1);
        return <circle key={index} className="nh-fs-fade" cx={+(from[0] + (to[0] - from[0]) * along).toFixed(1)} cy={+(from[1] + (to[1] - from[1]) * along).toFixed(1)} r={2.8} fill={INK} style={timing(0.3 + index * 0.2, 0.15)} />;
      })}
    </>
  );
}

/** An HDB block, centred on x, y. */
function Flat({ x, y, scale = 1 }: { x: number; y: number; scale?: number }) {
  return (
    <g transform={`translate(${x} ${y}) scale(${scale})`}>
      <rect x={-10} y={-15} width={20} height={30} rx={2} fill={INK} />
      <path d="M-5-8h3M2-8h3M-5-1h3M2-1h3M-5 6h3M2 6h3" stroke="#fff" strokeWidth={2.5} />
    </g>
  );
}

/** A green double-decker, side on. */
function Bus() {
  const green = "#76b82a";
  return (
    <>
      <rect y={2} width={88} height={51} rx={6} fill={green} />
      <path d="M0 46h88v2q0 5-5 5H5q-5 0-5-5Z" fill="#4f8a1c" />
      <rect x={5} y={8} width={83} height={14} rx={2} fill={DARK} />
      <rect x={5} y={29} width={46} height={12} rx={2} fill={DARK} />
      <path d="M20 9v13M35 9v13M50 9v13M65 9v13M20 30v11M35 30v11" stroke={green} strokeWidth={1.6} />
      <rect x={54} y={28} width={16} height={23} rx={1.5} fill="#dfeaf0" stroke={DARK} strokeWidth={1.6} />
      <path d="M62 28v23" stroke={DARK} strokeWidth={1.6} />
      <rect x={74} y={31} width={14} height={13} rx={2} fill={DARK} />
      <rect x={72} y={23.5} width={16} height={6} rx={1} fill={DARK} />
      <path d="M75 26.5h10" stroke="#ffb52e" strokeWidth={2.6} />
      <circle cx={85} cy={48} r={1.8} fill="#fff3c4" />
      {[18, 72].map((x) => <g key={x}><circle cx={x} cy={53} r={7} fill={DARK} /><circle cx={x} cy={53} r={2.8} fill="#cfd6d2" /></g>)}
    </>
  );
}

/** A white train with a red band, side on. */
function Train() {
  const trim = "#8f9a97";
  return (
    <>
      <path d="M4 2h76q9 0 13 11l6 17q2 8-6 8H4q-4 0-4-4V6q0-4 4-4Z" fill="#fff" stroke={trim} strokeWidth={1.4} />
      <path d="M.7 26h96.8l1.5 4.5H.7Z" fill="#d42e12" />
      <path d="M79 7h3q4 0 6.5 6L92 23H79Z" fill={DARK} />
      {[4, 38].map((x) => <rect key={x} x={x} y={10} width={13} height={12} rx={2} fill={DARK} />)}
      {[20, 54].map((x) => (
        <g key={x}>
          <rect x={x} y={8} width={15} height={27} rx={1} fill="#eef1ef" stroke={trim} strokeWidth={1.2} />
          <path d={`M${x + 7.5} 8v27`} stroke={trim} strokeWidth={1.2} />
          <rect x={x + 2} y={11} width={4} height={11} rx={1} fill={DARK} />
          <rect x={x + 9} y={11} width={4} height={11} rx={1} fill={DARK} />
        </g>
      ))}
      <circle cx={94} cy={34} r={1.8} fill="#ffd36b" stroke={trim} strokeWidth={0.6} />
      <path d="M10 41h18M60 41h18" stroke={DARK} strokeWidth={5} strokeLinecap="round" />
      <path d="M-4 45.5h108" stroke={trim} strokeWidth={1.6} />
    </>
  );
}

function Scene({ label, height, captions, children }: { label: string; height: number; captions: Array<{ text: string; color: string; delay: number }>; children: ReactNode }) {
  return (
    <div className="nh-fs">
      <svg viewBox={`0 0 360 ${height}`} role="img" aria-label={label}>{children}</svg>
      <ul>
        {captions.map((caption) => <li key={caption.text} className="nh-fs-fade" style={timing(caption.delay, 0.4)}><i style={{ background: caption.color }} />{caption.text}</li>)}
      </ul>
    </div>
  );
}

const AREAS: Array<[number, number]> = [[204, 20], [240, 14], [276, 18], [310, 34], [338, 62], [332, 96], [298, 118], [256, 130], [212, 136], [250, 62], [292, 78], [252, 96]];

/** Walk to the bus or the MRT, then see how far each one goes. */
export function TransportScene({ areas, stations }: { areas: number; stations: number }) {
  const shown = AREAS.slice(0, areas);
  const firstLine = Math.min(13, stations);
  const secondLine = Math.min(12, stations - firstLine);
  return (
    <Scene
      label={`Walk from the flat to the bus stop or the MRT. Direct buses go to ${areas} towns, and trains reach ${stations} stations within 30 minutes.`}
      height={242}
      captions={[{ text: "Walk and wait", color: INK, delay: 0.3 }, { text: "Direct buses to each town", color: TEAL, delay: 2.1 }, { text: "Trains, within 30 min", color: PINE, delay: 4.5 }]}
    >
      <Walk from={[37, 108]} to={[66, 86]} count={5} />
      <Walk from={[37, 142]} to={[62, 176]} count={5} />
      {shown.map(([x, y], index) => (
        <g key={index}>
          <Line d={`M162 74Q${Math.round(162 + (x - 162) * 0.35)} ${Math.round(y + (74 - y) * 0.25)} ${x} ${y}`} color={TEAL} width={2.5} delay={2.1 + index * 0.22} duration={0.45} />
          <Dot x={x} y={y} r={11} fill="#cfe0d2" stroke={TEAL} delay={2.45 + index * 0.22} />
        </g>
      ))}
      <Line d="M172 196H352" color={PINE} width={4} delay={4.5} duration={0.9} />
      <Line d="M172 196Q180 220 198 220H352" color={AMBER} width={4} delay={4.9} duration={0.7} />
      {Array.from({ length: firstLine }, (_, index) => <Dot key={index} x={186 + index * 13.5} y={196} r={4} fill="#fff" stroke={PINE} delay={4.8 + index * 0.06} />)}
      {Array.from({ length: secondLine }, (_, index) => <Dot key={index} x={+(203 + index * 13.4).toFixed(1)} y={220} r={4} fill="#fff" stroke={AMBER} delay={5.2 + index * 0.06} />)}
      <g transform="translate(74 42)"><g className="nh-fs-pop" style={timing(0.1, 0.4)}><Bus /></g></g>
      <g transform="translate(70 172)"><g className="nh-fs-pop" style={timing(0.2, 0.4)}><Train /></g></g>
      <text x={118} y={120}>Bus</text>
      <text x={120} y={236}>MRT</text>
      <Flat x={22} y={125} scale={1.25} />
    </Scene>
  );
}

/** The usual way out, the same drive at the morning peak, then the way to the next nearest major road. */
export function DrivingScene({ road }: { road: string }) {
  const usual = "M40 132H128Q146 132 146 114V100Q146 82 164 82H262Q280 82 280 56";
  return (
    <Scene
      label={`The usual way from the flat to the ${road}, the same drive at the 8 am peak, and the way to the next nearest major road.`}
      height={200}
      captions={[{ text: "Usual way out", color: INK, delay: 0.3 }, { text: "Slower at 8 am", color: AMBER, delay: 2.4 }, { text: "To the next nearest major road", color: TEAL, delay: 4.4 }]}
    >
      <rect y={30} width={360} height={26} fill="var(--pine-soft)" />
      <path d="M0 43h360" stroke="#fff" strokeWidth={2} strokeDasharray="12 9" />
      <Line d="M27 148v10q0 10 13 10h276q16 0 16-16V56" color={TEAL} width={4} delay={4.4} duration={1.3} />
      <Line d={usual} color={INK} width={9} delay={0.3} duration={1.5} />
      <Line d={usual} color={AMBER} width={4} delay={2.4} duration={1.6} />
      <g className="nh-fs-fade" style={timing(4.1, 0.3)}>
        <circle cx={146} cy={107} r={11} fill="var(--worse)" />
        <path d="M141.5 102.5l9 9M150.5 102.5l-9 9" stroke="#fff" strokeWidth={2.5} strokeLinecap="round" />
      </g>
      <rect x={196} y={32} width={44} height={22} rx={4} fill="#1f6b3f" stroke="#fff" strokeWidth={2} />
      <text x={218} y={48} style={{ fontSize: 13, fill: "#fff" }}>{road}</text>
      <Flat x={26} y={132} />
    </Scene>
  );
}
