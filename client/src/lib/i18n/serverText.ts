'use client';

/**
 * Titles the server writes in English for lists read later (the inbox, incidents), in the person's language. The server
 * keeps one wording, so a notice stored last month reads right too; a wording not listed here shows as it came.
 */
import { useCallback } from 'react';
import { useTranslations } from 'next-intl';
import { useUiText } from './uiText';

/** [what the server writes, its key in `server_text`, the names of the parts kept as they are] */
const PATTERNS: [RegExp, string, string[]][] = [
  [/^(.+) in (.+) has empty values$/, 'test_not_null', ['column', 'table']],
  [/^(.+) in (.+) has repeated values$/, 'test_unique', ['column', 'table']],
  [/^(.+) in (.+) has values outside the allowed list$/, 'test_accepted', ['column', 'table']],
  [/^(.+) in (.+) has values out of range$/, 'test_range', ['column', 'table']],
  [/^(.+) in (.+) has values that don't match the pattern$/, 'test_pattern', ['column', 'table']],
  [/^(.+) has an unexpected number of rows$/, 'test_row_count', ['table']],
  [/^(.+) is older than (\S+) hours$/, 'test_freshness', ['table', 'hours']],
  [/^A custom check on (.+) found problems$/, 'test_custom', ['table']],
  [/^A quality test on (.+) failed$/, 'test_failed', ['table']],
  [/^Review the recipe “(.+)”$/, 'review_recipe', ['name']],
  [/^(.+) — wants to run (.+)$/, 'wants_to_run', ['goal', 'tool']],
  [/^(.+) asked for an AI seat$/, 'asked_seat', ['name']],
  [/^(.+) is waiting for an answer \((.+)\)$/, 'waiting_answer', ['name', 'channel']],
  [/^An agent wants to message (.+)$/, 'agent_message', ['name']],
  [/^(.+) · Approval needed$/, 'approval_from', ['name']],
  [/^Check what was read from (.+)$/, 'check_read', ['name']],
  [/^30-day check: (.+)$/, 'check_30', ['name']],
  [/^Scheduled run of (.+) failed$/, 'run_failed', ['name']],
  [/^Scheduled run of (.+) finished$/, 'run_finished', ['name']],
];

export function useServerText(): (s: string | null | undefined) => string {
  const t = useTranslations('server_text') as unknown as (key: string, values: Record<string, string>) => string;
  const uiText = useUiText();
  return useCallback(
    (s) => {
      const text = s ?? '';
      for (const [pattern, key, names] of PATTERNS) {
        const m = pattern.exec(text);
        if (m) return t(key, Object.fromEntries(names.map((n, i) => [n, m[i + 1]])));
      }
      return text ? uiText(text) : '';
    },
    [t, uiText],
  );
}
