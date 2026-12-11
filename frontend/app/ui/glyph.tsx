import type { SVGProps } from 'react';

const icons = {
  logo: (
    <>
      <circle cx="12" cy="12" r="8.5" />
      <ellipse cx="12" cy="12" rx="4" ry="8.5" transform="rotate(45 12 12)" />
      <circle cx="12" cy="12" r="1.25" fill="currentColor" stroke="none" />
    </>
  ),
  markets: (
    <>
      <rect x="3.5" y="3.5" width="7" height="7" rx="1.5" />
      <rect x="13.5" y="3.5" width="7" height="7" rx="1.5" />
      <rect x="3.5" y="13.5" width="7" height="7" rx="1.5" />
      <rect x="13.5" y="13.5" width="7" height="7" rx="1.5" />
    </>
  ),
  activity: <path d="M3 12h4l3-7 4 14 3-7h4" />,
  chart: (
    <>
      <path d="M4 4v15h16M8 14l4-4 3 2 5-6" />
      <path d="M17 6h3v3" />
    </>
  ),
  radar: (
    <>
      <circle cx="12" cy="12" r="7.5" />
      <circle cx="12" cy="12" r="3.5" />
      <path d="m12 12 7-7" />
    </>
  ),
  clock: (
    <>
      <circle cx="12" cy="12" r="8" />
      <path d="M12 7.5V12l3 2" />
    </>
  ),
  layers: (
    <>
      <path d="m12 4 8 4.5-8 4.5-8-4.5L12 4ZM4 12l8 4.5 8-4.5M4 15.5l8 4.5 8-4.5" />
    </>
  ),
  server: (
    <>
      <rect x="4" y="4.5" width="16" height="6" rx="2" />
      <rect x="4" y="13.5" width="16" height="6" rx="2" />
      <path d="M8 7.5h.01M8 16.5h.01M12 7.5h4M12 16.5h4" />
    </>
  ),
  search: (
    <>
      <circle cx="10.75" cy="10.75" r="5.75" />
      <path d="m15 15 4 4" />
    </>
  ),
  star: <path d="m12 3 2.8 5.7 6.3.9-4.6 4.5 1.1 6.3-5.6-3-5.6 3 1.1-6.3-4.6-4.5 6.3-.9L12 3Z" />,
  chevron: <path d="m8 10 4 4 4-4" />,
  sidebar: (
    <>
      <rect x="3" y="5" width="18" height="14" rx="2" />
      <path d="M9 5v14" />
    </>
  ),
  arrow: <path d="M5 12h13m-5-5 5 5-5 5" />,
  back: <path d="M19 12H6m5 5-5-5 5-5" />,
  northeast: <path d="M6 18 18 6M8 6h10v10" />,
  southeast: <path d="m6 6 12 12m0-10v10H8" />,
  refresh: (
    <>
      <path d="M20 6v5h-5M4 18v-5h5" />
      <path d="M5.2 9a7.3 7.3 0 0 1 12-3L20 9M4 15l2.8 3a7.3 7.3 0 0 0 12-3" />
    </>
  ),
  check: <path d="m5 12 4 4L19 6" />,
  minus: <path d="M6 12h12" />,
  close: <path d="m7 7 10 10M17 7 7 17" />,
  monitor: (
    <>
      <rect x="3.5" y="4.5" width="17" height="12" rx="2" />
      <path d="M12 16.5v3m-4 0h8" />
    </>
  ),
  sun: (
    <>
      <circle cx="12" cy="12" r="4" />
      <path d="M12 2.5v2m0 15v2m9.5-9.5h-2m-15 0h-2m16.2-6.7-1.4 1.4M6.7 17.3l-1.4 1.4m13.4 0-1.4-1.4M6.7 6.7 5.3 5.3" />
    </>
  ),
  moon: <path d="M20.3 15.1A8.6 8.6 0 0 1 8.9 3.7a8.6 8.6 0 1 0 11.4 11.4Z" />,
  alert: (
    <>
      <circle cx="12" cy="12" r="8" />
      <path d="M12 8v4.5m0 3h.01" />
    </>
  ),
  flask: (
    <>
      <path d="M9 4h6m-5 0v6l-4.7 7.5A1.6 1.6 0 0 0 6.7 20h10.6a1.6 1.6 0 0 0 1.4-2.5L14 10V4M8 14h8" />
    </>
  ),
  filter: (
    <>
      <path d="M4 7h16M7 12h10m-7 5h4" />
    </>
  ),
  external: (
    <>
      <path d="M13 5h6v6m0-6-8 8" />
      <path d="M10 6H7a2 2 0 0 0-2 2v9a2 2 0 0 0 2 2h9a2 2 0 0 0 2-2v-3" />
    </>
  ),
};

export type IconName = keyof typeof icons;

export function Icon({ name, ...props }: SVGProps<SVGSVGElement> & { name: IconName }) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.65"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      {...props}
    >
      {icons[name]}
    </svg>
  );
}
