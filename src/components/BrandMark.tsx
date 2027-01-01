export function BrandMark({ className = 'h-7 w-7' }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 32 32"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      className={className}
      aria-hidden="true"
    >
      <rect
        x="1"
        y="1"
        width="30"
        height="30"
        rx="8"
        fill="var(--pf-card)"
        stroke="var(--pf-border)"
        strokeWidth="1.25"
      />
      <path
        d="M16 6.2L24.2 10V16.2C24.2 21.1 20.7 24.8 16 26.2C11.3 24.8 7.8 21.1 7.8 16.2V10L16 6.2Z"
        fill="var(--pf-nav-active)"
        stroke="var(--pf-accent)"
        strokeWidth="1.4"
        strokeLinejoin="round"
      />
      <path
        d="M12.2 13.8L16 11.6L19.8 13.8M12.2 13.8V18.2L16 20.4M19.8 13.8V18.2L16 20.4"
        stroke="var(--pf-secondary)"
        strokeWidth="1.2"
        strokeLinecap="round"
        strokeLinejoin="round"
        strokeOpacity="0.85"
      />
      <circle cx="16" cy="11.6" r="1.65" fill="var(--pf-accent)" />
      <circle cx="12.2" cy="13.8" r="1.5" fill="var(--pf-text)" />
      <circle cx="19.8" cy="13.8" r="1.5" fill="var(--pf-text)" />
      <circle cx="16" cy="20.4" r="1.8" fill="var(--pf-verified)" />
    </svg>
  );
}
