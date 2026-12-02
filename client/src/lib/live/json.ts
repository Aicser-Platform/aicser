import * as Y from 'yjs';

/**
 * A JSON value kept in a Yjs map, so two people can change different parts of it at once: objects merge by key, lists
 * of things with an `id` merge by thing (and keep an order), the texts named in `textKeys` merge by character, and
 * everything else is one value (the last change wins).
 */
export type Json = string | number | boolean | null | Json[] | { [key: string]: Json };
type Obj = { [key: string]: Json };

const ORDER = '\u0000order';

const isObj = (v: unknown): v is Obj => typeof v === 'object' && v !== null && !Array.isArray(v);
const isList = (v: unknown): v is (Obj & { id: string })[] =>
  Array.isArray(v) && v.length > 0 && v.every((x) => isObj(x) && typeof x.id === 'string' && x.id) && new Set(v.map((x) => (x as Obj).id)).size === v.length;
const same = (a: unknown, b: unknown): boolean => a === b || JSON.stringify(a) === JSON.stringify(b);

export interface LiveJsonOptions {
  /** Keys whose strings merge by character (cell source, slide text, notes). */
  textKeys?: ReadonlySet<string>;
  /** Keys that always hold a list of things with ids, even while it is empty. */
  listKeys?: ReadonlySet<string>;
}

const listAt = (value: unknown, key: string, o: LiveJsonOptions): value is (Obj & { id: string })[] =>
  isList(value) || (Array.isArray(value) && value.length === 0 && Boolean(o.listKeys?.has(key)));

function build(value: Json, key: string, o: LiveJsonOptions): unknown {
  if (typeof value === 'string' && o.textKeys?.has(key)) {
    const text = new Y.Text();
    text.insert(0, value);
    return text;
  }
  if (listAt(value, key, o)) {
    const map = new Y.Map<unknown>();
    const order = new Y.Array<string>();
    order.push(value.map((x) => x.id));
    map.set(ORDER, order);
    for (const x of value) map.set(x.id, build(x, '', o));
    return map;
  }
  if (isObj(value)) {
    const map = new Y.Map<unknown>();
    for (const [k, v] of Object.entries(value)) if (v !== undefined) map.set(k, build(v, k, o));
    return map;
  }
  return value;
}

/** One edit that turns `from` into `to` (what is typed at once). */
export function editText(text: Y.Text, to: string): void {
  const from = text.toString();
  if (from === to) return;
  let start = 0;
  const most = Math.min(from.length, to.length);
  while (start < most && from[start] === to[start]) start += 1;
  let end = 0;
  while (end < most - start && from[from.length - 1 - end] === to[to.length - 1 - end]) end += 1;
  const cut = from.length - start - end;
  if (cut) text.delete(start, cut);
  const added = to.slice(start, to.length - end);
  if (added) text.insert(start, added);
}

function writeList(map: Y.Map<unknown>, value: (Obj & { id: string })[], o: LiveJsonOptions): void {
  const order = map.get(ORDER) as Y.Array<string>;
  const ids = value.map((x) => x.id);
  const had = readOrder(map);
  for (const x of value) writeKey(map, x.id, x, o);
  for (const id of had) if (!ids.includes(id)) map.delete(id);
  const now = order.toArray();
  if (same(now, ids)) return;
  // Only what moved: ids that keep their relative order stay where they are.
  const keep = new Set(longestKept(now.filter((id) => ids.includes(id)), ids));
  for (let i = now.length - 1; i >= 0; i -= 1) if (!keep.has(now[i]!)) order.delete(i, 1);
  ids.forEach((id, i) => {
    if (order.get(i) !== id) order.insert(i, [id]);
  });
}

/** The longest run of `a` that appears in the same order in `b`. */
function longestKept(a: string[], b: string[]): string[] {
  const at = new Map(b.map((id, i) => [id, i]));
  const best: string[][] = [];
  a.forEach((id, i) => {
    let run: string[] = [];
    for (let j = 0; j < i; j += 1) if (at.get(a[j]!)! < at.get(id)! && best[j]!.length > run.length) run = best[j]!;
    best.push([...run, id]);
  });
  return best.reduce((x, y) => (y.length > x.length ? y : x), []);
}

function readOrder(map: Y.Map<unknown>): string[] {
  const order = map.get(ORDER) as Y.Array<string>;
  const seen = new Set<string>();
  return order.toArray().filter((id) => map.has(id) && !seen.has(id) && Boolean(seen.add(id)));
}

function writeKey(map: Y.Map<unknown>, key: string, value: Json, o: LiveJsonOptions): void {
  const held = map.get(key);
  if (held instanceof Y.Text && typeof value === 'string') return editText(held, value);
  if (held instanceof Y.Map) {
    const list = held.has(ORDER);
    if (list && Array.isArray(value) && (value.length === 0 || isList(value))) return writeList(held, value as (Obj & { id: string })[], o);
    if (!list && isObj(value)) return writeObj(held, value, o);
  }
  if (held !== undefined && !(held instanceof Y.AbstractType) && same(held, value)) return;
  map.set(key, build(value, key, o));
}

