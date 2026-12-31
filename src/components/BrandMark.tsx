export function BrandMark({ className = 'h-6 w-6' }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 32 32"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      className={className}
      aria-hidden="true"
    >
      <rect
        x="1.5"
        y="1.5"
        width="29"
        height="29"
        rx="8"
        fill="#F0FDFA"
        stroke="#99F6E4"
        strokeWidth="1.25"
      />
      <path
        d="M9.5 11.5L16 8L22.5 11.5M9.5 20.5L16 24L22.5 20.5M9.5 11.5V20.5M22.5 11.5V20.5M16 8V16M16 16L22.5 20.5M16 16L9.5 20.5"
        stroke="#0D9488"
        strokeWidth="1.45"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <circle cx="16" cy="8" r="2.2" fill="#0D9488" />
      <circle cx="9.5" cy="11.5" r="1.9" fill="#6366F1" />
      <circle cx="22.5" cy="11.5" r="1.9" fill="#14B8A6" />
      <circle cx="16" cy="16" r="2.2" fill="#172033" />
      <circle cx="16" cy="24" r="2.2" fill="#0D9488" />
    </svg>
  );
}
