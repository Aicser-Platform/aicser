import { useSyncExternalStore } from 'react';

function subscribe(onChange: () => void) {
  const observer = new MutationObserver(onChange);
  observer.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });
  return () => observer.disconnect();
}

const read = () => document.documentElement.getAttribute('data-theme') === 'dark';

/** Whether the page is in dark mode (`data-theme` on <html>), updated when it changes. */
export function useDocumentDark(): boolean {
  return useSyncExternalStore(subscribe, read, () => false);
}
