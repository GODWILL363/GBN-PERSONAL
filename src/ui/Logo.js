// ui/Logo.js — EcoScope logo: graphite glass tile, globe watermark, black ◈ mark (update 8)
import React from "react";

const LOGO_GRAPHITE = "#3f454d";

// Same drawing as public/logo.svg, scaled to any size
function Logo({ size = 32, title = "EcoScope", style }) {
  const rx = 14;
  return (
    <svg width={size} height={size} viewBox="0 0 64 64" role="img" aria-label={title} style={{ display: "block", flexShrink: 0, ...style }}>
      <title>{title}</title>
      <defs>
        <linearGradient id="ecoLogoTile" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor="#5b626b" />
          <stop offset="0.55" stopColor={LOGO_GRAPHITE} />
          <stop offset="1" stopColor="#2c3036" />
        </linearGradient>
        <linearGradient id="ecoLogoSheen" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#ffffff" stopOpacity="0.32" />
          <stop offset="0.5" stopColor="#ffffff" stopOpacity="0.06" />
          <stop offset="1" stopColor="#ffffff" stopOpacity="0" />
        </linearGradient>
      </defs>
      <rect width="64" height="64" rx={rx} fill="url(#ecoLogoTile)" />
      <rect width="64" height="64" rx={rx} fill="url(#ecoLogoSheen)" />
      <g fill="none" stroke="#ffffff" strokeOpacity="0.16" strokeWidth="1.4">
        <circle cx="32" cy="32" r="23" />
        <ellipse cx="32" cy="32" rx="11" ry="23" />
        <line x1="32" y1="9" x2="32" y2="55" />
        <line x1="9" y1="32" x2="55" y2="32" />
        <path d="M13 21 Q32 26 51 21 M13 43 Q32 38 51 43" />
      </g>
      <rect x="0.6" y="0.6" width="62.8" height="62.8" rx={rx - 0.6} fill="none" stroke="#ffffff" strokeOpacity="0.22" strokeWidth="1.2" />
      <path d="M32 15 L49 32 L32 49 L15 32 Z" fill="none" stroke="#000000" strokeWidth="4.4" strokeLinejoin="round" />
      <path d="M32 26 L38 32 L32 38 L26 32 Z" fill="#000000" />
    </svg>
  );
}

export { Logo, LOGO_GRAPHITE };
