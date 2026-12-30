import { useEffect, useRef, type CSSProperties } from 'react';
import { useClock } from '../hooks/useClock';
import { Icon, Logo } from './Icons';
import { ThemeToggle } from './ThemeToggle';

const ITEMS = [
  { href: '#/', label: 'Home', id: 'home' },
  { href: '#/explore', label: 'Explore algorithms', id: 'explore' },
  { href: '#/playground', label: 'Write your own code', id: 'playground' },
  { href: '#/workspace/bubble-sort', label: 'Recorded examples', id: 'examples' },
  { href: '#/learn', label: 'Learn with AI', id: 'learn' },
] as const;

/** The full-screen menu, on every page and the only navigation on small screens. */
export function NavMenu({ open, current, onClose }: { open: boolean; current: string | null; onClose(): void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const clock = useClock(open);
  useEffect(() => {
    const element = dialog.current;
    if (!element) return;
    if (open && !element.open) element.showModal();
    if (!open && element.open) element.close();
  }, [open]);

  return (
    <dialog ref={dialog} className="navmenu ink" aria-label="Menu" data-lenis-prevent onClose={onClose}>
      <div className="navmenu-row">
        <span onClick={onClose}><Logo /></span>
        <button type="button" className="button menu-button" onClick={onClose}><Icon name="close" />Close</button>
      </div>
      <nav aria-label="All pages">
        <ol>
          {ITEMS.map((item, i) => (
            <li key={item.id} style={{ '--i': i } as CSSProperties}>
              <a href={item.href} onClick={onClose} aria-current={current === item.id ? 'page' : undefined}>
                <span aria-hidden="true">0{i + 1}</span>{item.label}
              </a>
            </li>
          ))}
        </ol>
      </nav>
      <div className="navmenu-row navmenu-foot">
        <span>Local time {clock.time}</span>
        <ThemeToggle />
      </div>
    </dialog>
  );
}
