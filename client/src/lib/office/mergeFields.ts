import type { JSONContent } from '@tiptap/react';
import type { FieldAttrs } from '@/lib/docs/smartField';
import type { PresentationBody } from '@/lib/slides/model';
import { appLocale } from '@/lib/i18n/appLocale';
/** Filling one document or deck from a list: each row of a table becomes its own copy. */
export interface Table {
  columns: string[];
  rows: string[][];
}

export const MAX_ROWS = 200;

/** A pasted range (tabs, as Sheets and Excel copy it) or a CSV file, with its header row. */
export function readTable(text: string): Table {
  const clean = text.replace(/^﻿/, '').replace(/\r\n?/g, '\n').replace(/\n+$/, '');
  if (!clean.trim()) return { columns: [], rows: [] };
  const first = clean.split('\n', 1)[0] ?? '';
  const sep = first.includes('\t') ? '\t' : (first.match(/;/g)?.length ?? 0) > (first.match(/,/g)?.length ?? 0) ? ';' : ',';
  const out: string[][] = [[]];
  let cell = '';
  let quoted = false;
  for (let i = 0; i < clean.length; i += 1) {
    const c = clean[i]!;
    if (quoted) {
      if (c === '"' && clean[i + 1] === '"') {
        cell += '"';
        i += 1;
      } else if (c === '"') quoted = false;
      else cell += c;
    } else if (c === '"' && cell === '') quoted = true;
    else if (c === sep || c === '\n') {
      out[out.length - 1]!.push(cell.trim());
      cell = '';
      if (c === '\n') out.push([]);
    } else cell += c;
  }
  out[out.length - 1]!.push(cell.trim());
  const [columns = [], ...rows] = out;
  return { columns: columns.map((c, i) => c || `Column ${i + 1}`), rows: rows.filter((r) => r.some(Boolean)).slice(0, MAX_ROWS) };
}

const simple = (s: string) => s.toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');

/** Which column fills which variable: the same name first, then the closest. */
export function matchColumns(variables: string[], columns: string[]): Record<string, number> {
  const out: Record<string, number> = {};
  for (const v of variables) {
    const exact = columns.findIndex((c) => simple(c) === simple(v));
    out[v] = exact >= 0 ? exact : columns.findIndex((c) => simple(c) && simple(v) && (simple(c).includes(simple(v)) || simple(v).includes(simple(c))));
  }
  return out;
}

export function valuesOf(row: string[], match: Record<string, number>): Record<string, string> {
  return Object.fromEntries(Object.entries(match).filter(([, i]) => i >= 0).map(([v, i]) => [v, row[i] ?? '']));
}

/** "Contract for {Client}" with a row's values. */
export const nameFor = (pattern: string, values: Record<string, string>, n: number): string =>
  (pattern.replace(/\{([^{}]+)\}/g, (_, v: string) => values[v.trim()] ?? '').trim() || `Copy ${n}`).slice(0, 200);

export function docVariables(node: JSONContent | undefined, into = new Set<string>()): string[] {
  if (node?.type === 'smartField' && node.attrs?.kind === 'variable' && node.attrs.label) into.add(String(node.attrs.label));
  node?.content?.forEach((c) => docVariables(c, into));
  return [...into];
}

/** The document with a row's values in it. Places to sign get their own ids, so copies are signed apart. */
export function fillDoc(node: JSONContent, values: Record<string, string>, newId: () => string): JSONContent {
  if (node.type === 'smartField') {
    const a = node.attrs as FieldAttrs;
    if (a.kind === 'variable' && a.label in values) return { ...node, attrs: { ...a, value: values[a.label] } };
    if (a.kind === 'signature') return { ...node, attrs: { ...a, id: newId() } };
  }
  return node.content ? { ...node, content: node.content.map((c) => fillDoc(c, values, newId)) } : node;
}

// ── Slides: {{Name}} in any text ─────────────────────────────────────────────

const TOKEN = /\{\{\s*([^{}]{1,80}?)\s*\}\}/g;
export const DECK_WORDS = ['date', 'slide', 'slides'];

export function deckVariables(body: Pick<PresentationBody, 'slides'>): string[] {
  const out = new Set<string>();
  for (const s of body.slides) for (const e of s.elements) for (const m of e.text.matchAll(TOKEN)) if (!DECK_WORDS.includes(m[1]!.toLowerCase())) out.add(m[1]!);
  return [...out];
}

/** Text as it shows: values in their places; one not given yet stays as it is written. */
export function showText(text: string, values: Record<string, string> | undefined, at?: { slide: number; slides: number }): string {
  if (!text.includes('{{')) return text;
  return text.replace(TOKEN, (all, name: string) => {
    const key = name.toLowerCase();
    if (key === 'date') return new Date().toLocaleDateString(appLocale(), { year: 'numeric', month: 'long', day: 'numeric' });
    if (key === 'slide' && at) return String(at.slide);
    if (key === 'slides' && at) return String(at.slides);
    return values?.[name] || all;
  });
}

/** The deck as people see it, every field with its value (presenting, exports, view links). */
export function shownDeck<B extends PresentationBody>(body: B): B {
  if (!body.slides.some((s) => s.elements.some((e) => e.text.includes('{{')))) return body;
  return {
    ...body,
    slides: body.slides.map((s, i) => ({
      ...s,
      elements: s.elements.map((e) => (e.text.includes('{{') ? { ...e, text: showText(e.text, body.variables, { slide: i + 1, slides: body.slides.length }) } : e)),
    })),
  };
}

export function fillDeck(body: PresentationBody, values: Record<string, string>): PresentationBody {
  return { ...body, variables: { ...body.variables, ...values } };
}
