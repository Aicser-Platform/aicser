'use client';

import React from 'react';
import { AicserUi } from '@/components/aicser-ui/scope';
import { describeRule, type DescribableRule } from './accessSentence';
import { UiText } from '@/lib/i18n/uiText';

/**
 * Renders a rule as the sentence an admin would say, with the parts they can
 * act on — the column, and whose value it is compared to — pulled forward.
 */
export const AccessSentence: React.FC<{
  rule: DescribableRule;
  /** Muted for supporting lines; normal where the sentence is the content. */
  tone?: 'normal' | 'muted';
}> = ({ rule, tone = 'muted' }) => {
  const { target, verb, scope, complete } = describeRule(rule);
  if (!complete) return null;

  return (
    <AicserUi>
      <p className={`m-0 text-[13px] leading-relaxed ${tone === 'muted' ? 'text-muted-foreground' : ''}`}>
        <UiText s="Show rows where" /> <span className="font-mono text-[0.92em] font-semibold">{target}</span> {verb}
        {scope ? (
          <>
            {' '}
            <span className="font-semibold">{scope}</span>
          </>
        ) : null}
      </p>
    </AicserUi>
  );
};

export default AccessSentence;
