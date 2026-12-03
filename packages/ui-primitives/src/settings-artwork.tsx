/**
 * Fixed-palette artwork for the Settings hub cards. These glyphs carry their own
 * brand colors instead of riding `currentColor`, draw on a 36×36 viewBox and take
 * `{ size, className }`, matching the reference's plugin artwork.
 */
import { useId } from "react";

import type { IconProps } from "./icons/props.ts";

/** A per-instance def id prefix: the same artwork repeats across cards and rows. */
const useArtworkId = (): string => `da_settings_art_${useId().replaceAll(":", "")}`;

/** General: two sliders over a gear, the reference's configuration motif. */
export const SettingsArtworkGeneral = ({ size = 36, className }: IconProps) => {
  const uid = useArtworkId();
  return (
    <svg
      width={size}
      height={size}
      className={className}
      viewBox="0 0 36 36"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
    >
      <path
        d="M7 10.5H19M25 10.5H29M7 18H11M17 18H29M7 25.5H21M27 25.5H29"
        stroke="#658EFF"
        strokeWidth="2.6"
        strokeLinecap="round"
      />
      <circle cx="22" cy="10.5" r="3.4" fill={`url(#${uid}a)`} />
      <circle cx="14" cy="18" r="3.4" fill={`url(#${uid}b)`} />
      <circle cx="24" cy="25.5" r="3.4" fill={`url(#${uid}c)`} />
      <defs>
        <linearGradient
          id={`${uid}a`}
          x1="22"
          y1="7.1"
          x2="22"
          y2="13.9"
          gradientUnits="userSpaceOnUse"
        >
          <stop stopColor="#54ECE7" />
          <stop offset="1" stopColor="#4561EE" />
        </linearGradient>
        <linearGradient
          id={`${uid}b`}
          x1="14"
          y1="14.6"
          x2="14"
          y2="21.4"
          gradientUnits="userSpaceOnUse"
        >
          <stop stopColor="#A797FC" />
          <stop offset="1" stopColor="#A23AE7" />
        </linearGradient>
        <linearGradient
          id={`${uid}c`}
          x1="24"
          y1="22.1"
          x2="24"
          y2="28.9"
          gradientUnits="userSpaceOnUse"
        >
          <stop stopColor="#69B9FF" />
          <stop offset="1" stopColor="#324DE2" />
        </linearGradient>
      </defs>
    </svg>
  );
};

/** Agent loop: the reference's four leaves circling a center. */
export const SettingsArtworkAgentLoop = ({ size = 36, className }: IconProps) => {
  const uid = useArtworkId();
  return (
    <svg
      width={size}
      height={size}
      className={className}
      viewBox="0 0 36 36"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
    >
      <path
        d="M18.0486 28.4901C12.0858 28.4901 7.25195 23.6562 7.25195 17.6934C13.2148 17.6934 18.0486 22.5272 18.0486 28.4901Z"
        fill="#A797FC"
      />
      <path
        d="M18.0486 6.89667C12.0858 6.89667 7.25195 11.7305 7.25195 17.6934C13.2148 17.6934 18.0486 12.8595 18.0486 6.89667Z"
        fill={`url(#${uid}a)`}
      />
      <path
        d="M18.0485 28.4901C24.0114 28.4901 28.8452 23.6562 28.8452 17.6934C22.8824 17.6934 18.0485 22.5272 18.0485 28.4901Z"
        fill="#4561EE"
      />
      <path
        d="M18.0485 6.89667C24.0114 6.89667 28.8452 11.7305 28.8452 17.6934C22.8824 17.6934 18.0485 12.8595 18.0485 6.89667Z"
        fill="#658EFF"
      />
      <defs>
        <linearGradient
          id={`${uid}a`}
          x1="16.7911"
          y1="16.1655"
          x2="8.98192"
          y2="8.74289"
          gradientUnits="userSpaceOnUse"
        >
          <stop stopColor="#A23AE7" />
          <stop offset="1" stopColor="#E2E2E2" />
        </linearGradient>
      </defs>
    </svg>
  );
};

/** Shell: the reference's light-blue terminal prompt. */
export const SettingsArtworkShell = ({ size = 36, className }: IconProps) => (
  <svg
    width={size}
    height={size}
    className={className}
    viewBox="0 0 36 36"
    fill="none"
    xmlns="http://www.w3.org/2000/svg"
  >
    <path
      d="M10 11L16.606 17.606C16.6841 17.6841 16.6841 17.8107 16.606 17.8888L10 24.4948"
      stroke="#679EFE"
      strokeWidth="3.5"
    />
    <path d="M20.1211 24.4946H26.8685" stroke="#679EFE" strokeWidth="3.5" />
  </svg>
);

/** Context: stacked context layers with a folded summary corner. */
export const SettingsArtworkContext = ({ size = 36, className }: IconProps) => {
  const uid = useArtworkId();
  return (
    <svg
      width={size}
      height={size}
      className={className}
      viewBox="0 0 36 36"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
    >
      <rect x="7" y="16" width="22" height="12" rx="2.4" fill={`url(#${uid}a)`} />
      <path d="M9.4 13.4 18 8.6l8.6 4.8L18 18.2z" fill={`url(#${uid}b)`} fillOpacity="0.9" />
      <path d="M22.4 20.2h3.2l-3.2 3.2z" fill="#fff" fillOpacity="0.75" />
      <defs>
        <linearGradient
          id={`${uid}a`}
          x1="18"
          y1="16"
          x2="18"
          y2="28"
          gradientUnits="userSpaceOnUse"
        >
          <stop stopColor="#45E7A4" />
          <stop offset="1" stopColor="#05909D" />
        </linearGradient>
        <linearGradient
          id={`${uid}b`}
          x1="18"
          y1="8.6"
          x2="18"
          y2="18.2"
          gradientUnits="userSpaceOnUse"
        >
          <stop stopColor="#69B9FF" />
          <stop offset="1" stopColor="#324DE2" />
        </linearGradient>
      </defs>
    </svg>
  );
};

/** Appearance: a sun/moon pair over a palette strip. */
export const SettingsArtworkAppearance = ({ size = 36, className }: IconProps) => {
  const uid = useArtworkId();
  return (
    <svg
      width={size}
      height={size}
      className={className}
      viewBox="0 0 36 36"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
    >
      <circle cx="14" cy="14" r="6.2" fill={`url(#${uid}a)`} />
      <path d="M25.6 9.4a6.2 6.2 0 1 0 0 9.2 7.4 7.4 0 0 1 0-9.2Z" fill="#658EFF" />
      <rect x="8" y="24" width="20" height="4.2" rx="2.1" fill={`url(#${uid}b)`} />
      <defs>
        <linearGradient
          id={`${uid}a`}
          x1="14"
          y1="7.8"
          x2="14"
          y2="20.2"
          gradientUnits="userSpaceOnUse"
        >
          <stop stopColor="#FFD36E" />
          <stop offset="1" stopColor="#F06A6A" />
        </linearGradient>
        <linearGradient
          id={`${uid}b`}
          x1="8"
          y1="24"
          x2="28"
          y2="28.2"
          gradientUnits="userSpaceOnUse"
        >
          <stop stopColor="#A797FC" />
          <stop offset="1" stopColor="#45E7A4" />
        </linearGradient>
      </defs>
    </svg>
  );
};
