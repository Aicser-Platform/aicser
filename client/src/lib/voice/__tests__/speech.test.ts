import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const fetchApiBlob = vi.fn();
vi.mock('@/utils/api', () => ({ fetchApiBlob: (...a: unknown[]) => fetchApiBlob(...a) }));

import { __resetSpeech, firstShort, pieces, speak, speakableText, spokenForms, stopSpeaking, voiceFor } from '../speech';
import { speechLang } from '../useVoiceInput';

describe('speakableText', () => {
  it('keeps the words and drops markup, code, tables and link addresses', () => {
    const md = [
      '## Revenue **grew** 12%',
      '- [Sales report](https://x.test/r) is _up_',
      '```sql\nselect 1\n```',
      '| a | b |',
      '|---|---|',
      'Use `orders` next.',
    ].join('\n');
    expect(speakableText(md)).toBe('Revenue grew 12%.\nSales report is up.\nUse orders next.');
  });

  it('is empty for an answer that is only code', () => {
    expect(speakableText('```py\nprint(1)\n```')).toBe('');
  });
});

describe('pieces', () => {
  it('cuts at sentence ends and never splits a word', () => {
    const text = 'One two three. Four five six! Seven eight nine?';
    const out = pieces(text, 20);
    expect(out.join(' ').replace(/\s+/g, ' ')).toBe(text);
    out.forEach((p) => expect(p.length).toBeLessThanOrEqual(20));
  });

  it('cuts a very long sentence at spaces', () => {
    const text = Array.from({ length: 60 }, (_, i) => `word${i}`).join(' ');
    const out = pieces(text, 50);
    expect(out.every((p) => p.length <= 50)).toBe(true);
    expect(out.join(' ')).toBe(text);
  });

  it('knows the Khmer full stop', () => {
    expect(pieces('សួស្តី។ អរគុណ។', 8)).toEqual(['សួស្តី។', 'អរគុណ។']);
  });
});

describe('speechLang', () => {
  it('maps the UI language to a speech tag', () => {
    expect(speechLang('km')).toBe('km-KH');
    expect(speechLang('zh')).toBe('zh-CN');
    expect(speechLang('pt-BR')).toBe('pt-BR');
  });
});

type Utter = { text: string; lang: string; voice?: unknown; onend?: () => void; onerror?: (e: { error: string }) => void };

describe('speak', () => {
  let spoken: Utter[];
  beforeEach(() => {
    __resetSpeech();
    fetchApiBlob.mockReset();
    spoken = [];
    vi.stubGlobal('SpeechSynthesisUtterance', function (this: Utter, text: string) { this.text = text; });
    vi.stubGlobal('speechSynthesis', {
      getVoices: () => [{ lang: 'en-US', default: true, localService: true }],
      speak: (u: Utter) => { spoken.push(u); queueMicrotask(() => u.onend?.()); },
      cancel: vi.fn(),
    });
    // The real window object is what speech.ts reads.
    (window as unknown as { speechSynthesis: unknown }).speechSynthesis = (globalThis as unknown as { speechSynthesis: unknown }).speechSynthesis;
  });
  afterEach(() => {
    stopSpeaking();
    vi.unstubAllGlobals();
  });

  it("falls back to the browser when the install has no speech service, and doesn't ask again", async () => {
    fetchApiBlob.mockRejectedValue(Object.assign(new Error('off'), { status: 503 }));
    expect(await speak('a', 'Hello **there**.', { lang: 'en-US' })).toBe('done');
    expect(spoken.map((u) => u.text)).toEqual(['Hello there.']);
    expect(fetchApiBlob).toHaveBeenCalledTimes(1);
    await speak('b', 'Again.', { lang: 'en-US' });
    expect(fetchApiBlob).toHaveBeenCalledTimes(1);
  });

  it("never calls the server for a published assistant's visitors", async () => {
    expect(await speak('a', 'Hi.', { lang: 'en-US', server: false })).toBe('done');
    expect(fetchApiBlob).not.toHaveBeenCalled();
    expect(spoken).toHaveLength(1);
  });

  it('says so when there is nothing to read', async () => {
    expect(await speak('a', '```\ncode\n```', { lang: 'en-US' })).toBe('unavailable');
  });

  it('a newer answer stops the one before', async () => {
    let release: (b: Blob) => void = () => undefined;
    fetchApiBlob.mockReturnValueOnce(new Promise((r) => { release = (b) => r({ blob: b }); }));
    const first = speak('a', 'First.', { lang: 'en-US' });
    fetchApiBlob.mockRejectedValue(Object.assign(new Error('off'), { status: 503 }));
    const second = speak('b', 'Second.', { lang: 'en-US', server: false });
    release(new Blob(['x']));
    expect(await first).toBe('stopped');
    expect(await second).toBe('done');
  });
});

describe('textLanguage', () => {
  it('reads the language from the script, so the browser picks a voice that can say it', async () => {
    const { textLanguage } = await import('../speech');
    expect(textLanguage('ការលក់សរុបខែនេះគឺ ១២,៤០០ ដុល្លារ')).toBe('km-KH');
    expect(textLanguage('ยอดขายเดือนนี้')).toBe('th-TH');
    expect(textLanguage('Total sales were 12,400 dollars.')).toBeNull();
    expect(textLanguage('Sales at Angkor Mart reached $12,400 this month, សួស្តី')).toBeNull(); // mostly English
  });
});

describe('sounding like a person', () => {
  it('pauses at the end of list lines and headings', () => {
    expect(speakableText('# Revenue\n- North up 12%\n- South flat')).toBe('Revenue.\nNorth up 12%.\nSouth flat.');
  });
  it('says short forms and ranges in words, in English only', () => {
    expect(spokenForms('Sales YoY rose 10-20% to $1.2M vs. 2023–2024', 'en-US')).toBe(
      'Sales year over year rose 10 to 20% to $1.2 million versus 2023 to 2024',
    );
    expect(spokenForms('Ventes 10-20%', 'fr-FR')).toBe('Ventes 10-20%');
  });
  it('starts with a short first piece, then large ones', () => {
    const long = `${'One short opening sentence. '}${'More words follow here. '.repeat(40)}`;
    const parts = firstShort(long);
    expect(parts[0].length).toBeLessThanOrEqual(180);
    expect(parts.length).toBe(2);
    expect(firstShort('Just this.')).toEqual(['Just this.']);
  });
  it('picks the natural-sounding voice over the robotic default', () => {
    const v = (name: string, extra: Partial<SpeechSynthesisVoice> = {}) =>
      ({ name, lang: 'en-US', default: false, localService: true, voiceURI: name, ...extra }) as SpeechSynthesisVoice;
    const voices = [v('eSpeak English', { default: true }), v('Microsoft Aria Online (Natural)', { localService: false }), v('Alex')];
    expect(voiceFor('en-US', voices)?.name).toBe('Microsoft Aria Online (Natural)');
  });
});
