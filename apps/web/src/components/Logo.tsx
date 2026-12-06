export function LogoMark({ className = "h-8 w-8" }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 32 32"
      className={className}
      aria-hidden="true"
      style={{ filter: "drop-shadow(0 0 6px rgba(52,232,150,0.35))" }}
    >
      <defs>
        <linearGradient id="q-green" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor="#63f5b5" />
          <stop offset="1" stopColor="#0fb977" />
        </linearGradient>
      </defs>
      <circle
        cx="15.5"
        cy="15.5"
        r="9.5"
        fill="none"
        stroke="url(#q-green)"
        strokeWidth="4"
      />
      <path
        d="M19.5 22.2 L26.8 29"
        stroke="url(#q-green)"
        strokeWidth="4"
        strokeLinecap="round"
      />
      <path
        d="M11 16.5 L14.5 20 L20.5 12.5"
        fill="none"
        stroke="#05130d"
        strokeWidth="2.4"
        strokeLinecap="round"
        strokeLinejoin="round"
        opacity="0.55"
      />
    </svg>
  );
}

export function Wordmark({ className = "" }: { className?: string }) {
  return (
    <span className={`text-[15px] font-semibold tracking-[0.22em] text-text ${className}`}>
      QUONTRA
    </span>
  );
}

export function Tagline({ className = "" }: { className?: string }) {
  return (
    <span
      className={`text-[8.5px] font-medium uppercase tracking-[0.24em] text-bull/75 ${className}`}
    >
      Analyse · Trade · Grow
    </span>
  );
}
