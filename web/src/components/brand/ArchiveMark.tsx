type Props = { size?: number; className?: string; title?: string; decorative?: boolean };
type RosePlacement = { x: number; y: number; s: number; r: number; v: 0 | 1 | 2 };

function EngravedRose({ x, y, s, r, v }: RosePlacement) {
  const leaf = v !== 1;
  const stem = v !== 2;
  return (
    <g transform={`translate(${x} ${y}) rotate(${r}) scale(${s})`} opacity="0.9">
      {/* etched stem/sepals */}
      {stem ? <path d="M-.08 1.22c.02.42-.08.78-.24 1.02" fill="none" stroke="#5A1F28" strokeWidth="0.16" strokeLinecap="round" /> : null}
      {leaf ? <path d="M.12 1.72c.34-.12.56-.04.68.16-.18.18-.44.22-.72.08" fill="none" stroke="#61232C" strokeWidth="0.14" strokeLinecap="round" strokeLinejoin="round" /> : null}
      <path d="M-.12 1.02c-.24.1-.42.28-.52.5M.12 1.02c.24.1.42.28.52.5M0 1.08c0 .22-.06.4-.16.54" fill="none" stroke="#5A1F28" strokeWidth="0.14" strokeLinecap="round" />
      {/* outer petals */}
      <path d="M0 .08C.34-.14.78.02.92.38c.16.4-.06.86-.46 1.04-.18.08-.38.08-.54 0C-.48 1.24-.7.78-.54.38-.4.02.04-.14.38.08" fill="none" stroke="#4A1821" strokeWidth="0.15" strokeLinejoin="round" />
      <path d="M-.34.26c-.3.12-.42.44-.28.7.12.22.38.32.62.22M.34.26c.3.12.42.44.28.7-.12.22-.38.32-.62.22M-.06.08c-.18-.22-.48-.18-.62.06-.1.18-.04.42.14.54M.06.08c.18-.22.48-.18.62.06.1.18.04.42-.14.54" fill="none" stroke="#5C202A" strokeWidth="0.13" strokeLinecap="round" />
      {/* mid petals, overlapping */}
      <path d="M-.18.58c-.22-.08-.28-.34-.14-.54.12-.16.34-.18.5-.04-.12.18-.12.4 0 .58-.12.06-.24.06-.36 0Z" fill="#6E2430" fillOpacity="0.22" stroke="#5A1F28" strokeWidth="0.12" />
      <path d="M.18.58c.22-.08.28-.34.14-.54-.12-.16-.34-.18-.5-.04.12.18.12.4 0 .58.12.06.24.06.36 0Z" fill="#722730" fillOpacity="0.2" stroke="#5A1F28" strokeWidth="0.12" />
      <path d="M0 .22c-.2 0-.34.16-.32.36.1-.06.22-.08.32-.04.1-.04.22-.02.32.04.02-.2-.12-.36-.32-.36Z" fill="#7A2833" fillOpacity="0.18" stroke="#61232C" strokeWidth="0.11" />
      {/* inner petals and bud spiral */}
      <path d="M-.08.72c-.1-.12-.06-.3.08-.38.12-.06.28 0 .34.12-.14.04-.24.14-.28.28-.04-.02-.1-.02-.14-.02Z" fill="#5C202A" fillOpacity="0.18" stroke="#4A1821" strokeWidth="0.11" />
      <path d="M.12.74c.08-.14.02-.3-.12-.36-.12-.04-.26.02-.3.14.14.02.24.12.3.24.04 0 .08-.02.12-.02Z" fill="#61232C" fillOpacity="0.16" stroke="#4A1821" strokeWidth="0.11" />
      <path d="M.02.92c.12-.06.18-.2.12-.32-.06-.12-.22-.16-.34-.1.08.06.12.14.12.24 0 .08-.04.16-.1.22.06 0 .14-.02.2-.04Z" fill="none" stroke="#7A2833" strokeWidth="0.12" strokeLinecap="round" />
      <path d="M-.06.52c.1-.1.26-.1.36 0-.02.1-.1.18-.18.22-.08-.04-.16-.12-.18-.22Z" fill="none" stroke="#4A1821" strokeWidth="0.11" />
      <path d="M-.1.84c.08.1.22.12.34.06.06-.1.04-.22-.04-.3" fill="none" stroke="#8B2E3A" strokeWidth="0.1" strokeLinecap="round" opacity="0.7" />
    </g>
  );
}

