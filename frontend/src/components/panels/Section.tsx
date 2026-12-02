import { memo, useState, type ReactNode } from 'react';
import { Icon } from '../Icons';

interface Props {
  id: string;
  title: string;
  /** One line that stays visible when the section is closed. */
  summary: ReactNode;
  /** Something inside changed at this step. */
  changed: boolean;
  /** Whether it starts open, before the learner has chosen. */
  defaultOpen: boolean;
  children: ReactNode;
}

const KEY = 'codeflow-sections';

function remembered(id: string): boolean | undefined {
  try {
    const saved = JSON.parse(sessionStorage.getItem(KEY) ?? '{}') as Record<string, boolean>;
    return typeof saved[id] === 'boolean' ? saved[id] : undefined;
  } catch { return undefined; }
}

function remember(id: string, open: boolean) {
  try {
    const saved = JSON.parse(sessionStorage.getItem(KEY) ?? '{}') as Record<string, boolean>;
    saved[id] = open;
    sessionStorage.setItem(KEY, JSON.stringify(saved));
  } catch { /* storage can be blocked; the choice lasts until the page closes */ }
}

/**
 * A detail panel that can be closed without hiding what matters: the title,
 * a one-line summary and a "changed" dot stay visible. Built on <details>, so
 * keyboard and screen-reader support come from the browser.
 */
export const Section = memo(function Section({ id, title, summary, changed, defaultOpen, children }: Props) {
  const [open, setOpen] = useState(() => remembered(id) ?? defaultOpen);
  return (
    <details
      className={`section-panel${changed ? ' is-changed' : ''}`}
      open={open}
      onToggle={(e) => {
        const next = (e.currentTarget as HTMLDetailsElement).open;
        if (next !== open) { setOpen(next); remember(id, next); }
      }}
    >
      <summary>
        <Icon name="chevron" />
        <h2 id={`${id}-title`}>{title}</h2>
        <span className="section-summary">{summary}</span>
        {changed && <span className="section-changed">Changed<span className="sr-only"> at this step</span></span>}
      </summary>
      {/* A closed section shows only its summary, so its contents are not rebuilt on every step. */}
      {open && <div className="section-body" aria-labelledby={`${id}-title`}>{children}</div>}
    </details>
  );
});
