import React from "react";

interface BrandLogoProps {
  size?: number;
}

export const BrandLogo: React.FC<BrandLogoProps> = ({ size = 34 }) => (
  <svg
    xmlns="http://www.w3.org/2000/svg"
    viewBox="0 0 64 64"
    width={size}
    height={size}
    aria-hidden="true"
    style={{ display: "block", width: size, height: size }}
  >
    <defs>
      <linearGradient id="fq-bg" x1="12%" y1="8%" x2="88%" y2="92%">
        <stop offset="0%" stopColor="#168462" />
        <stop offset="55%" stopColor="#0D5E45" />
        <stop offset="100%" stopColor="#073A2B" />
      </linearGradient>
      <linearGradient id="fq-leaf" x1="20%" y1="80%" x2="82%" y2="18%">
        <stop offset="0%" stopColor="#D8F3E8" />
        <stop offset="100%" stopColor="#FFFFFF" />
      </linearGradient>
      <linearGradient id="fq-lesion" x1="18%" y1="15%" x2="85%" y2="88%">
        <stop offset="0%" stopColor="#FBBF24" />
        <stop offset="52%" stopColor="#F97316" />
        <stop offset="100%" stopColor="#E85D3F" />
      </linearGradient>
    </defs>
    <rect x="0" y="0" width="64" height="64" rx="14" ry="14" fill="url(#fq-bg)" />
    <line
      x1="16"
      y1="48"
      x2="11"
      y2="53"
      stroke="#DCF5EA"
      strokeWidth="2.4"
      strokeLinecap="round"
    />
    <path
      d="M 15 49 C 12 33, 23 15, 50 14 C 49 41, 31 52, 15 49 Z"
      fill="url(#fq-leaf)"
    />
    <g fill="none" stroke="#0C5942" strokeLinecap="round">
      <line x1="15.5" y1="48.5" x2="31" y2="33" strokeWidth="1.8" />
      <line x1="23" y1="41" x2="21" y2="33" strokeWidth="1.3" />
      <line x1="23" y1="41" x2="31" y2="43" strokeWidth="1.3" />
    </g>
    <circle
      cx="38.5"
      cy="25.5"
      r="6.8"
      fill="url(#fq-lesion)"
      stroke="#FFFFFF"
      strokeWidth="0.9"
    />
    <g
      fill="none"
      stroke="#F97316"
      strokeWidth="1.5"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d="M 29 20.5 L 29 16 L 33.5 16" />
      <path d="M 43.5 16 L 48 16 L 48 20.5" />
      <path d="M 29 30.5 L 29 35 L 33.5 35" />
      <path d="M 43.5 35 L 48 35 L 48 30.5" />
    </g>
  </svg>
);
