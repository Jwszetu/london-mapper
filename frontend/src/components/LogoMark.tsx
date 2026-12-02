interface LogoMarkProps {
  className?: string;
}

export function LogoMark({ className = 'h-7 w-7' }: LogoMarkProps) {
  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      viewBox="0 0 32 32"
      fill="none"
      aria-hidden="true"
      className={className}
    >
      <rect width="32" height="32" rx="8" fill="#0f766e" />
      <circle cx="16" cy="16" r="11.5" stroke="#ffffff" strokeOpacity="0.28" strokeWidth="1.4" />
      <circle cx="16" cy="16" r="7.4" stroke="#ffffff" strokeWidth="2.6" />
      <rect x="4.5" y="14.1" width="23" height="3.8" rx="1.9" fill="#ffffff" />
      <circle cx="16" cy="16" r="2.2" fill="#e11d48" />
    </svg>
  );
}
