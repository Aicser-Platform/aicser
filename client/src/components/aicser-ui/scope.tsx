import type { ReactNode } from 'react';

/** The Aicser UI scope (see README.md): its classes apply only inside this element (`display: contents`). */
export function AicserUi({ children }: Readonly<{ children: ReactNode }>) {
  return <div className="aicser-ui">{children}</div>;
}

/** The same scope for inline places (a label, a table cell, running text), where a <div> isn't allowed. */
export function AicserUiInline({ children }: Readonly<{ children: ReactNode }>) {
  return <span className="aicser-ui">{children}</span>;
}
