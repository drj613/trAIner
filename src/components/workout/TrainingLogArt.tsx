/** A training sheet and weight plates drawn with the current theme's ink. */
export function TrainingLogArt() {
  return (
    <svg viewBox="0 0 254 146" className="training-art" fill="none" aria-hidden>
      <defs>
        <pattern id="log-dots" width="11" height="11" patternUnits="userSpaceOnUse">
          <circle cx="1" cy="1" r="1" fill="currentColor" opacity=".23" />
        </pattern>
      </defs>
      <path fill="url(#log-dots)" d="M12 27h223v97H12z" />
      <g stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round">
        <g transform="rotate(-12 109 73)">
          <rect x="60" y="19" width="94" height="111" rx="6" fill="var(--art-tint)" />
          <rect x="64" y="15" width="94" height="111" rx="6" fill="var(--bg-1)" />
          <path d="M76 15v111M87 33h31" strokeWidth="2.6" />
          <path d="M87 42h51M87 106h34M101 58h34M101 75h27M101 92h38" opacity=".53" />
          {[53, 70, 87].map((y, i) => (
            <g key={y} transform={`translate(86 ${y})`}>
              <rect width="9" height="9" rx="2" fill={i < 2 ? "var(--art-tint)" : "none"} />
              {i < 2 && <path d="m2 4 2 2 7-8" />}
            </g>
          ))}
          {[29, 46, 63, 80, 97, 114].map(y => <path key={y} d={`M59 ${y}h9`} strokeWidth="3" />)}
          <path d="M135 16v21l6-5 6 5V16" fill="currentColor" />
        </g>
        <g transform="rotate(21 168 91)">
          <rect x="112" y="86" width="112" height="11" rx="3" fill="var(--bg-1)" />
          <path d="M145 93h46" opacity=".5" />
          {[0, 1].map(side => (
            <g key={side} transform={side ? "translate(336 0) scale(-1 1)" : undefined}>
              <rect x="120" y="72" width="13" height="39" rx="4" fill="var(--art-tint)" />
              <rect x="131" y="64" width="16" height="55" rx="4" fill="currentColor" />
              <path d="M136 70v43M124 79v24" stroke="var(--bg-1)" opacity=".7" />
            </g>
          ))}
        </g>
        <path d="M192 29v12m-6-6h12M37 88v8m-4-4h8" />
      </g>
    </svg>
  );
}
