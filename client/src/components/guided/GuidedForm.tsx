'use client';

import React from 'react';
import { Alert } from '@/components/aicser-ui/alert';
import { AicserUi } from '@/components/aicser-ui/scope';
import './guided-form.css';

/**
 * The "New alert" way of asking for settings: a few numbered, plain-language questions with
 * sensible defaults, optional details folded away, and one sentence that says what will happen.
 * Use it wherever a form asks a newcomer for more than three or four things.
 */
export function GuidedForm({ children, className }: { children: React.ReactNode; className?: string }) {
  return <div className={`guided-form${className ? ` ${className}` : ''}`}>{children}</div>;
}

export function GuidedStep({ n, title, hint, children }: { n: number; title: React.ReactNode; hint?: React.ReactNode; children: React.ReactNode }) {
  return (
    <section className="guided-form__step" aria-label={typeof title === 'string' ? title : undefined}>
      <div className="guided-form__title">
        <span className="guided-form__n" aria-hidden>{n}</span>
        <span className="font-medium">{title}</span>
      </div>
      <div className="guided-form__body">
        {/* Guidance for the question comes before its fields, where it's read before choosing */}
        {hint ? <span className="guided-form__hint text-muted-foreground">{hint}</span> : null}
        {children}
      </div>
    </section>
  );
}

/** What will happen, in one sentence; a warning when something needed is still missing. */
export function GuidedSummary({ children, missing }: { children: React.ReactNode; missing?: React.ReactNode }) {
  return (
    <AicserUi>
      <Alert className="guided-form__summary" variant={missing ? 'warning' : 'info'} title={missing || children} />
    </AicserUi>
  );
}
