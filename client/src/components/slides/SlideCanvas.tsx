'use client';

import { useEffect, useLayoutEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react';
import {
  SLIDE_HEIGHT,
  SLIDE_WIDTH,
  clampBox,
  connectorEnds,
  resizeBox,
  snapMove,
  type Handle,
  type Slide,
  type SlideElement,
  type Theme,
} from '@/lib/slides/model';
import { SlideFooterLayer } from '@/components/slides/SlideFooterLayer';
import type { FooterContent } from '@/lib/slides/footer';
import { cn } from '@/lib/ui/utils';
import { textBoxStyle } from '@/lib/slides/textStyle';
import type { TextStyle } from '@/lib/slides/model';
import { filterSlash, SlideSlashMenu, type SlashItem } from './SlideMenus';
import { ElementView } from './SlideView';
import { useUiText } from '@/lib/i18n/uiText';

type Box = Pick<SlideElement, 'x' | 'y' | 'w' | 'h'>;

interface Gesture {
  id: string;
  mode: 'move' | Handle;
  startX: number;
  startY: number;
  box: Box;
  /** Moving several: where each started. */
  boxes: Map<string, Box>;
  moved: boolean;
}

const HANDLES: Handle[] = ['nw', 'n', 'ne', 'e', 'se', 's', 'sw', 'w'];
const HANDLE_POS: Record<Handle, string> = {
  nw: 'left-0 top-0 cursor-nwse-resize',
  n: 'left-1/2 top-0 cursor-ns-resize',
  ne: 'left-full top-0 cursor-nesw-resize',
  e: 'left-full top-1/2 cursor-ew-resize',
  se: 'left-full top-full cursor-nwse-resize',
  s: 'left-1/2 top-full cursor-ns-resize',
  sw: 'left-0 top-full cursor-nesw-resize',
  w: 'left-0 top-1/2 cursor-ew-resize',
};

/**
 * The slide being edited, scaled to fit. Click selects, drag moves (snapping to the slide's edges and centre and
 * to other elements), handles resize (corners keep a picture's shape; Shift keeps any shape), double-click or Enter
 * edits text in place. Changes are committed when a gesture ends, so one drag is one undo step.
 */
export function SlideCanvas({
  slide,
  theme,
  selectedIds,
  editingId,
  onSelect,
  onBoxes,
  onStartEdit,
  onEndEdit,
  onTextStyle,
  onElementMenu,
  onKeyDown,
  footer = null,
  footerEditable = false,
  footerEditing = false,
  onFooterEdit,
  onFooterText,
  onFooterImage,
  footerDateOn = false,
  footerNumbersOn = false,
  onFooterDate,
  onFooterNumbers,
}: Readonly<{
  slide: Slide;
  theme: Theme;
  /** The date / footer / slide number row (Header & footer), drawn under the elements. */
  footer?: FooterContent | null;
  /** Editor: the footer words are typed on the slide. */
  footerEditable?: boolean;
  footerEditing?: boolean;
  onFooterEdit?: (editing: boolean) => void;
  onFooterText?: (text: string) => void;
  onFooterImage?: () => void;
  footerDateOn?: boolean;
  footerNumbersOn?: boolean;
  onFooterDate?: () => void;
  onFooterNumbers?: () => void;
  /** The selection (shift / ⌘-click adds or removes; dragging on the slide draws a selection box). */
  selectedIds: string[];
  editingId: string | null;
  /** `toggle`: shift / ⌘-click. */
  onSelect: (ids: string[], toggle?: boolean) => void;
  /** One gesture's result: every element it moved or resized (one undo step). */
  onBoxes: (changes: { id: string; box: Box }[]) => void;
  onStartEdit: (id: string) => void;
  onEndEdit: (id: string, text: string) => void;
  /** A `/` command in the text box (title, list, equation). */
  onTextStyle?: (id: string, patch: Partial<TextStyle>) => void;
  /** Right-click an element. */
  onElementMenu?: (id: string, x: number, y: number) => void;
  onKeyDown: (e: React.KeyboardEvent) => void;
}>) {
  const uiText = useUiText();
  const outerRef = useRef<HTMLDivElement>(null);
  const slideRef = useRef<HTMLDivElement>(null);
  const [scale, setScale] = useState(1);
  const gestureRef = useRef<Gesture | null>(null);
  const [live, setLive] = useState<Map<string, Box> | null>(null);
  const [marquee, setMarquee] = useState<{ x0: number; y0: number; x1: number; y1: number } | null>(null);
  const selected = new Set(selectedIds);
  const [guides, setGuides] = useState<{ v: number[]; h: number[] }>({ v: [], h: [] });

  useLayoutEffect(() => {
    const outer = outerRef.current;
    if (!outer) return;
    const fit = () => {
      const { width, height } = outer.getBoundingClientRect();
      const next = Math.min((width - 48) / SLIDE_WIDTH, (height - 48) / SLIDE_HEIGHT);
      setScale(Math.max(0.1, next));
    };
    fit();
    const observer = new ResizeObserver(fit);
    observer.observe(outer);
    return () => observer.disconnect();
  }, []);

  /** A pointer position on the 960 × 540 canvas. */
  const point = (e: { clientX: number; clientY: number }) => {
    const rect = slideRef.current?.getBoundingClientRect();
    if (!rect) return { x: 0, y: 0 };
    return { x: (e.clientX - rect.left) / scale, y: (e.clientY - rect.top) / scale };
  };

  const begin = (e: ReactPointerEvent, el: SlideElement, mode: Gesture['mode']) => {
    if (e.button !== 0 || editingId === el.id) return;
    e.stopPropagation();
    outerRef.current?.focus({ preventScroll: true });
    if (e.shiftKey || e.metaKey || e.ctrlKey) {
      onSelect([el.id], true);
      return;
    }
    // Pressing an element already in a multiple selection keeps the selection (to drag them all).
    const ids = selected.has(el.id) && mode === 'move' ? selectedIds : [el.id];
    if (!selected.has(el.id) || mode !== 'move') onSelect([el.id]);
    if (el.kind === 'connector') return; // connectors follow the elements they join
    const p = point(e);
    const boxes = new Map<string, Box>();
    for (const x of slide.elements) if (ids.includes(x.id) && x.kind !== 'connector') boxes.set(x.id, { x: x.x, y: x.y, w: x.w, h: x.h });
    gestureRef.current = {
      id: el.id,
      mode,
      startX: p.x,
      startY: p.y,
      box: { x: el.x, y: el.y, w: el.w, h: el.h },
      boxes,
      moved: false,
    };
    (e.target as Element).setPointerCapture(e.pointerId);
  };

  const move = (e: ReactPointerEvent) => {
    const g = gestureRef.current;
    if (!g) return;
    const p = point(e);
    const dx = p.x - g.startX;
    const dy = p.y - g.startY;
    if (!g.moved && Math.hypot(dx, dy) < 2) return;
    g.moved = true;
    const el = slide.elements.find((x) => x.id === g.id);
    if (!el) return;
    if (g.mode === 'move') {
      // The pressed element snaps; the rest of the selection moves by the same amount.
      const box = { ...g.box, x: g.box.x + dx, y: g.box.y + dy };
      const others = slide.elements.filter((x) => !g.boxes.has(x.id) && x.kind !== 'connector');
      const snapped = e.altKey ? { ...box, guides: { v: [], h: [] } } : snapMove(box, others);
      setGuides(snapped.guides);
      const sx = snapped.x - g.box.x;
      const sy = snapped.y - g.box.y;
      const next = new Map<string, Box>();
      g.boxes.forEach((b, id) => next.set(id, clampBox({ ...b, x: b.x + sx, y: b.y + sy })));
      setLive(next);
    } else {
      const keepRatio = e.shiftKey || el.kind === 'image' || el.kind === 'video';
      setLive(new Map([[g.id, resizeBox(g.box, g.mode, dx, el.h === 0 ? 0 : dy, keepRatio)]]));
    }
  };

  const end = () => {
    const g = gestureRef.current;
    gestureRef.current = null;
    setGuides({ v: [], h: [] });
    if (g?.moved && live) onBoxes([...live].map(([id, box]) => ({ id, box })));
    setLive(null);
  };

  // A selection box: drag on the empty slide; everything fully inside is selected.
  const beginMarquee = (e: ReactPointerEvent) => {
    if (e.button !== 0) return;
    const p = point(e);
    setMarquee({ x0: p.x, y0: p.y, x1: p.x, y1: p.y });
    (e.currentTarget as Element).setPointerCapture(e.pointerId);
  };
  const moveMarquee = (e: ReactPointerEvent) => {
    if (!marquee) return;
    const p = point(e);
    setMarquee({ ...marquee, x1: p.x, y1: p.y });
  };
  const endMarquee = (e: ReactPointerEvent) => {
    if (!marquee) return;
    const [l, r] = [Math.min(marquee.x0, marquee.x1), Math.max(marquee.x0, marquee.x1)];
    const [t, b] = [Math.min(marquee.y0, marquee.y1), Math.max(marquee.y0, marquee.y1)];
    setMarquee(null);
    if (r - l < 3 && b - t < 3) {
      if (!(e.shiftKey || e.metaKey || e.ctrlKey)) onSelect([]);
      return;
    }
    const inside = slide.elements.filter((x) => x.x >= l && x.y >= t && x.x + x.w <= r && x.y + x.h <= b).map((x) => x.id);
    onSelect(inside, e.shiftKey || e.metaKey || e.ctrlKey);
  };

  return (
    <div
      ref={outerRef}
      // The canvas takes keyboard focus so Delete, arrows and copy/paste act on the selected element.
      // eslint-disable-next-line jsx-a11y/no-noninteractive-tabindex
      tabIndex={0}
      role="application"
      aria-label={uiText("Slide canvas")}
      data-slide-canvas
      className="relative flex min-h-0 flex-1 items-center justify-center overflow-hidden bg-muted/60 outline-none"
      onPointerDown={(e) => {
        if (e.target === e.currentTarget) onSelect([]);
      }}
      onKeyDown={onKeyDown}
    >
      <div
        className="relative shadow-md"
        style={{ width: SLIDE_WIDTH * scale, height: SLIDE_HEIGHT * scale }}
        onPointerMove={move}
        onPointerUp={end}
        onPointerCancel={end}
      >
        <div
          ref={slideRef}
          className="absolute top-0 left-0 origin-top-left"
          onPointerDown={(e) => {
            if (e.target === e.currentTarget || (e.target as HTMLElement).dataset.footer !== undefined) {
              e.stopPropagation();
              beginMarquee(e);
            }
          }}
          onDoubleClick={(e) => {
            if (!footerEditable || footer || footerEditing) return;
            const y = point(e).y;
            if (y >= SLIDE_HEIGHT - 48) onFooterEdit?.(true);
          }}
          onPointerMove={moveMarquee}
          onPointerUp={endMarquee}
          style={{
            width: SLIDE_WIDTH,
            height: SLIDE_HEIGHT,
            transform: `scale(${scale})`,
            background: slide.background ?? theme.background,
          }}
        >
          {(footer || footerEditing) && (
            <SlideFooterLayer
              content={footer ?? { date: null, text: null, number: null, image: null }}
              theme={theme}
              editable={footerEditable}
              editing={footerEditing}
              onStartEdit={() => onFooterEdit?.(true)}
              onStopEdit={() => onFooterEdit?.(false)}
              onText={onFooterText}
              onPickImage={onFooterImage}
              dateOn={footerDateOn}
              numbersOn={footerNumbersOn}
              onToggleDate={onFooterDate}
              onToggleNumbers={onFooterNumbers}
            />
          )}
          {slide.elements.map((el) => {
            // Connectors follow elements while they are being dragged.
            const liveElements = live ? slide.elements.map((e) => ({ ...e, ...(live.get(e.id) ?? {}) })) : slide.elements;
            let shown = { ...el, ...(live?.get(el.id) ?? {}) };
            if (el.kind === 'connector') {
              // Its click area is where its line runs now.
              const { from, to } = connectorEnds(el, liveElements);
              shown = { ...shown, x: Math.min(from.x, to.x) - 3, y: Math.min(from.y, to.y) - 3, w: Math.abs(to.x - from.x) + 6, h: Math.abs(to.y - from.y) + 6 };
            }
            const isSelected = selected.has(el.id);
            const single = isSelected && selectedIds.length === 1;
            return (
              <div key={el.id}>
                <ElementView el={shown} theme={theme} hints hideText={editingId === el.id} elements={liveElements} live />
                {/* The hit area (and editing box) sits over the drawing. */}
                <div
                  data-element={el.id}
                  aria-label={`${el.kind === 'image' ? 'Picture' : el.kind === 'video' ? 'Video' : el.kind === 'shape' ? 'Shape' : el.kind === 'connector' ? 'Connector' : 'Text box'}${el.text ? `: ${el.text.slice(0, 40)}` : ''}`}
                  aria-selected={isSelected}
                  className={cn(
                    'absolute',
                    editingId === el.id ? 'cursor-text' : 'cursor-move',
                    isSelected ? 'outline outline-2 outline-ring' : 'hover:outline hover:outline-ring/50',
                    el.kind === 'connector' && 'cursor-pointer'
                  )}
                  style={{
                    left: shown.x,
                    top: shown.y,
                    width: shown.w,
                    height: Math.max(shown.h, 6),
                    marginTop: shown.h === 0 ? -3 : 0,
                    transform: el.rotation ? `rotate(${el.rotation}deg)` : undefined,
                    outlineWidth: 2 / scale,
                  }}
                  onPointerDown={(e) => begin(e, el, 'move')}
                  onDoubleClick={(e) => {
                    e.stopPropagation();
                    if (el.kind !== 'image' && el.kind !== 'video' && el.h > 0) onStartEdit(el.id);
                  }}
                  onContextMenu={(e) => {
                    if (!onElementMenu) return;
                    e.preventDefault();
                    e.stopPropagation();
                    onElementMenu(el.id, e.clientX, e.clientY);
                  }}
                >
                  {editingId === el.id && (
                    <TextEditor
                      el={el}
                      theme={theme}
                      onDone={(text) => onEndEdit(el.id, text)}
                      onStyle={(patch) => onTextStyle?.(el.id, patch)}
                    />
                  )}
                  {single &&
                    el.kind !== 'connector' &&
                    editingId !== el.id &&
                    HANDLES.filter((h) => shown.h > 0 || h === 'e' || h === 'w').map((h) => (
                      <span
                        key={h}
                        aria-hidden="true"
                        data-handle={h}
                        className={cn(
                          'absolute -translate-x-1/2 -translate-y-1/2 rounded-sm border border-ring bg-background',
                          HANDLE_POS[h]
                        )}
                        style={{ width: 10 / scale, height: 10 / scale, borderWidth: 1 / scale }}
                        onPointerDown={(e) => begin(e, el, h)}
                      />
                    ))}
                </div>
              </div>
            );
          })}
          {marquee && (
            <div
              className="pointer-events-none absolute border border-ring bg-ring/10"
              style={{
                left: Math.min(marquee.x0, marquee.x1),
                top: Math.min(marquee.y0, marquee.y1),
                width: Math.abs(marquee.x1 - marquee.x0),
                height: Math.abs(marquee.y1 - marquee.y0),
                borderWidth: 1 / scale,
              }}
            />
          )}
          {guides.v.map((x) => (
            <div
              key={`v${x}`}
              className="pointer-events-none absolute top-0 bottom-0 bg-destructive"
              style={{ left: x, width: 1 / scale }}
            />
          ))}
          {guides.h.map((y) => (
            <div
              key={`h${y}`}
              className="pointer-events-none absolute right-0 left-0 bg-destructive"
              style={{ top: y, height: 1 / scale }}
            />
          ))}
        </div>
      </div>
    </div>
  );
}

function caretOffset(root: HTMLElement): number {
  const sel = window.getSelection();
  if (!sel || sel.rangeCount === 0 || !root.contains(sel.focusNode)) return root.innerText.length;
  const range = sel.getRangeAt(0);
  const pre = range.cloneRange();
  pre.selectNodeContents(root);
  pre.setEnd(range.endContainer, range.endOffset);
  return pre.toString().length;
}

/** In-place text editing: plain text only (the text is read back with innerText, never as HTML). */
function TextEditor({
  el,
  theme,
  onDone,
  onStyle,
}: Readonly<{ el: SlideElement; theme: Theme; onDone: (text: string) => void; onStyle: (patch: Partial<TextStyle>) => void }>) {
  const uiText = useUiText();
  const ref = useRef<HTMLDivElement>(null);
  const doneRef = useRef(false);
  const [slash, setSlash] = useState<{ query: string; top: number; left: number; index: number } | null>(null);
  useEffect(() => {
    const node = ref.current;
    if (!node) return;
    node.textContent = el.text;
    node.focus();
    // Caret at the end.
    const range = document.createRange();
    range.selectNodeContents(node);
    range.collapse(false);
    const selection = window.getSelection();
    selection?.removeAllRanges();
    selection?.addRange(range);
    // Only on opening: the text is the editor's own while it is open.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const finish = () => {
    if (doneRef.current) return;
    doneRef.current = true;
    onDone((ref.current?.innerText ?? '').replace(/\n$/, ''));
  };
  const readSlash = () => {
    const node = ref.current;
    if (!node) return;
    const text = node.innerText.replace(/\n$/, '');
    const upto = text.slice(0, caretOffset(node));
    const match = /(?:^|\n)\/([^\s/]*)$/.exec(upto);
    if (!match || filterSlash(match[1] ?? '').length === 0) {
      setSlash(null);
      return;
    }
    const rect = node.getBoundingClientRect();
    setSlash((current) => ({
      query: match[1] ?? '',
      top: rect.bottom + 4,
      left: rect.left,
      index: current && current.query === (match[1] ?? '') ? current.index : 0,
    }));
  };
  const applySlash = (item: SlashItem) => {
    const node = ref.current;
    if (!node) return;
    const text = node.innerText.replace(/\n$/, '');
    const offset = caretOffset(node);
    const upto = text.slice(0, offset);
    const match = /(?:^|\n)\/([^\s/]*)$/.exec(upto);
    if (match) {
      const slashAt = offset - match[1].length - 1;
      node.textContent = text.slice(0, slashAt) + (item.insert ?? '') + text.slice(offset);
    }
    if (item.style) onStyle(item.style);
    setSlash(null);
    node.focus();
  };
  const justify = { top: 'flex-start', middle: 'center', bottom: 'flex-end' }[el.style.valign];
  const slashItems = slash ? filterSlash(slash.query) : [];
  return (
    <div className="absolute inset-0 flex flex-col" style={{ justifyContent: justify }}>
      <div
        ref={ref}
        role="textbox"
        aria-multiline="true"
        aria-label={uiText("Slide text")}
        tabIndex={0}
        contentEditable="plaintext-only"
        suppressContentEditableWarning
        className="max-h-full overflow-hidden break-words whitespace-pre-wrap outline-none"
        style={textBoxStyle(el, theme)}
        onPointerDown={(e) => e.stopPropagation()}
        onInput={readSlash}
        onBlur={() => {
          window.setTimeout(() => {
            if (document.activeElement === ref.current) return;
            setSlash(null);
            finish();
          }, 0);
        }}
        onKeyDown={(e) => {
          e.stopPropagation();
          if (slash && slashItems.length > 0) {
            if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
              e.preventDefault();
              const step = e.key === 'ArrowDown' ? 1 : -1;
              setSlash({ ...slash, index: (slash.index + step + slashItems.length) % slashItems.length });
              return;
            }
            if (e.key === 'Enter') {
              e.preventDefault();
              const item = slashItems[Math.min(slash.index, slashItems.length - 1)];
              if (item) applySlash(item);
              return;
            }
            if (e.key === 'Escape') {
              e.preventDefault();
              setSlash(null);
              return;
            }
          }
          if (e.key === 'Escape') {
            e.preventDefault();
            finish();
          }
        }}
      />
      {slash ? (
        <SlideSlashMenu
          query={slash.query}
          top={slash.top}
          left={slash.left}
          index={slash.index}
          onPick={applySlash}
        />
      ) : null}
    </div>
  );
}
