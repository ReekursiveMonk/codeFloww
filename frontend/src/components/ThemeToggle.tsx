import { useEffect, useState } from 'react';

type Theme = 'light' | 'dark';

/** Dark is the default. Light is kept for anyone who chose it in this browser. */
function initialTheme(): Theme {
  try {
    const saved = localStorage.getItem('codeflow-theme');
    if (saved === 'light' || saved === 'dark') return saved;
  } catch { /* storage can be blocked; use the default */ }
  return 'dark';
}

export function ThemeToggle() {
  const [theme, setTheme] = useState<Theme>(initialTheme);
  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    document.querySelector('meta[name="theme-color"]')?.setAttribute('content', theme === 'dark' ? '#060a14' : '#f3f5f8');
  }, [theme]);

  function toggle() {
    const next = theme === 'dark' ? 'light' : 'dark';
    setTheme(next);
    try { localStorage.setItem('codeflow-theme', next); } catch { /* preference lasts this visit only */ }
  }

  return (
    <button type="button" className="button button-quiet theme-toggle" onClick={toggle} aria-pressed={theme === 'light'}>
      {theme === 'dark' ? 'Light theme' : 'Dark theme'}
    </button>
  );
}
