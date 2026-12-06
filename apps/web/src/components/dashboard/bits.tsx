const COIN_STYLES: Record<string, { glyph: string; color: string }> = {
  BTC: { glyph: "₿", color: "#f7931a" },
  ETH: { glyph: "Ξ", color: "#627eea" },
  SOL: { glyph: "◎", color: "#9945ff" },
  BNB: { glyph: "B", color: "#f3ba2f" },
  HYPE: { glyph: "H", color: "#0ea5e9" },
  XRP: { glyph: "X", color: "#2ebac6" },
  DOGE: { glyph: "D", color: "#c2a633" },
  ADA: { glyph: "A", color: "#0033ad" },
  AVAX: { glyph: "A", color: "#e84142" },
  LINK: { glyph: "L", color: "#2a5ada" },
};

export function coinStyle(symbol: string): { glyph: string; color: string } {
  const key = symbol.split(/[:/]/)[0].toUpperCase();
  const hit = COIN_STYLES[key];
  if (hit) return hit;
  // deterministic fallback color from the symbol
  let h = 0;
  for (let i = 0; i < key.length; i++) h = (h * 31 + key.charCodeAt(i)) % 360;
  return { glyph: key.charAt(0), color: `hsl(${h}, 65%, 55%)` };
}

export function CoinIcon({
  symbol,
  size = 22,
  className = "",
}: {
  symbol: string;
  size?: number;
  className?: string;
}) {
  const { glyph, color } = coinStyle(symbol);
  return (
    <span
      className={`inline-flex shrink-0 items-center justify-center rounded-full font-semibold ${className}`}
      style={{
        width: size,
        height: size,
        fontSize: size * 0.52,
        color,
        background: `${color}1f`,
        border: `1px solid ${color}55`,
      }}
      aria-hidden="true"
    >
      {glyph}
    </span>
  );
}

export function Sparkline({
  data,
  height = 26,
  color,
  className = "",
}: {
  data: number[];
  height?: number;
  color?: string;
  className?: string;
}) {
  if (!data || data.length < 2) {
    return (
      <svg
        viewBox={`0 0 100 ${height}`}
        preserveAspectRatio="none"
        className={`w-full ${className}`}
        style={{ height }}
        aria-hidden="true"
      >
        <line
          x1="0"
          y1={height / 2}
          x2="100"
          y2={height / 2}
          stroke="#2a2a2e"
          strokeWidth="1.5"
          vectorEffect="non-scaling-stroke"
        />
      </svg>
    );
  }
  const min = Math.min(...data);
  const max = Math.max(...data);
  const span = max - min || 1;
  const pad = 2;
  const pts = data.map((v, i) => {
    const x = (i / (data.length - 1)) * 100;
    const y = height - pad - ((v - min) / span) * (height - pad * 2);
    return [x, y] as const;
  });
  const line = pts
    .map(([x, y], i) => `${i === 0 ? "M" : "L"}${x.toFixed(2)} ${y.toFixed(2)}`)
    .join(" ");
  const area = `${line} L100 ${height} L0 ${height} Z`;
  const stroke = color ?? "#16c784";
  return (
    <svg
      viewBox={`0 0 100 ${height}`}
      preserveAspectRatio="none"
      className={`w-full ${className}`}
      style={{ height }}
      aria-hidden="true"
    >
      <path d={area} fill={stroke} opacity="0.12" />
      <path
        d={line}
        fill="none"
        stroke={stroke}
        strokeWidth="1.5"
        strokeLinejoin="round"
        vectorEffect="non-scaling-stroke"
      />
    </svg>
  );
}