/** Original THE ARCHIVE symbol: archival folio layers + interconnected luminous node motif. */
export function ArchiveMark({ size = 32, className, title = "THE ARCHIVE", decorative = false }: Props) {
  const id = "arch-mark";
  // Two discreet groups, integrated into the folio geometry; countable on close inspection in the full emblem.
  const rosesA: RosePlacement[] = [
    { x: 11.7, y: 24.6, s: 0.84, r: -14, v: 0 },
    { x: 12.4, y: 30.8, s: 0.78, r: 11, v: 1 },
    { x: 11.6, y: 36.7, s: 0.82, r: -6, v: 2 },
    { x: 12.5, y: 42.3, s: 0.76, r: 16, v: 0 },
  ];
  const rosesB: RosePlacement[] = [
    { x: 19.5, y: 47.5, s: 0.74, r: -18, v: 1 },
    { x: 22.8, y: 48.6, s: 0.68, r: 9, v: 0 },
    { x: 26.3, y: 47.3, s: 0.76, r: -7, v: 2 },
    { x: 29.6, y: 48.7, s: 0.7, r: 15, v: 1 },
    { x: 33.0, y: 47.4, s: 0.75, r: -11, v: 0 },
    { x: 36.4, y: 48.6, s: 0.69, r: 6, v: 2 },
    { x: 39.6, y: 47.6, s: 0.73, r: -16, v: 1 },
    { x: 42.8, y: 48.5, s: 0.67, r: 12, v: 0 },
    { x: 24.6, y: 45.9, s: 0.62, r: -4, v: 2 },
    { x: 37.9, y: 46.0, s: 0.63, r: 19, v: 1 },
  ];
  return (
    <svg
      className={className}
      width={size}
      height={size}
      viewBox="0 0 64 64"
      role={decorative ? undefined : "img"}
      aria-label={decorative ? undefined : title}
      aria-hidden={decorative ? true : undefined}
      focusable="false"
      xmlns="http://www.w3.org/2000/svg"
    >
      <defs>
        <linearGradient id={`${id}-ink`} x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor="#769EDB" stopOpacity="0.35" />
          <stop offset="1" stopColor="#4DA3FF" stopOpacity="0.08" />
        </linearGradient>
        <filter id={`${id}-glow`} x="-40%" y="-40%" width="180%" height="180%">
          <feGaussianBlur stdDeviation="1.8" result="b" />
          <feMerge><feMergeNode in="b" /><feMergeNode in="SourceGraphic" /></feMerge>
        </filter>
      </defs>
      {/* dimensional folio layers */}
      <path d="M14 48V18.5c0-2 1.6-3.5 3.6-3.5H38l12 10v23c0 2-1.6 3.5-3.6 3.5H17.6c-2 0-3.6-1.5-3.6-3.5Z" fill="#1E2130" stroke="rgba(241,235,221,0.22)" strokeWidth="1.2"/>
      <path d="M38 15v7.2c0 1.8 1.4 3.3 3.2 3.3H50" fill="none" stroke="rgba(241,235,221,0.18)" strokeWidth="1.1"/>
      <path d="M18 22.5h15M18 29h11M18 35.5h13" stroke="rgba(241,235,221,0.16)" strokeWidth="1.2" strokeLinecap="round"/>
      <rect x="10.5" y="21" width="8" height="24" rx="1.5" fill={`url(#${id}-ink)`} stroke="rgba(77,163,255,0.32)" strokeWidth="1"/>
      {/* engraved dedication — integrated into folio structure */}
      <g aria-hidden="true">
        {rosesA.map((p, i) => <EngravedRose key={`a${i}`} {...p} />)}
        {rosesB.map((p, i) => <EngravedRose key={`b${i}`} {...p} />)}
      </g>
      {/* interconnected luminous points */}
      <g filter={`url(#${id}-glow)`} opacity="0.95">
        <path d="M33 39l8-6 7 3M33 39l-2 7 9-1M41 33l0 12" stroke="rgba(77,163,255,0.45)" strokeWidth="1" fill="none"/>
        <circle cx="33" cy="39" r="2.2" fill="#4DA3FF"/>
        <circle cx="41" cy="33" r="2.4" fill="#D8F36A"/>
        <circle cx="48" cy="36" r="1.9" fill="#9B8CFF"/>
        <circle cx="31" cy="46" r="1.7" fill="#4DA3FF" opacity="0.9"/>
        <circle cx="41" cy="45" r="1.8" fill="#769EDB"/>
      </g>
    </svg>
  );
}
