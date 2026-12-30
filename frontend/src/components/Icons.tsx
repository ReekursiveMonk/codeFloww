const PATHS = {
  play: 'M7 4.5v15l12-7.5z',
  pause: 'M7 5h3.5v14H7zM13.5 5H17v14h-3.5z',
  first: 'M5 5h2v14H5zM19 5v14l-9-7z',
  previous: 'M16 5v14l-9-7z',
  next: 'M8 5v14l9-7z',
  last: 'M17 5h2v14h-2zM5 5v14l9-7z',
  chevron: 'M8.6 9.4 12 12.8l3.4-3.4 1.4 1.4-4.8 4.8-4.8-4.8z',
  panel: 'M4 5h16v14H4zm2 2v10h7V7zm9 0v10h3V7z',
  close: 'M6.4 5 12 10.6 17.6 5 19 6.4 13.4 12l5.6 5.6-1.4 1.4-5.6-5.6L6.4 19 5 17.6l5.6-5.6L5 6.4z',
  arrow: 'M5 11h10.2l-4.6-4.6L12 5l7 7-7 7-1.4-1.4 4.6-4.6H5z',
  copy: 'M8 3h11v13h-2V5H8zM5 7h11v14H5zm2 2v10h7V9z',
  reset: 'M12 5a7 7 0 1 1-6.9 8.2l2-.4A5 5 0 1 0 12 7v3L7.5 6 12 2z',
  expand: 'M4 4h6v2H6v4H4zm10 0h6v6h-2V6h-4zM4 14h2v4h4v2H4zm14 0h2v6h-6v-2h4z',
  shrink: 'M8 4h2v6H4V8h4zm6 0h2v4h4v2h-6zM4 14h6v6H8v-4H4zm10 0h6v2h-4v4h-2z',
  sun: 'M12 7.5a4.5 4.5 0 1 0 0 9 4.5 4.5 0 0 0 0-9M11 2h2v3h-2zm0 17h2v3h-2zM2 11h3v2H2zm17 0h3v2h-3zM4.2 5.6l1.4-1.4 2.1 2.1-1.4 1.4zm12.1 12.1 1.4-1.4 2.1 2.1-1.4 1.4zM4.2 18.4l2.1-2.1 1.4 1.4-2.1 2.1zM16.3 6.3l2.1-2.1 1.4 1.4-2.1 2.1z',
  moon: 'M20 14.6A8.5 8.5 0 0 1 9.4 4 8.5 8.5 0 1 0 20 14.6',
  search: 'M10.5 4a6.5 6.5 0 1 0 4 11.6l4.4 4.4 1.4-1.4-4.4-4.4A6.5 6.5 0 0 0 10.5 4m0 2a4.5 4.5 0 1 1 0 9 4.5 4.5 0 0 1 0-9',
  menu: 'M4 5.5h16v2H4zm0 5.5h16v2H4zm0 5.5h16v2H4z',
  upRight: 'M7.7 17.7 6.3 16.3 14.6 8H8V6h10v10h-2V9.4z',
  check: 'M9.5 16.2 5.3 12l-1.4 1.4 5.6 5.6L20.1 8.4 18.7 7z',
};

export function Icon({ name }: { name: keyof typeof PATHS }) {
  return <svg className="icon" viewBox="0 0 24 24" aria-hidden="true"><path d={PATHS[name]} /></svg>;
}

/** The mark is a tiny flow map: run a line, jump back, run again. */
export function Logo() {
  return (
    <a className="logo" href="#/" aria-label="CodeFlow home">
      <svg viewBox="0 0 28 28" aria-hidden="true">
        <rect width="28" height="28" rx="7" />
        <path d="M5 9h5v5h4v5h4V9h5" />
      </svg>
      <span className="logo-text">CodeFlow</span>
    </a>
  );
}
