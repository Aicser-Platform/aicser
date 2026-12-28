// Copied from aicser-desktop packages/shared/src/ai/failure.ts (same rules on desktop and web; keep in step).
// What a person reads when an AI answer fails: one plain sentence and the one thing that helps. Provider and
// engine text (status codes, JSON, stack traces, "Gemini error 500: …") never reaches the screen. Pure and
// idempotent: a sentence this module wrote maps to itself, so it is safe to apply at the source and when drawn.

export type AiFailureKind =
  'offline' | 'busy' | 'key' | 'limit' | 'model' | 'too_long' | 'timeout' | 'plan' | 'denied' | 'declined' | 'other';

/** The one action that helps: try again, open AI settings, see plans, ask an admin, or nothing. */
export type AiFailureFix = 'retry' | 'settings' | 'plan' | 'admin' | null;

export interface AiFailure {
  kind: AiFailureKind;
  text: string;
  fix: AiFailureFix;
}

export interface AiFailureContext {
  /** Who runs the model: Aicser's service, or the person's own key, subscription or device. */
  source?: 'aicser' | 'own';
  /** HTTP status when known (cloud API). */
  status?: number;
}

const WORDS: Record<AiFailureKind, { text: string; fix: AiFailureFix }> = {
  offline: { text: 'The AI can’t be reached. Check your internet connection.', fix: 'retry' },
  busy: { text: 'AI is in high demand right now. Please try again in a moment.', fix: 'retry' },
  key: { text: 'Your AI provider didn’t accept the key. Check it in AI settings.', fix: 'settings' },
  limit: {
    text: 'Your AI provider’s limit for this key is reached for now. Try again later, or check the key’s plan.',
    fix: 'settings',
  },
  model: { text: 'That model isn’t available. Choose another in AI settings.', fix: 'settings' },
  too_long: { text: 'That’s more than the AI can read at once. Try a shorter question or less data.', fix: null },
  timeout: { text: 'The answer took too long. A smaller question may help.', fix: 'retry' },
  plan: { text: 'Your plan doesn’t include this yet.', fix: 'plan' },
  denied: { text: 'You don’t have access to this. An admin can give it to you.', fix: 'admin' },
  declined: { text: 'The AI declined this request. Try putting it another way.', fix: 'retry' },
  other: { text: 'Something went wrong while answering.', fix: 'retry' },
};

/** Aicser's own service is busy: say so, and offer the person's own key as the way around it. */
const AICSER_BUSY = 'AI is in high demand right now. Please try again in a moment, or use your own provider key.';

const RULES: Array<[AiFailureKind, RegExp]> = [
  ['offline', /offline|can.?t be reached|network|internet connection|ECONN|fetch failed|failed to fetch|dns/i],
  ['too_long', /too long for|context (length|window)|more than the AI can read|maximum context|too many tokens/i],
  ['key', /refused the key|didn.?t accept the key|api key|invalid.?key|unauthori[sz]ed|\b401\b|authentication/i],
  ['limit', /limit for this key|insufficient_quota|quota|billing|credit balance/i],
  [
    'busy',
    /high demand|overloaded|\b(429|503|529)\b|rate.?limit|too many requests|resource.?exhausted|unavailable|capacity|try again later/i,
  ],
  ['timeout', /timed? ?out|took too long|deadline/i],
  ['model', /model (isn.?t|is not|not) (available|found)|choose another in AI settings|unknown model|no such model/i],
  ['declined', /safety|blocked|content (policy|filter)|declined this request|refus(ed|al) to/i],
  ['plan', /plan doesn.?t include|upgrade|\b402\b|payment required/i],
  ['denied', /forbidden|not allowed|don.?t have access|permission/i],
];

/** Text that is plainly ours to show (a short sentence), not engine or provider output. */
function looksTechnical(text: string): boolean {
  return (
    text.length > 220 ||
    /\b[1-5]\d\d\b|error\s*[:\d]|exception|traceback|panicked|\bstack\b|[{}[\]<>]|https?:|::|\bnull\b|undefined|errno|\.rs:|\.py|\bat \w+\./i.test(
      text
    )
  );
}

function byStatus(status: number | undefined): AiFailureKind | null {
  if (status === undefined) return null;
  if (status === 0) return 'offline';
  if (status === 402) return 'plan';
  if (status === 403) return 'denied';
  if (status === 408 || status === 504) return 'timeout';
  if (status === 429 || status === 503 || status === 529) return 'busy';
  return null;
}

/** The words and the fix for a failed answer. */
export function aiFailure(raw: unknown, context: AiFailureContext = {}): AiFailure {
  const message = (raw instanceof Error ? raw.message : typeof raw === 'string' ? raw : '').trim();
  // A sentence written here keeps its exact words, wherever it is read again (the turn's saved error, when drawn).
  if (message === AICSER_BUSY) return { kind: 'busy', text: AICSER_BUSY, fix: 'settings' };
  const known = (Object.keys(WORDS) as AiFailureKind[]).find((k) => WORDS[k].text === message);
  if (known) return { kind: known, ...WORDS[known] };
  const kind = byStatus(context.status) ?? RULES.find(([, re]) => re.test(message))?.[0] ?? null;
  if (kind === 'busy' || (kind === 'limit' && context.source === 'aicser')) {
    return context.source === 'aicser'
      ? { kind: 'busy', text: AICSER_BUSY, fix: 'settings' }
      : { kind: 'busy', ...WORDS.busy };
  }
  // Plan and access refusals from Aicser carry the reason in plain words ("Deep analysis needs the Team plan."): keep it.
  if (kind === 'plan' || kind === 'denied') {
    const lead = kind === 'plan' ? 'Your plan doesn’t include this.' : 'You don’t have access to this.';
    const reason = !looksTechnical(message) ? message : '';
    if (reason.startsWith(lead)) return { kind, text: reason, fix: WORDS[kind].fix };
    const detail = reason.replace(/^your plan doesn.?t include this\.?\s*|^not allowed:?\s*/i, '').trim();
    if (detail) return { kind, text: `${lead} ${detail}`, fix: WORDS[kind].fix };
  }
  if (kind) return { kind, ...WORDS[kind] };
  // A sentence the app wrote itself ("Choose a model in AI settings.") is already plain: keep it.
  if (message && !looksTechnical(message))
    return { kind: 'other', text: message, fix: /settings/i.test(message) ? 'settings' : 'retry' };
  return { kind: 'other', ...WORDS.other };
}

/** The error's own words when they are a plain sentence fit to show, else null (then say only what failed). */
export function plainReason(raw: unknown): string | null {
  const message = (raw instanceof Error ? raw.message : typeof raw === 'string' ? raw : '').trim();
  return message && !looksTechnical(message) ? message : null;
}

/** "Conversation not saved: <reason>" when the reason is plain, "Conversation not saved." otherwise. */
export function whatFailed(what: string, raw: unknown): string {
  const reason = plainReason(raw);
  return reason ? `${what}: ${reason}` : `${what}.`;
}
