export function Logo({ size = 30 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 36 36" fill="none" xmlns="http://www.w3.org/2000/svg">
      <rect x="2" y="2" width="32" height="32" rx="9" fill="url(#studio_bg)" stroke="rgba(56,189,248,0.45)" strokeWidth="1.2" />
      <rect x="11.5" y="11.5" width="13" height="13" rx="3" stroke="#38BDF8" strokeWidth="1.6" fill="rgba(56,189,248,0.12)" />
      <circle cx="18" cy="18" r="2.6" fill="#38BDF8" />
      {/* Precision radial traces representing EDA / MCAD / FW */}
      <path d="M18 6V11.5M18 24.5V30M6 18H11.5M24.5 18H30" stroke="#94A3B8" strokeWidth="1.4" strokeLinecap="round" />
      <circle cx="18" cy="6" r="1.8" fill="#F59E0B" />
      <circle cx="30" cy="18" r="1.8" fill="#818CF8" />
      <circle cx="18" cy="30" r="1.8" fill="#10B981" />
      <circle cx="6" cy="18" r="1.8" fill="#2DD4BF" />
      <defs>
        <linearGradient id="studio_bg" x1="2" y1="2" x2="34" y2="34" gradientUnits="userSpaceOnUse">
          <stop stopColor="#0F172A" />
          <stop offset="1" stopColor="#090D16" />
        </linearGradient>
      </defs>
    </svg>
  )
}
