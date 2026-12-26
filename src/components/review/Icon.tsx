const paths = {
  bird: 'M2 19c3-3 5.6-7.2 7.6-11.4C11.7 3 17 3 18.7 6.8L22 8l-3.3 1c-1.3 7.5-6.2 9.4-12.3 8.1L2 19Zm5-4c2.4-3.3 4.2-4.4 7-4.6-1.1 2.4-3.2 4.2-7 4.6Zm3 3-1.3 2m5-2.7L12.4 20M6 20.5h11M15.7 7.4h.1',
  eye: 'M2 12Q12 -3 22 12Q12 27 2 12ZM15 12a3 3 0 1 1-6 0 3 3 0 1 1 6 0',
  down: 'M6 9l6 6 6-6',
  close: 'M5 5l14 14M19 5L5 19',
  location: 'M20 10c0 5-8 12-8 12S4 15 4 10a8 8 0 1 1 16 0ZM15 10a3 3 0 1 1-6 0 3 3 0 1 1 6 0',
  search: 'M17 10a7 7 0 1 1-14 0 7 7 0 1 1 14 0M15 15l6 6',
  folder: 'M3 6a1 1 0 0 1 1-1h5l2 2h9a1 1 0 0 1 1 1v11H3zM3 10h18',
  swap: 'M3 8h17l-4-4M21 16H4l4 4',
  options:
    'M3 7h10m4 0h4M3 17h4m4 0h10M17 7a2 2 0 1 1-4 0 2 2 0 1 1 4 0M11 17a2 2 0 1 1-4 0 2 2 0 1 1 4 0',
  aim: 'M12 2v5m10 5h-5M12 22v-5M2 12h5m13 0a8 8 0 1 1-16 0 8 8 0 1 1 16 0',
  single: 'M3 5h18v14H3z',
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
