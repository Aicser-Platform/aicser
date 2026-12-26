import { describe, expect, it } from 'vitest';
import { aiFailure } from './failure';

describe('aiFailure', () => {
  it('never shows provider or engine text', () => {
    for (const raw of [
      'Gemini error 500 Internal Server Error: {"error":{"code":500}}',
      'Traceback (most recent call last): File "x.py"',
      'thread main panicked at src/ai/agent.rs:12',
      new Error('TypeError: Cannot read properties of undefined'),
    ]) {
      const out = aiFailure(raw);
      expect(out.text).toBe('Something went wrong while answering.');
      expect(out.fix).toBe('retry');
    }
  });

  it('busy: Aicser offers the own-key way round; an own provider just asks to wait', () => {
    expect(aiFailure('', { status: 429, source: 'aicser' })).toMatchObject({ kind: 'busy', fix: 'settings' });
    expect(aiFailure('', { status: 429, source: 'aicser' }).text).toMatch(/high demand.*own provider key/);
    expect(aiFailure('Anthropic overloaded_error 529')).toMatchObject({ kind: 'busy', fix: 'retry' });
  });

  it('own key problems point to AI settings', () => {
    expect(aiFailure('Gemini refused the key: API key not valid')).toMatchObject({ kind: 'key', fix: 'settings' });
    expect(aiFailure('Gemini quota or rate limit reached. Try again later.')).toMatchObject({ kind: 'limit' });
    expect(aiFailure('That model isn’t available at OpenAI. Pick another model.').kind).toBe('model');
  });

  it('statuses from the cloud API', () => {
    expect(aiFailure('x', { status: 0 }).kind).toBe('offline');
    expect(aiFailure('', { status: 402 })).toMatchObject({ kind: 'plan', fix: 'plan' });
    const plan = aiFailure('Deep analysis needs the Team plan.', { status: 402 });
    expect(plan.text).toBe('Your plan doesn’t include this. Deep analysis needs the Team plan.');
    expect(aiFailure(plan.text)).toEqual(plan);
    expect(aiFailure('x', { status: 403 })).toMatchObject({ kind: 'denied', fix: 'admin' });
  });

  it('keeps a plain sentence the app wrote, and is idempotent', () => {
    expect(aiFailure('Choose a model in Settings › AI setup.')).toMatchObject({
      text: 'Choose a model in Settings › AI setup.',
      fix: 'settings',
    });
    for (const raw of ['Gemini refused the key: x', 'context length exceeded', 'timed out', 'offline', 'Error 500']) {
      const once = aiFailure(raw);
      expect(aiFailure(once.text)).toEqual(once);
    }
    const busy = aiFailure('', { status: 503, source: 'aicser' });
    expect(aiFailure(busy.text)).toEqual(busy);
  });
});
