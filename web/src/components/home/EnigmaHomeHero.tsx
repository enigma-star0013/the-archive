import { ArchiveMark } from "../brand/ArchiveMark";
import { rippleFromEvent, useMagnetic } from "../../lib/motion";

type Props = {
  onNewNote: () => void;
  creating: boolean;
  createError?: string | null;
};

/** Home opening spread restored to the original Phase 1.3 / Enigma Visual Lab portal composition:
 *  full-viewport luminous environment, left editorial copy, prominent right emblem, strong asymmetry.
 *  Preserves approved static Enigma SVG artwork exactly (paths/geometry/defs/gradients/filters/lighting/colours/portal)
 *  and exact ArchiveMark engraving. No motion. */
export function EnigmaHomeHero({ onNewNote, creating, createError }: Props) {
  const magnetic = useMagnetic(3);

  return (
    <section className="ehh-hero ehl-lab ehl-lab--home home-opening-spread" aria-labelledby="home-masthead-title">
      {/* Full-viewport portal: approved static artwork preserved exactly */}
      <div className="ehl-viewport" aria-hidden="true">
        <div className="ehl-bg-field" />
        <svg className="ehl-geo ehl-geo-back" viewBox="0 0 1600 900" preserveAspectRatio="xMidYMid slice" focusable="false">
          <defs>
            <linearGradient id="ehl-back-plane" x1="0%" y1="20%" x2="100%" y2="80%">
              <stop offset="0%" stopColor="#171923" stopOpacity="0" />
              <stop offset="18%" stopColor="#4DA3FF" stopOpacity="0.08" />
              <stop offset="40%" stopColor="#769EDB" stopOpacity="0.18" />
              <stop offset="58%" stopColor="#9B8CFF" stopOpacity="0.16" />
              <stop offset="78%" stopColor="#4DA3FF" stopOpacity="0.07" />
              <stop offset="100%" stopColor="#171923" stopOpacity="0" />
            </linearGradient>
            <radialGradient id="ehl-back-glow" cx="70%" cy="44%" r="46%">
              <stop offset="0%" stopColor="#4DA3FF" stopOpacity="0.18" />
              <stop offset="38%" stopColor="#9B8CFF" stopOpacity="0.14" />
              <stop offset="72%" stopColor="#769EDB" stopOpacity="0.06" />
              <stop offset="100%" stopColor="#171923" stopOpacity="0" />
            </radialGradient>
            <filter id="ehl-blur-back" x="-30%" y="-30%" width="160%" height="160%">
              <feGaussianBlur stdDeviation="26" />
            </filter>
          </defs>
          <g className="ehl-sweep-back">
            <ellipse cx="1160" cy="420" rx="760" ry="540" fill="url(#ehl-back-glow)" filter="url(#ehl-blur-back)" />
            <path d="M -260,820 C 140,560 500,360 920,330 C 1280,305 1520,420 1860,640 L 1860,1020 L -260,1020 Z" fill="url(#ehl-back-plane)" opacity="0.62" filter="url(#ehl-blur-back)" />
          </g>
        </svg>

        <svg className="ehl-geo ehl-geo-mid" viewBox="0 0 1600 900" preserveAspectRatio="xMidYMid slice" focusable="false">
          <defs>
            <linearGradient id="ehl-surface-a" x1="0%" y1="80%" x2="100%" y2="20%">
              <stop offset="0%" stopColor="#171923" stopOpacity="0" />
              <stop offset="14%" stopColor="#4DA3FF" stopOpacity="0.18" />
              <stop offset="32%" stopColor="#769EDB" stopOpacity="0.38" />
              <stop offset="48%" stopColor="#9B8CFF" stopOpacity="0.34" />
              <stop offset="64%" stopColor="#4DA3FF" stopOpacity="0.26" />
              <stop offset="82%" stopColor="#769EDB" stopOpacity="0.12" />
              <stop offset="100%" stopColor="#171923" stopOpacity="0" />
            </linearGradient>
            <linearGradient id="ehl-surface-b" x1="100%" y1="15%" x2="0%" y2="85%">
              <stop offset="0%" stopColor="#171923" stopOpacity="0" />
              <stop offset="18%" stopColor="#9B8CFF" stopOpacity="0.22" />
              <stop offset="38%" stopColor="#4DA3FF" stopOpacity="0.34" />
              <stop offset="56%" stopColor="#769EDB" stopOpacity="0.28" />
              <stop offset="76%" stopColor="#9B8CFF" stopOpacity="0.14" />
              <stop offset="100%" stopColor="#171923" stopOpacity="0" />
            </linearGradient>
            <linearGradient id="ehl-aperture" x1="50%" y1="0%" x2="50%" y2="100%">
              <stop offset="0%" stopColor="#171923" stopOpacity="0" />
              <stop offset="22%" stopColor="#4DA3FF" stopOpacity="0.10" />
              <stop offset="46%" stopColor="#9B8CFF" stopOpacity="0.22" />
              <stop offset="62%" stopColor="#769EDB" stopOpacity="0.14" />
              <stop offset="100%" stopColor="#171923" stopOpacity="0" />
            </linearGradient>
            <linearGradient id="ehl-rim" x1="0%" y1="50%" x2="100%" y2="50%">
              <stop offset="0%" stopColor="#F1EBDD" stopOpacity="0" />
              <stop offset="28%" stopColor="#F1EBDD" stopOpacity="0.16" />
              <stop offset="50%" stopColor="#4DA3FF" stopOpacity="0.20" />
              <stop offset="72%" stopColor="#9B8CFF" stopOpacity="0.14" />
              <stop offset="100%" stopColor="#F1EBDD" stopOpacity="0" />
            </linearGradient>
            <filter id="ehl-blur-surface" x="-20%" y="-20%" width="140%" height="140%">
              <feGaussianBlur stdDeviation="12" />
            </filter>
            <filter id="ehl-blur-soft" x="-30%" y="-30%" width="160%" height="160%">
              <feGaussianBlur stdDeviation="18" />
            </filter>
          </defs>
          <g className="ehl-sweep-mid-a">
            <path d="M -320,880 C 40,600 380,400 820,350 C 1220,305 1540,380 1920,600 L 1920,780 C 1540,600 1220,520 820,560 C 420,600 120,760 -320,980 Z" fill="url(#ehl-surface-a)" opacity="0.62" filter="url(#ehl-blur-surface)" />
            <path d="M -260,820 C 120,560 460,360 860,320 C 1220,285 1500,360 1860,560" fill="none" stroke="rgba(241,235,221,0.16)" strokeWidth="2.4" opacity="0.55" />
            <path d="M -220,770 C 160,530 500,360 860,335 C 1190,315 1480,400 1820,560" fill="none" stroke="rgba(77,163,255,0.24)" strokeWidth="1.3" opacity="0.5" />
          </g>
          <g className="ehl-sweep-mid-b">
            <path d="M 1920,40 C 1540,180 1180,360 820,430 C 420,505 120,460 -320,280 L -320,120 C 120,300 440,360 820,300 C 1160,245 1500,120 1920,-40 Z" fill="url(#ehl-surface-b)" opacity="0.52" filter="url(#ehl-blur-surface)" />
            <path d="M 1860,120 C 1460,260 1120,430 780,480 C 420,535 140,480 -260,300" fill="none" stroke="rgba(241,235,221,0.10)" strokeWidth="1.6" opacity="0.55" />
          </g>
          <g className="ehl-sweep-aperture">
            <path d="M 900,-160 C 820,120 790,360 820,520 C 850,700 930,840 1080,1060 C 1140,840 1140,640 1120,520 C 1090,330 1040,120 980,-160 Z" fill="url(#ehl-aperture)" opacity="0.42" filter="url(#ehl-blur-soft)" />
            <path d="M 1220,-180 C 1140,120 1120,360 1145,520 C 1175,710 1260,840 1400,1080 C 1450,840 1450,640 1430,520 C 1400,320 1340,120 1280,-180 Z" fill="rgba(155,140,255,0.14)" opacity="0.5" filter="url(#ehl-blur-soft)" />
            <path d="M 980,-120 C 900,120 860,360 880,520 C 900,700 980,820 1120,1020" fill="none" stroke="rgba(77,163,255,0.20)" strokeWidth="1.4" opacity="0.55" />
            <path d="M 1320,-140 C 1240,120 1220,360 1240,520 C 1260,700 1340,820 1460,1040" fill="none" stroke="rgba(155,140,255,0.22)" strokeWidth="1.2" opacity="0.55" />
          </g>
        </svg>

        <svg className="ehl-geo ehl-geo-front" viewBox="0 0 1600 900" preserveAspectRatio="xMidYMid slice" focusable="false">
          <defs>
            <radialGradient id="ehl-fore-light" cx="68%" cy="45%" r="30%">
              <stop offset="0%" stopColor="#F1EBDD" stopOpacity="0.06" />
              <stop offset="30%" stopColor="#9B8CFF" stopOpacity="0.12" />
              <stop offset="55%" stopColor="#4DA3FF" stopOpacity="0.10" />
              <stop offset="100%" stopColor="#171923" stopOpacity="0" />
            </radialGradient>
            <linearGradient id="ehl-fore-sheen" x1="15%" y1="100%" x2="85%" y2="0%">
              <stop offset="0%" stopColor="#171923" stopOpacity="0" />
              <stop offset="35%" stopColor="#4DA3FF" stopOpacity="0.06" />
              <stop offset="52%" stopColor="#9B8CFF" stopOpacity="0.08" />
              <stop offset="70%" stopColor="#769EDB" stopOpacity="0.05" />
              <stop offset="100%" stopColor="#171923" stopOpacity="0" />
            </linearGradient>
            <filter id="ehl-blur-front" x="-25%" y="-25%" width="150%" height="150%">
              <feGaussianBlur stdDeviation="14" />
            </filter>
          </defs>
          <g className="ehl-sweep-front">
            <ellipse cx="1110" cy="430" rx="430" ry="330" fill="url(#ehl-fore-light)" filter="url(#ehl-blur-front)" />
            <path d="M 260,1020 C 500,780 760,620 1040,560 C 1320,500 1540,560 1760,720" fill="none" stroke="url(#ehl-fore-sheen)" strokeWidth="140" filter="url(#ehl-blur-front)" opacity="0.6" />
          </g>
          <g className="ehl-lime-accents">
            <circle cx="1290" cy="290" r="2.4" fill="#D8F36A" opacity="0.5" />
            <circle cx="1188" cy="585" r="1.9" fill="#D8F36A" opacity="0.32" />
            <circle cx="990" cy="360" r="1.6" fill="#D8F36A" opacity="0.22" />
          </g>
        </svg>
      </div>

      <div className="ehl-stage ehl-stage--home">
        <div className="ehl-hero ehl-hero--home">
          <div className="ehl-copy ehl-copy--home">
            <p className="ehl-kicker home-spread-kicker">THE ARCHIVE · FOLIO I · OPENING SPREAD</p>
            <h1 id="home-masthead-title" className="ehl-title home-spread-title">A knowledge universe,<br />kept in layers.</h1>
            <p className="ehl-lede home-spread-lede">
              Notes, links, tags, and search — composed as an editorial archive on your machine. Featured entries
              surface what matters now; the full collection remains one step away.
            </p>
            <div className="ehl-actions home-spread-actions ehh-actions">
              <button
                ref={magnetic.ref as any}
                className="primary btn-beacon btn-acid-pulse magnetic-action ripple-host"
                onPointerMove={magnetic.onPointerMove as any}
                onPointerLeave={magnetic.onPointerLeave}
                onMouseDown={(e) => rippleFromEvent(e, true)}
                onClick={onNewNote}
                disabled={creating}
              >New note</button>
              <a href="/library" className="home-cta-link btn-aurora ripple-host ehh-cta-link ehl-pill" onMouseDown={(e) => rippleFromEvent(e)}>Open Library →</a>
              <span className="ehl-pill living-chip ehh-search-chip">Ctrl/⌘ K to search</span>
            </div>
            {createError && <div className="banner conflict ehh-banner">Could not create note: {createError}</div>}
          </div>

          <div className="ehl-focal home-spread-focal" role="img" aria-label="Approved Enigma (ArchiveMark) emblem integrated into the central-right portal environment">
            <div className="ehl-focal-aura" aria-hidden="true" />
            <div className="ehl-emblem-core">
              {/* Exact approved Enigma / ArchiveMark artwork: folio + 4/10 engraved roses + luminous node motif — unchanged */}
              <ArchiveMark size={220} className="ehl-emblem home-spread-emblem" title="THE ARCHIVE" />
            </div>
          </div>
        </div>

        <div className="home-spread-continuation ehl-home-continuation meta" aria-hidden="true">
          <span className="home-spread-cont-line" />
          <span>Continues below — Featured · Index · Divisions</span>
        </div>
      </div>
    </section>
  );
}
