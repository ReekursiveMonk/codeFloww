import { useEffect, useState } from 'react';
import { Icon } from './Icons';

type Theme = 'light' | 'dark';

/** The page itself is the truth: index.html sets it before the first paint, light unless this browser saved dark. */
const shown = (): Theme => (document.documentElement.dataset.theme === 'dark' ? 'dark' : 'light');

/** Two switches can be on screen at once (header and menu), so both follow the page. */
export function ThemeToggle() {
  const [theme, setTheme] = useState<Theme>(shown);
  useEffect(() => {
    const watch = new MutationObserver(() => setTheme(shown()));
    watch.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });
    return () => watch.disconnect();
  }, []);

  function toggle() {
    const next = shown() === 'dark' ? 'light' : 'dark';
    document.documentElement.dataset.theme = next;
    document.querySelector('meta[name="theme-color"]')?.setAttribute('content', next === 'dark' ? '#0a0a0a' : '#ffffff');
    try { localStorage.setItem('codeflow-theme', next); } catch { /* preference lasts this visit only */ }
  }

  const label = theme === 'dark' ? 'Light theme' : 'Dark theme';
  return (
    <button type="button" className="tool theme-toggle" onClick={toggle} aria-label={label} title={label}>
      <Icon name={theme === 'dark' ? 'sun' : 'moon'} />
    </button>
  );
}
