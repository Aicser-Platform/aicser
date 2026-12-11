/**
 * How hard the model thinks: "" (each step decides), "low", "medium" or "high". Remembered per browser; sent with
 * every question and task (server: litellm_service.choose_effort).
 */
export type ThinkingEffort = '' | 'low' | 'medium' | 'high';
export const THINKING_EFFORTS: ThinkingEffort[] = ['', 'low', 'medium', 'high'];

const KEY = 'aicser.thinking.effort';

export function thinkingEffort(): ThinkingEffort {
  try {
    const v = (typeof window !== 'undefined' && window.localStorage.getItem(KEY)) || '';
    return (THINKING_EFFORTS as string[]).includes(v) ? (v as ThinkingEffort) : '';
  } catch {
    return '';
  }
}

export function setThinkingEffort(effort: ThinkingEffort): void {
  try {
    window.localStorage.setItem(KEY, effort);
  } catch {
    // per browser only
  }
}

/** The field a question or task carries: nothing when Aicser decides. */
export function effortField(): { effort?: ThinkingEffort } {
  const effort = thinkingEffort();
  return effort ? { effort } : {};
}
