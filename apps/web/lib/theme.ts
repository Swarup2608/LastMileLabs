'use client';
// Theme state lives on <html data-theme> (handoff §0.1); a stored choice is applied before paint by app/layout.tsx.
// useSyncExternalStore keeps React in step with the attribute without setState-in-effect, and gives a stable
// server snapshot ("light") so hydration never mismatches.
import { useSyncExternalStore } from 'react';

export type Theme = 'light' | 'dark';

function subscribe(cb: () => void) {
  const mo = new MutationObserver(cb);
  mo.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });
  return () => mo.disconnect();
}
const read = (): Theme => (document.documentElement.dataset.theme === 'dark' ? 'dark' : 'light');

export const useTheme = () => useSyncExternalStore(subscribe, read, () => 'light' as Theme);

export function setTheme(t: Theme) {
  document.documentElement.dataset.theme = t;
  try {
    localStorage.setItem('lml-theme', t);
  } catch {
    /* storage blocked: the choice lasts for this page only */
  }
}
