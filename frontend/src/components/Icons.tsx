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
};

export function Icon({ name }: { name: keyof typeof PATHS }) {
  return <svg className="icon" viewBox="0 0 24 24" aria-hidden="true"><path d={PATHS[name]} /></svg>;
}

/** The mark is a tiny flow map: run a line, jump back, run again. */
export function Logo() {
  return (
    <a className="logo" href="#/">
      <svg viewBox="0 0 28 28" aria-hidden="true">
        <rect width="28" height="28" rx="7" />
        <path d="M5 9h5v5h4v5h4V9h5" />
      </svg>
      CodeFlow
    </a>
  );
}
