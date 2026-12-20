const paths = {
  expand: 'M3 9V3h6m6 0h6v6m0 6v6h-6m-6 0H3v-6',
  collapse: 'M9 3v6H3m12-6v6h6m0 6h-6v6M9 21v-6H3',
  grid: 'M3 3h7v7H3zM14 3h7v7h-7zM3 14h7v7H3zM14 14h7v7h-7z',
  compare: 'M3 4h7v16H3zM14 4h7v16h-7z',
  undo: 'M9 4L3 10l6 6M3 10h11a6 6 0 0 1 0 12h-2',
  more: 'M4 12h.1M12 12h.1M20 12h.1',
  export: 'M12 15V3m-5 5 5-5 5 5M4 14v6h16v-6',
  check: 'M5 12l4 4L19 6',
  pin: 'M6 3h12l-2 4v5l3 3H5l3-3V7zM12 15v7',
  target: 'M3 9V4h5m8 0h5v5m0 6v5h-5M8 20H3v-5M16 12a4 4 0 1 1-8 0 4 4 0 1 1 8 0',
  info: 'M22 12a10 10 0 1 1-20 0 10 10 0 1 1 20 0M12 11v6M12 7v.2',
  zoom: 'M17 10a7 7 0 1 1-14 0 7 7 0 1 1 14 0M15 15l6 6M7 10h6M10 7v6',
  restore: 'M17 10a7 7 0 1 1-14 0 7 7 0 1 1 14 0M15 15l6 6M7 10h6',
  prev: 'M15 5l-7 7 7 7',
  next: 'M9 5l7 7-7 7',
  minus: 'M5 12h14',
  warning: 'M12 3l10 17H2zM12 9v5M12 17v.1',
};

export function Icon({ name }: { name: keyof typeof paths }) {
  return (
    <svg aria-hidden="true" viewBox="0 0 24 24">
      <path d={paths[name]} strokeWidth={name === 'more' ? 3 : undefined} />
    </svg>
  );
}
