'use client';
export function LoyaltyMap({
  stamps = 4,
  compact = false,
  arabic = false,
}: {
  stamps?: number;
  compact?: boolean;
  arabic?: boolean;
}) {
  const points = [
    [35, 55],
    [112, 55],
    [189, 55],
    [266, 55],
    [266, 145],
    [189, 145],
    [112, 145],
    [35, 145],
    [35, 235],
    [189, 235],
  ];
  return (
    <svg
      className={`loyalty-map ${compact ? 'compact' : ''}`}
      viewBox="0 0 310 284"
      role="img"
      aria-label={
        arabic
          ? `${stamps} من 9 أختام، ثم حلاقة مجانية`
          : `${stamps} tampons sur 9, puis une coupe offerte`
      }
    >
      <defs>
        <pattern id="dots" width="16" height="16" patternUnits="userSpaceOnUse">
          <circle cx="2" cy="2" r=".8" fill="currentColor" opacity=".1" />
        </pattern>
      </defs>
      <rect width="310" height="284" fill="url(#dots)" />
      <path
        d="M35 55H266C305 55 305 145 266 145H35C-3 145-3 235 35 235H189"
        fill="none"
        className="map-road"
        strokeWidth="3"
        strokeDasharray="5 7"
        strokeLinecap="round"
      />
      <path
        d="M35 55H266"
        fill="none"
        stroke="#dd654b"
        strokeWidth="3"
        strokeDasharray={`${Math.max(0, Math.min(stamps - 1, 3)) * 77} 1000`}
        strokeLinecap="round"
      />
      <text x="153" y="108" textAnchor="middle" className="map-note">
        {arabic ? 'كل زيارة تقرّبك' : 'un peu plus près…'}
      </text>
      {points.map(([x, y], i) => (
        <g key={i} transform={`translate(${x} ${y})`}>
          {i < 9 ? (
            <>
              <circle r="20" className={i < stamps ? 'stamp-filled' : 'stamp-empty'} />
              {i < stamps ? (
                <g stroke="white" strokeWidth="1.8" fill="none" strokeLinecap="round">
                  <circle cx="-5" cy="5" r="3" />
                  <circle cx="5" cy="5" r="3" />
                  <path d="m-3 2 9-10M3 2-6-8" />
                </g>
              ) : (
                <text textAnchor="middle" dy="5" className="stamp-number">
                  {i + 1}
                </text>
              )}
              {i === stamps && (
                <circle r="25" fill="none" stroke="#dd654b" strokeDasharray="3 4" opacity=".7" />
              )}
            </>
          ) : (
            <>
              <rect
                x="-37"
                y="-28"
                width="75"
                height="56"
                rx="17"
                className={stamps >= 9 ? 'gift-ready' : 'gift-end'}
              />
              <g fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinejoin="round">
                <rect x="-12" y="-5" width="24" height="8" rx="2" />
                <path d="M-10 3v12h20V3M0-5v20M0-5c-14 0-9-15-3-8L0-5c14 0 9-15 3-8Z" />
              </g>
              <text x="0" y="43" textAnchor="middle" className="gift-label">
                {arabic ? 'العاشرة هدية!' : 'la 10e, c’est cadeau !'}
              </text>
            </>
          )}
        </g>
      ))}
      <path
        d="m239 209 6-8m1 16 10-2m-24-14 1-9"
        fill="none"
        stroke="#d9a62c"
        strokeWidth="2"
        strokeLinecap="round"
      />
    </svg>
  );
}
