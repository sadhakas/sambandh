import { useId } from 'react';

/** The mark without its tile: two linked rings, for drawing on the indigo cloth. */
export function Mark({ className }: { className?: string }) {
  return (
    <svg aria-hidden viewBox="74 134 364 244" fill="none" strokeWidth="30" className={className}>
      <circle cx="316" cy="256" r="92" stroke="var(--signal)" />
      <circle cx="196" cy="256" r="92" stroke="#fff" />
      <path d="M236.6 209.6A92 92 0 0 1 282 170.5" stroke="var(--cloth)" strokeWidth="52" />
      <path d="M232.8 216.7A92 92 0 0 1 289.6 167.9" stroke="var(--signal)" />
      <path d="M275.4 302.4A92 92 0 0 1 230 341.5" stroke="var(--cloth)" strokeWidth="52" />
      <path d="M279.2 295.3A92 92 0 0 1 222.4 344.1" stroke="#fff" />
    </svg>
  );
}

const STEP = 60;
const RADIUS = 46;

/**
 * The mark repeated as a jaali: rings linked edge to edge across the cloth, one pair picked out
 * in turmeric. `at` is that pair's place, counted in rings from the top left.
 */
export function Lattice({ at, className }: { at: [number, number]; className?: string }) {
  const [col, row] = at;
  const id = useId();
  return (
    <svg aria-hidden className={className} width="100%" height="100%">
      <defs>
        <pattern id={id} width={STEP} height={STEP} patternUnits="userSpaceOnUse">
          {[0, STEP].flatMap((x) => [0, STEP].map((y) => <circle key={`${x}-${y}`} cx={x} cy={y} r={RADIUS} />))}
        </pattern>
      </defs>
      <rect width="100%" height="100%" fill={`url(#${id})`} stroke="none" />
      <g stroke="var(--signal)" strokeWidth="2" opacity="0.9">
        <circle cx={col * STEP} cy={row * STEP} r={RADIUS} />
        <circle cx={(col + 1) * STEP} cy={row * STEP} r={RADIUS} />
      </g>
    </svg>
  );
}
