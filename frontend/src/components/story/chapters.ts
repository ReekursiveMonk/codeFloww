import type { MouseEvent } from 'react';
import { scrollToElement } from '../../fx/lenis';

/** Jump to a section without changing the URL hash (the hash is the app's router). */
export function goToChapter(id: string, event?: MouseEvent) {
  event?.preventDefault();
  const target = document.getElementById(id);
  if (!target) return;
  scrollToElement(target);
  target.querySelector<HTMLElement>('h1, h2, h3')?.focus({ preventScroll: true });
}
