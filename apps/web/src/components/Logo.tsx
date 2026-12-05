export function LogoMark({ className = "h-8 w-8" }: { className?: string }) {
  return (
    <svg viewBox="0 0 32 32" className={className} aria-hidden="true">
      <defs>
        <linearGradient id="qm-gold" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor="#f5e6a8" />
          <stop offset="1" stopColor="#d4af37" />
        </linearGradient>
      </defs>
      <rect
        x="1.5"
        y="1.5"
        width="29"
        height="29"
        rx="8"
        fill="#0d0d0f"
        stroke="url(#qm-gold)"
        strokeWidth="1.5"
      />
      <rect x="7" y="17" width="4" height="7" rx="1.5" fill="url(#qm-gold)" opacity="0.45" />
      <rect x="14" y="12" width="4" height="12" rx="1.5" fill="url(#qm-gold)" opacity="0.75" />
      <rect x="21" y="7" width="4" height="17" rx="1.5" fill="url(#qm-gold)" />
      <path
        d="M8.5 13.5 L16 8.5 L23 4.5"
        stroke="#f5e6a8"
        strokeWidth="1.5"
        fill="none"
        strokeLinecap="round"
        strokeLinejoin="round"
        opacity="0.9"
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
