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
        x="2"
        y="2"
        width="28"
        height="28"
        rx="7"
        fill="#111C30"
        stroke="rgba(59,130,246,0.45)"
        strokeWidth="1.25"
      />
      <path
        d="M9.5 11.5L16 8L22.5 11.5M9.5 20.5L16 24L22.5 20.5M9.5 11.5V20.5M22.5 11.5V20.5M16 8V16M16 16L22.5 20.5M16 16L9.5 20.5"
        stroke="#22D3EE"
        strokeWidth="1.4"
        strokeLinecap="round"
        strokeLinejoin="round"
        strokeOpacity="0.82"
      />
      <circle cx="16" cy="8" r="2.2" fill="#3B82F6" />
      <circle cx="9.5" cy="11.5" r="1.9" fill="#8B5CF6" />
      <circle cx="22.5" cy="11.5" r="1.9" fill="#22D3EE" />
      <circle cx="16" cy="16" r="2.2" fill="#E6ECF5" />
      <circle cx="16" cy="24" r="2.2" fill="#3B82F6" />
    </svg>
  );
}
