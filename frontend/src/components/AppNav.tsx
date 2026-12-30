import { useCallback, useState, type ReactNode } from 'react';
import { Icon, Logo } from './Icons';
import { NavMenu } from './NavMenu';
import { ThemeToggle } from './ThemeToggle';

const LINKS = [
  { href: '#/explore', label: 'Explore algorithms', id: 'explore' },
  { href: '#/playground', label: 'Write your own code', id: 'playground' },
  { href: '#/learn', label: 'Learn with AI', id: 'learn' },
] as const;

export type NavPage = (typeof LINKS)[number]['id'];

/**
 * The one header, the same on every page: brand, the three ways into CodeFlow,
 * and the menu. A page may add its own control on the right (children).
 */
export function AppNav({ current, children }: { current: NavPage | 'home' | 'examples'; children?: ReactNode }) {
  const [open, setOpen] = useState(false);
  const close = useCallback(() => setOpen(false), []);
  return (
    <header className="appnav">
      <div className="appnav-home"><Logo /></div>
      <nav aria-label="Main">
        {LINKS.map((l) => (
          <a key={l.id} href={l.href} aria-current={current === l.id || (current === 'examples' && l.id === 'explore') ? 'page' : undefined}>{l.label}</a>
        ))}
      </nav>
      <div className="appnav-actions">
        {children}
        <ThemeToggle />
        <button type="button" className="button menu-button" onClick={() => setOpen(true)} aria-haspopup="dialog" aria-label="Menu">
          <Icon name="menu" /><span className="menu-word">Menu</span>
        </button>
      </div>
      <NavMenu open={open} current={current} onClose={close} />
    </header>
  );
}
