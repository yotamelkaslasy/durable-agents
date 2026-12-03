/**
 * The product's brand mark: a friendly robot face that carries its own fixed palette instead of
 * riding `currentColor`, the way `settings-artwork.tsx` does, so the shell's identity tile and the
 * composer hero lead with warmth the monochrome icon set cannot. A head, two eyes, a smile and a
 * small antenna - nothing else - so it stays legible down to 16 px.
 */
import type { IconProps } from "./icons/props.ts";

export const BrandMark = ({ size = 32, className }: IconProps) => (
  <svg
    width={size}
    height={size}
    className={className}
    viewBox="0 0 32 32"
    fill="none"
    xmlns="http://www.w3.org/2000/svg"
    aria-hidden="true"
  >
    <path d="M16 8.7V5.7" stroke="#5A6AE8" strokeWidth="2" strokeLinecap="round" />
    <circle cx="16" cy="4" r="2.2" fill="#FFB3C7" />
    <rect x="4.5" y="8.5" width="23" height="18" rx="6.5" fill="#6C7CFF" />
    <circle cx="11.9" cy="17.4" r="2.6" fill="#FFFFFF" />
    <circle cx="20.1" cy="17.4" r="2.6" fill="#FFFFFF" />
    <path
      d="M12.2 21.6C13.7 23.1 18.3 23.1 19.8 21.6"
      stroke="#FFFFFF"
      strokeWidth="2"
      strokeLinecap="round"
    />
  </svg>
);
