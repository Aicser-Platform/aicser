/** What a click in Aicser is called, for a step: the words on the control, never what was typed into it. */
import { roomy } from './screens';
import type { Box } from './types';

const CONTROL = 'button,a[href],[role="button"],[role="menuitem"],[role="tab"],[role="option"],[role="checkbox"],[role="switch"],[role="combobox"],summary,select,input,textarea,[contenteditable="true"]';

export type ClickKind = 'click' | 'fill';

function words(text: string | null | undefined): string {
  return (text ?? '').replace(/\s+/g, ' ').trim().slice(0, 80);
}

/** The control's name, and whether it is something to fill in. Null for clicks on nothing, or on the recorder itself. */
export function describeClick(target: EventTarget | null): { kind: ClickKind; name: string } | null {
  if (!(target instanceof Element) || target.closest('[data-recorder]')) return null;
  const el = target.closest<HTMLElement>(CONTROL);
  if (!el) return null;
  const field = el.matches('input:not([type=button]):not([type=submit]):not([type=checkbox]):not([type=radio]),textarea,[contenteditable="true"]');
  const labelled = el.getAttribute('aria-labelledby');
  const label = words(
    el.getAttribute('aria-label')
      || (labelled ? labelled.split(/\s+/).map((id) => document.getElementById(id)?.textContent ?? '').join(' ') : '')
      || ('labels' in el ? (el as HTMLInputElement).labels?.[0]?.textContent : '')
      || (field ? el.getAttribute('placeholder') || el.getAttribute('name') : el.textContent)
      || el.getAttribute('title'),
  );
  if (!label) return null;
  return { kind: field ? 'fill' : 'click', name: label };
}

/** The control that was clicked, as shares of this tab. */
export function controlBox(target: EventTarget | null): Box | null {
  const el = target instanceof Element ? target.closest(CONTROL) : null;
  if (!el) return null;
  const r = el.getBoundingClientRect();
  const x = Math.max(0, r.left / window.innerWidth);
  const y = Math.max(0, r.top / window.innerHeight);
  return { x, y, w: Math.min(1 - x, r.width / window.innerWidth), h: Math.min(1 - y, r.height / window.innerHeight) };
}

/** The part of this tab a click belongs to: the dialog, menu, form, card or section around it. */
export function clickBox(target: EventTarget | null): Box | null {
  if (!(target instanceof Element)) return null;
  const around = target.closest('[role="dialog"],[role="menu"],[role="listbox"],form,fieldset,[data-slot="card"],section,article,aside,table,li');
  const r = (around ?? target).getBoundingClientRect();
  const own = target.getBoundingClientRect();
  // A container larger than half the screen says little: use the place itself.
  const use = r.width * r.height > window.innerWidth * window.innerHeight * 0.5 ? own : r;
  return roomy({ x: use.left / window.innerWidth, y: use.top / window.innerHeight, w: use.width / window.innerWidth, h: use.height / window.innerHeight });
}
