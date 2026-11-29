/** Original Home hero artwork (M5-D): floating archival layers, dimensional folios/fragments,
 * restrained electric-blue illumination, interconnected luminous points. CSS/SVG only, local. */
const PARTICLES: Array<[number, number, string, number]> = [
  [70, 170, "#4DA3FF", 2.2], [135, 118, "#D8F36A", 2.8], [205, 138, "#769EDB", 2.3], [255, 88, "#4DA3FF", 2.6],
  [325, 112, "#9B8CFF", 2.2], [150, 190, "#769EDB", 1.8], [285, 155, "#4DA3FF", 2.0], [360, 150, "#D8F36A", 1.9],
];

export function HeroArtwork() {
  return (
    <div className="hero-artwork" aria-hidden="true">
      <div className="living-cobalt-atmosphere" />
      <div className="floating-archive-layers">
        <div className="folio folio-back" />
        <div className="folio folio-mid" />
        <div className="folio folio-front">
          <div className="folio-index">INDEX / LIVING</div>
          <div className="folio-index dim">links · tags · search</div>
        </div>
        <div className="folio-fragment frag-a" />
        <div className="folio-fragment frag-b" />
      </div>
      <svg className="archive-particles" viewBox="0 0 420 260" preserveAspectRatio="xMidYMid slice">
        <defs>
          <linearGradient id="hero-line" x1="0" y1="0" x2="1" y2="1">
            <stop offset="0" stopColor="#4DA3FF" stopOpacity="0.05" />
            <stop offset="0.5" stopColor="#4DA3FF" stopOpacity="0.55" />
            <stop offset="1" stopColor="#9B8CFF" stopOpacity="0.08" />
          </linearGradient>
          <filter id="hero-glow"><feGaussianBlur stdDeviation="2.2" result="b"/><feMerge><feMergeNode in="b"/><feMergeNode in="SourceGraphic"/></feMerge></filter>
        </defs>
        <g className="particle-lines" stroke="url(#hero-line)" strokeWidth="1" fill="none">
          <path d="M70 170 L135 118 L205 138 L255 88 L325 112" />
          <path d="M135 118 L150 190 L205 138" />
          <path d="M255 88 L285 155 L325 112 L360 150" />
        </g>
        <g className="particle-nodes" filter="url(#hero-glow)">
          {PARTICLES.map(([cx, cy, fill, r], i) => (
            <circle key={i} className="particle-node" cx={cx} cy={cy} r={r} fill={fill} style={{ animationDelay: `${i * 0.35}s` }} />
          ))}
        </g>
      </svg>
    </div>
  );
}