function writeObj(map: Y.Map<unknown>, value: Obj, o: LiveJsonOptions): void {
  for (const [k, v] of Object.entries(value)) if (v !== undefined) writeKey(map, k, v, o);
  for (const k of [...map.keys()]) if (!(k in value) || value[k] === undefined) map.delete(k);
}

/** Make the map hold `value`, changing only what differs. Call inside a transaction. */
export function writeJson(map: Y.Map<unknown>, value: Obj, options: LiveJsonOptions = {}): void {
  writeObj(map, value, options);
}

function read(value: unknown): Json {
  if (value instanceof Y.Text) return value.toString();
  if (value instanceof Y.Map) {
    if (value.has(ORDER)) return readOrder(value).map((id) => read(value.get(id)));
    const out: Obj = {};
    value.forEach((v, k) => {
      out[k] = read(v);
    });
    return out;
  }
  return value as Json;
}

export const readJson = (map: Y.Map<unknown>): Obj => read(map) as Obj;

/** The parts of `next` equal to `prev` are `prev`'s own objects, so React re-renders only what changed. */
export function reuse<T>(prev: T, next: T): T {
  if (prev === next || typeof prev !== 'object' || typeof next !== 'object' || prev === null || next === null) {
    return prev === next ? prev : next;
  }
  if (Array.isArray(prev) !== Array.isArray(next)) return next;
  if (Array.isArray(prev) && Array.isArray(next)) {
    const byId = new Map(prev.filter((x) => isObj(x) && 'id' in x).map((x) => [(x as Obj).id, x]));
    const out = next.map((x, i) => reuse(isObj(x) && byId.has((x as Obj).id) ? byId.get((x as Obj).id) : prev[i], x));
    return (out.length === prev.length && out.every((x, i) => x === prev[i]) ? prev : out) as T;
  }
  const a = prev as Record<string, unknown>;
  const b = next as Record<string, unknown>;
  const out: Record<string, unknown> = {};
  for (const k of Object.keys(b)) out[k] = reuse(a[k], b[k]);
  const keys = Object.keys(out);
  return (keys.length === Object.keys(a).length && keys.every((k) => out[k] === a[k]) ? prev : out) as T;
}

/**
 * `mine` with the changes from `base` to `theirs` made to it too (three-way): what Aicser changed in the saved file,
 * on top of what was typed since. Where both changed the same value, theirs wins.
 */
export function rebase(base: Json | undefined, theirs: Json | undefined, mine: Json | undefined): Json | undefined {
  if (same(base, theirs)) return mine;
  if (same(base, mine)) return theirs;
  if (isObj(base) && isObj(theirs) && isObj(mine)) {
    const out: Obj = { ...mine };
    for (const k of new Set([...Object.keys(base), ...Object.keys(theirs)])) {
      const v = rebase(base[k], theirs[k], mine[k]);
      if (v === undefined) delete out[k];
      else out[k] = v;
    }
    return out;
  }
  if (isList(base) && isList(theirs) && isList(mine)) {
    const b = new Map(base.map((x) => [x.id, x]));
    const m = new Map(mine.map((x) => [x.id, x]));
    const t = new Set(theirs.map((x) => x.id));
    const out = theirs.filter((x) => m.has(x.id) || !b.has(x.id)).map((x) => (m.has(x.id) ? (rebase(b.get(x.id), x, m.get(x.id)) as Obj) : x));
    mine.forEach((x, i) => {
      if (t.has(x.id) || b.has(x.id)) return; // theirs, or removed by them
      const before = mine.slice(0, i).reverse().find((y) => out.some((z) => z.id === y.id));
      out.splice(before ? out.findIndex((z) => z.id === before.id) + 1 : 0, 0, x);
    });
    return out;
  }
  if (Array.isArray(base) && Array.isArray(theirs) && Array.isArray(mine)) return rebaseBlocks(base, theirs, mine);
  return theirs;
}

/** Lists without ids (a document's blocks): apart, both changes are kept; on the same stretch, theirs. */
function rebaseBlocks(base: Json[], theirs: Json[], mine: Json[]): Json[] {
  const span = (a: Json[], b: Json[]) => {
    let start = 0;
    while (start < a.length && start < b.length && same(a[start], b[start])) start += 1;
    let end = 0;
    while (end < a.length - start && end < b.length - start && same(a[a.length - 1 - end], b[b.length - 1 - end])) end += 1;
    return { from: start, to: a.length - end, put: b.slice(start, b.length - end) };
  };
  const t = span(base, theirs);
  const m = span(base, mine);
  if (t.to <= m.from) return [...base.slice(0, t.from), ...t.put, ...base.slice(t.to, m.from), ...m.put, ...base.slice(m.to)];
  if (m.to <= t.from) return [...base.slice(0, m.from), ...m.put, ...base.slice(m.to, t.from), ...t.put, ...base.slice(t.to)];
  return theirs;
}
