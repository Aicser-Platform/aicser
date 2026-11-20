'use client';

import { AicserAvatar } from '@/components/ui/AicserAvatar';

import { useRouter } from 'next/navigation';
import {
  AlignCenter,
  AlignLeft,
  AlignRight,
  AlignVerticalJustifyCenter,
  AlignVerticalJustifyEnd,
  AlignVerticalJustifyStart,
  ArrowDown,
  ArrowUp,
  BringToFront,
  Bold,
  Copy,
  Download,
  ImagePlus,
  Italic,
  List,
  Loader2,
  NotebookText,
  PaintBucket,
  Palette,
  Pen,
  Play,
  Plus,
  Redo2,
  SendToBack,
  Shapes,
  Trash2,
  Type,
  Underline,
  Undo2,
  } from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';
import { toast } from 'sonner';
import { EditorHeader } from '@/components/office/EditorHeader';
import { FontPicker, FontSizePicker } from '@/components/office/FontPicker';
import { ColorPicker, ToolButton, ToolSeparator } from '@/components/office/Toolbar';
import { Button } from '@/components/aicser-ui/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/aicser-ui/dropdown-menu';
import { Input } from '@/components/aicser-ui/input';
import { Textarea } from '@/components/aicser-ui/textarea';
import { useOfficeFile, type OfficeSaveState } from '@/hooks/useOfficeFile';
import { downloadFile, pickImages } from '@/lib/office/files';
import { commit, redo, startHistory, undo, type History } from '@/lib/slides/history';
import {
  LAYOUTS,
  LAYOUT_LABELS,
  SHAPE_LABELS,
  SLIDE_HEIGHT,
  SLIDE_WIDTH,
  THEMES,
  TextStyleSchema,
  copyElements,
  cloneSlide,
  newId,
  withGroups,
  elementFont,
  newSlide,
  presentationStore,
  slideTitle,
  textElement,
  themeById,
  themeOf,
  BRAND_THEME_ID,
  type LayoutKind,
  type PresentationBody,
  type ShapeKind,
  type Slide,
  type SlideElement,
  type SlideFooter,
  type TextStyle,
} from '@/lib/slides/model';
import { slideFooter } from '@/lib/slides/footer';
import { SHAPE_DEFS, SHAPE_GROUPS, SHAPE_KINDS } from '@/lib/slides/shapes';
import { SlideTools } from './SlideTools';
import { SurfaceAgentPanel } from '@/components/agent-panel/SurfaceAgentPanel';
import { loadBrandTheme } from '@/lib/slides/brand';
import { firstChange, flashChanged } from '@/lib/office/followChange';
import { isEnterpriseEdition } from '@/utils/appPaths';
import { presentationToPptx } from '@/lib/slides/toPptx';
import { cn } from '@/lib/ui/utils';
import { PresentMode } from './PresentMode';
import { SlideFooterDialog } from './SlideFooterDialog';
import { SlideCanvas } from './SlideCanvas';
import { SlideView } from './SlideView';

const message = (error: unknown) => (error instanceof Error ? error.message : String(error));
const FONT_SIZES = [10, 12, 14, 16, 18, 20, 24, 28, 32, 36, 40, 44, 54, 60, 72, 96];

/** The Slides editor: thumbnails, the slide canvas, toolbar, speaker notes, present full screen, .pptx export. */
export function PresentationEditor({ presentationId }: Readonly<{ presentationId: string }>) {
  const item = useOfficeFile(presentationStore, presentationId);
  const router = useRouter();
  if (item.state.status === 'loading') {
    return (
      <p className="flex items-center gap-2 p-6 text-sm text-muted-foreground" role="status">
        <Loader2 className="size-4 animate-spin" aria-hidden="true" /> Opening presentation…
      </p>
    );
  }
  if (item.state.status === 'error') {
    return (
      <div role="alert" className="flex flex-col items-start gap-2 p-6 text-sm">
        The presentation could not be opened: {item.state.error.message}
        <div className="flex gap-2">
          <Button variant="outline" size="sm" onClick={item.reload}>
            Retry
          </Button>
          <Button variant="ghost" size="sm" onClick={() => router.push('/slides')}>
            Back to Slides
          </Button>
        </div>
      </div>
    );
  }
  return (
    <LoadedEditor
      presentationId={presentationId}
      title={item.state.title}
      initial={item.state.body}
      saveState={item.saveState}
      role={item.state.summary.role}
      onRename={item.rename}
      onChange={item.setBody}
      onFlush={item.flush}
      onReload={item.reload}
      onRefresh={item.refresh}
    />
  );
}

function LoadedEditor({
  presentationId,
  title,
  initial,
  saveState,
  role,
  onRename,
  onChange,
  onFlush,
  onReload,
  onRefresh,
}: Readonly<{
  presentationId: string;
  title: string;
  initial: PresentationBody;
  saveState: OfficeSaveState;
  role: 'owner' | 'edit' | 'view';
  onRename: (title: string) => void;
  onChange: (body: PresentationBody, meta: Record<string, unknown>) => void;
  onFlush: () => Promise<void>;
  onReload: () => void;
  /** The file as saved now (after Aicser changed it), without a loading screen. */
  onRefresh: () => Promise<{ title: string; body: PresentationBody } | null>;
}>) {
  const router = useRouter();
  const [askOpen, setAskOpen] = useState(false);
  // Shared with this person to view: look and present, no changes.
  const readOnly = saveState === 'readonly';
  const [history, setHistory] = useState<History<PresentationBody>>(() =>
    startHistory(initial.slides.length ? initial : { ...initial, slides: [newSlide('title')] })
  );
  const body = history.present;
  const [currentId, setCurrentId] = useState(() => body.slides[0]?.id ?? '');
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const setSelectedId = (id: string | null) => setSelectedIds(id ? [id] : []);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [presenting, setPresenting] = useState<number | null>(null);
  const [exporting, setExporting] = useState(false);
  const [footerOpen, setFooterOpen] = useState(false);
  const clipboardRef = useRef<SlideElement[] | null>(null);
  const historyRef = useRef(history);

  const theme = themeOf(body);
  const index = Math.max(
    0,
    body.slides.findIndex((s) => s.id === currentId)
  );
  const slide = body.slides[index] ?? body.slides[0]!;
  const selectedEls = slide.elements.filter((e) => selectedIds.includes(e.id));
  // Most controls act on one element; arrange, format and delete act on the whole selection.
  const selected = selectedEls.length === 1 ? selectedEls[0]! : null;

  const apply = useCallback(
    (next: History<PresentationBody>) => {
      if (next === historyRef.current || readOnly) return;
      historyRef.current = next;
      setHistory(next);
      onChange(next.present, { slides: next.present.slides.length });
    },
    [onChange, readOnly]
  );

  const update = (fn: (b: PresentationBody) => PresentationBody, merge?: string) =>
    apply(commit(historyRef.current, fn(historyRef.current.present), merge));

  const updateSlide = (id: string, fn: (s: Slide) => Slide, merge?: string) =>
    update((b) => ({ ...b, slides: b.slides.map((s) => (s.id === id ? fn(s) : s)) }), merge);

  const updateElement = (elId: string, patch: Partial<SlideElement>, merge?: string) =>
    updateSlide(
      slide.id,
      (s) => ({ ...s, elements: s.elements.map((e) => (e.id === elId ? { ...e, ...patch } : e)) }),
      merge
    );

  const updateStyle = (patch: Partial<TextStyle>) => {
    if (selected) updateElement(selected.id, { style: { ...selected.style, ...patch } });
  };

  const addElement = (el: SlideElement) => {
    updateSlide(slide.id, (s) => ({ ...s, elements: [...s.elements, el] }));
    setSelectedId(el.id);
  };

  const removeElement = (elId: string) => removeElements([elId]);

  /** Delete elements, and connectors left with nothing at an end. */
  const removeElements = (ids: string[]) => {
    updateSlide(slide.id, (s) => ({
      ...s,
      elements: s.elements.filter(
        (e) => !ids.includes(e.id) && !(e.kind === 'connector' && (ids.includes(e.start?.id ?? '') || ids.includes(e.end?.id ?? '')))
      ),
    }));
    setSelectedIds([]);
    setEditingId(null);
  };

  /** One change to several elements: one undo step. */
  const updateElements = (fn: (e: SlideElement) => SlideElement | null, ids = selectedIds, merge?: string) =>
    updateSlide(slide.id, (s) => ({ ...s, elements: s.elements.map((e) => (ids.includes(e.id) ? (fn(e) ?? e) : e)) }), merge);

  const addElements = (els: SlideElement[]) => {
    updateSlide(slide.id, (s) => ({ ...s, elements: [...s.elements, ...els] }));
    setSelectedIds(els.map((e) => e.id));
  };

  const reorder = (elId: string | string[], where: 'front' | 'back' | 'forward' | 'backward') =>
    updateSlide(slide.id, (s) => {
      const ids = Array.isArray(elId) ? elId : [elId];
      const moving = s.elements.filter((e) => ids.includes(e.id));
      if (!moving.length) return s;
      const rest = s.elements.filter((e) => !ids.includes(e.id));
      const first = s.elements.findIndex((e) => ids.includes(e.id));
      const at = { front: rest.length, back: 0, forward: Math.min(rest.length, first + 1), backward: Math.max(0, first - 1) }[where];
      return { ...s, elements: [...rest.slice(0, at), ...moving, ...rest.slice(at)] };
    });

  const addSlide = (layout: LayoutKind) => {
    const s = newSlide(layout);
    update((b) => {
      const slides = [...b.slides];
      slides.splice(index + 1, 0, s);
      return { ...b, slides };
    });
    setCurrentId(s.id);
    setSelectedId(null);
  };

  const duplicateSlide = () => {
    const copy = cloneSlide(slide);
    update((b) => {
      const slides = [...b.slides];
      slides.splice(index + 1, 0, copy);
      return { ...b, slides };
    });
    setCurrentId(copy.id);
  };

  const deleteSlide = () => {
    if (body.slides.length <= 1) {
      toast.error('A presentation needs at least one slide.');
      return;
    }
    const next = body.slides[index + 1] ?? body.slides[index - 1];
    update((b) => ({ ...b, slides: b.slides.filter((s) => s.id !== slide.id) }));
    if (next) setCurrentId(next.id);
    setSelectedId(null);
  };

  const moveSlide = (from: number, to: number) => {
    if (to < 0 || to >= body.slides.length || from === to) return;
    update((b) => {
      const slides = [...b.slides];
      const [s] = slides.splice(from, 1);
      slides.splice(to, 0, s!);
      return { ...b, slides };
    });
  };

  const insertText = () =>
    addElement(
      textElement({ x: 280, y: 220, w: 400, h: 80, text: '', style: TextStyleSchema.parse({ fontSize: 24 }) })
    );

  const insertShape = (shape: ShapeKind) =>
    addElement({
      ...textElement({ x: 380, y: 190, w: shape === 'line' ? 200 : 200, h: shape === 'line' ? 0 : 160 }),
      kind: 'shape',
      shape,
      fill: shape === 'line' ? null : theme.accent,
      stroke: shape === 'line' ? theme.text : null,
      strokeWidth: shape === 'line' ? 2 : 0,
      style: TextStyleSchema.parse({ fontSize: 18, align: 'center', valign: 'middle', color: '#ffffff' }),
    });

  const insertImage = async () => {
    try {
      const [image] = await pickImages(1);
      if (!image) return;
      const src = image.dataUrl;
      const size = await naturalSize(src);
      const fit = Math.min(1, (SLIDE_WIDTH * 0.6) / size.width, (SLIDE_HEIGHT * 0.6) / size.height);
      const w = size.width * fit;
      const h = size.height * fit;
      addElement({ ...textElement({ x: (SLIDE_WIDTH - w) / 2, y: (SLIDE_HEIGHT - h) / 2, w, h }), kind: 'image', src });
    } catch (error) {
      toast.error(`Couldn't add the picture: ${message(error)}`);
    }
  };

  const paste = () => {
    const els = clipboardRef.current;
    if (!els?.length) return;
    const copies = copyElements(els, 16);
    clipboardRef.current = copies;
    addElements(copies);
  };

  const exportPptx = async () => {
    setExporting(true);
    try {
      const bytes = await presentationToPptx(title, body);
      downloadFile(`${title.trim() || 'Presentation'}.pptx`, bytes, 'pptx');
    } catch (error) {
      toast.error(`Couldn't export the presentation: ${message(error)}`);
    } finally {
      setExporting(false);
    }
  };

  const remove = async () => {
    try {
      await onFlush();
      await presentationStore.remove(presentationId);
      router.push(`/slides?deleted=${encodeURIComponent(presentationId)}`);
    } catch (error) {
      toast.error(message(error));
    }
  };

  const copy = async () => {
    try {
      await onFlush();
      const made = await presentationStore.duplicate(presentationId);
      router.push(`/slides/${encodeURIComponent(made.id)}`);
    } catch (error) {
      toast.error(`Couldn't copy the presentation: ${message(error)}`);
    }
  };

  // Undo / redo / present anywhere in the editor, except while typing in a field.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const typing = target?.closest('input, textarea, select, [contenteditable]:not([contenteditable="false"])');
      const mod = e.metaKey || e.ctrlKey;
      if (e.key === 'F5') {
        e.preventDefault();
        setPresenting(e.shiftKey ? index : 0);
        return;
      }
      if (typing || !mod) return;
      const key = e.key.toLowerCase();
      if (key === 'z' && !e.shiftKey) {
        e.preventDefault();
        apply(undo(historyRef.current));
      } else if ((key === 'z' && e.shiftKey) || key === 'y') {
        e.preventDefault();
        apply(redo(historyRef.current));
      } else if (key === 's') {
        e.preventDefault();
        void onFlush();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [apply, index, onFlush]);

  const onCanvasKey = (e: React.KeyboardEvent) => {
    const mod = e.metaKey || e.ctrlKey;
    const key = e.key;
    if (mod && key.toLowerCase() === 'a') {
      e.preventDefault();
      setSelectedIds(slide.elements.map((x) => x.id));
      return;
    }
    if (!selectedEls.length) {
      if (mod && key.toLowerCase() === 'v') paste();
      return;
    }
    const nudge = e.shiftKey ? 10 : 1;
    const moves: Record<string, [number, number]> = {
      ArrowLeft: [-nudge, 0],
      ArrowRight: [nudge, 0],
      ArrowUp: [0, -nudge],
      ArrowDown: [0, nudge],
    };
    const move = moves[key];
    if (move) {
      e.preventDefault();
      updateElements((x) => (x.kind === 'connector' ? x : { ...x, x: x.x + move[0], y: x.y + move[1] }), selectedIds, `nudge:${selectedIds.join()}`);
    } else if (key === 'Delete' || key === 'Backspace') {
      e.preventDefault();
      removeElements(selectedIds);
    } else if (selected && (key === 'Enter' || key === 'F2') && selected.kind !== 'image' && selected.kind !== 'connector' && selected.h > 0) {
      e.preventDefault();
      setEditingId(selected.id);
    } else if (key === 'Escape') {
      setSelectedIds([]);
    } else if (mod && key.toLowerCase() === 'g') {
      e.preventDefault();
      if (e.shiftKey) updateElements((x) => ({ ...x, group: null }));
      else if (selectedEls.length > 1) {
        const group = newId();
        updateElements((x) => ({ ...x, group }));
      }
    } else if (mod && key.toLowerCase() === 'd') {
      e.preventDefault();
      addElements(copyElements(selectedEls, 16));
    } else if (mod && key.toLowerCase() === 'c') {
      clipboardRef.current = selectedEls;
    } else if (mod && key.toLowerCase() === 'x') {
      clipboardRef.current = selectedEls;
      removeElements(selectedIds);
    } else if (mod && key.toLowerCase() === 'v') {
      paste();
    }
  };

  const canAsk = isEnterpriseEdition() && !readOnly;
  useEffect(() => {
    if (!canAsk) return undefined;
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'j') {
        e.preventDefault();
        setAskOpen(true);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [canAsk]);
  // Aicser changed the deck: its version becomes one step of this editor's history (Undo takes it back).
  const showSavedVersion = async () => {
    const latest = await onRefresh();
    if (!latest) return;
    const before = historyRef.current.present.slides;
    const next = commit(historyRef.current, latest.body);
    historyRef.current = next;
    setHistory(next);
    // Follow Aicser: go to the first slide it changed.
    const at = firstChange(before, latest.body.slides);
    const target = at >= 0 ? latest.body.slides[at] : latest.body.slides.find((s) => s.id === currentId);
    setCurrentId(target?.id ?? latest.body.slides[0]?.id ?? '');
    if (at >= 0) window.setTimeout(() => flashChanged(document.querySelector('[data-slide-canvas]')), 50);
  };
  const askContext = () => {
    const words = selectedEls.map((e) => e.text).filter(Boolean).join('\n');
    return { where: `slide ${index + 1} of ${body.slides.length}`, ...(words ? { selection: words } : {}) };
  };

  const hasText =
    selected !== null && selected.kind !== 'image' && !(selected.kind === 'shape' && selected.shape === 'line');

  return (
    <div className="flex h-full min-h-0 flex-col bg-background text-foreground">
      <EditorHeader
        fileType="slides"
        noun="presentation"
        listLabel="Slides"
        title={title}
        fileId={presentationId}
        role={role}
        saveState={saveState}
        onBack={() => router.push('/slides')}
        onRename={onRename}
        onReload={onReload}
        onCopy={() => void copy()}
        onDelete={() => void remove()}
        menu={
          <>
            <DropdownMenuItem onSelect={() => setPresenting(index)}>
              <Play /> Present from this slide
            </DropdownMenuItem>
            <DropdownMenuSeparator />
          </>
        }
      >
        {canAsk && (
          <Button size="sm" variant={askOpen ? 'secondary' : 'outline'} aria-pressed={askOpen} title="Ask Aicser (⌘J)" onClick={() => setAskOpen((v) => !v)}>
            <AicserAvatar size={16} /> Ask Aicser
          </Button>
        )}
        <Button size="sm" variant="outline" onClick={() => setFooterOpen(true)}>
          Header &amp; footer
        </Button>
        <Button size="sm" variant="outline" onClick={() => void exportPptx()} disabled={exporting}>
          {exporting ? <Loader2 className="animate-spin" /> : <Download />} Export .pptx
        </Button>
        <Button size="sm" onClick={() => setPresenting(0)}>
          <Play /> Present
        </Button>
      </EditorHeader>

      <div
        className="flex flex-wrap items-center gap-0.5 border-b px-3 py-1"
        role="toolbar"
        aria-label="Slide tools"
        hidden={readOnly}
      >
        <ToolButton label="Undo" onClick={() => apply(undo(historyRef.current))} disabled={!history.past.length}>
          <Undo2 />
        </ToolButton>
        <ToolButton label="Redo" onClick={() => apply(redo(historyRef.current))} disabled={!history.future.length}>
          <Redo2 />
        </ToolButton>
        <ToolSeparator />
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button size="sm" variant="ghost">
              <Plus /> New slide
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="start">
            <DropdownMenuLabel>Layout</DropdownMenuLabel>
            {LAYOUTS.map((layout) => (
              <DropdownMenuItem key={layout} onSelect={() => addSlide(layout)}>
                {LAYOUT_LABELS[layout]}
              </DropdownMenuItem>
            ))}
          </DropdownMenuContent>
        </DropdownMenu>
        <ToolButton label="Text box" onClick={insertText}>
          <Type />
        </ToolButton>
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button size="icon-sm" variant="ghost" aria-label="Shape">
              <Shapes />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="start" className="max-h-[70vh] overflow-y-auto">
            {SHAPE_GROUPS.map((group) => (
              <div key={group} role="group" aria-label={group}>
                <DropdownMenuLabel>{group}</DropdownMenuLabel>
                <div className="grid grid-cols-6 gap-0.5 px-1 pb-1">
                  {SHAPE_KINDS.filter((k) => SHAPE_DEFS[k].group === group).map((shape) => (
                    <DropdownMenuItem key={shape} className="justify-center p-1" aria-label={SHAPE_LABELS[shape]} title={SHAPE_LABELS[shape]} onSelect={() => insertShape(shape)}>
                      <svg viewBox="0 0 24 18" className="size-6" aria-hidden="true">
                        <path d={SHAPE_DEFS[shape].path(22, 16)} transform="translate(1 1)" fill={shape === 'line' ? 'none' : 'currentColor'} fillOpacity={0.15} stroke="currentColor" strokeWidth={1.2} />
                      </svg>
                    </DropdownMenuItem>
                  ))}
                </div>
              </div>
            ))}
          </DropdownMenuContent>
        </DropdownMenu>
        <ToolButton label="Picture" onClick={() => void insertImage()}>
          <ImagePlus />
        </ToolButton>
        <ToolSeparator />
        <FontPicker
          value={selected?.style.fontFamily}
          defaultLabel="Theme font"
          defaultFont={selected ? elementFont(selected, theme) : undefined}
          disabled={!hasText}
          onChange={(name) => updateStyle({ fontFamily: name ?? undefined })}
        />
        <FontSizePicker
          value={hasText ? (selected?.style.fontSize ?? 18) : null}
          sizes={FONT_SIZES}
          min={4}
          max={400}
          disabled={!hasText}
          onChange={(fontSize) => updateStyle({ fontSize })}
        />
        <ToolButton
          label="Bold"
          disabled={!hasText}
          pressed={selected?.style.bold}
          onClick={() => updateStyle({ bold: !selected?.style.bold })}
        >
          <Bold />
        </ToolButton>
        <ToolButton
          label="Italic"
          disabled={!hasText}
          pressed={selected?.style.italic}
          onClick={() => updateStyle({ italic: !selected?.style.italic })}
        >
          <Italic />
        </ToolButton>
        <ToolButton
          label="Underline"
          disabled={!hasText}
          pressed={selected?.style.underline}
          onClick={() => updateStyle({ underline: !selected?.style.underline })}
        >
          <Underline />
        </ToolButton>
        <ColorPicker
          label="Text color"
          icon={<Pen />}
          disabled={!hasText}
          value={selected?.style.color ?? null}
          onPick={(c) => updateStyle({ color: c ?? undefined })}
        />
        <ToolButton
          label="Bullets"
          disabled={!hasText}
          pressed={selected?.style.bullets}
          onClick={() => updateStyle({ bullets: !selected?.style.bullets })}
        >
          <List />
        </ToolButton>
        {(
          [
            ['left', 'Align left', AlignLeft],
            ['center', 'Center', AlignCenter],
            ['right', 'Align right', AlignRight],
          ] as const
        ).map(([align, label, Icon]) => (
          <ToolButton
            key={align}
            label={label}
            disabled={!hasText}
            pressed={hasText && selected.style.align === align}
            onClick={() => updateStyle({ align })}
          >
            <Icon />
          </ToolButton>
        ))}
        {(
          [
            ['top', 'Align top', AlignVerticalJustifyStart],
            ['middle', 'Align middle', AlignVerticalJustifyCenter],
            ['bottom', 'Align bottom', AlignVerticalJustifyEnd],
          ] as const
        ).map(([valign, label, Icon]) => (
          <ToolButton
            key={valign}
            label={label}
            disabled={!hasText}
            pressed={hasText && selected.style.valign === valign}
            onClick={() => updateStyle({ valign })}
          >
            <Icon />
          </ToolButton>
        ))}
        <ToolSeparator />
        <ColorPicker
          label="Fill"
          icon={<PaintBucket />}
          disabled={!selected || selected.kind === 'image' || selected.shape === 'line'}
          value={selected?.fill ?? null}
          onPick={(c) => selected && updateElement(selected.id, { fill: c })}
        />
        <ColorPicker
          label="Outline"
          icon={<Shapes />}
          disabled={!selected}
          value={selected?.stroke ?? null}
          onPick={(c) =>
            selected &&
            updateElement(selected.id, { stroke: c, strokeWidth: c ? Math.max(1, selected.strokeWidth) : 0 })
          }
        />
        <ToolButton label="Bring to front" disabled={!selectedEls.length} onClick={() => reorder(selectedIds, 'front')}>
          <BringToFront />
        </ToolButton>
        <ToolButton label="Send to back" disabled={!selectedEls.length} onClick={() => reorder(selectedIds, 'back')}>
          <SendToBack />
        </ToolButton>
        <SlideTools
          slide={slide}
          selected={selectedEls}
          theme={theme}
          onUpdate={(fn, merge) => updateElements(fn, selectedIds, merge)}
          onSlide={(fn, merge) => updateSlide(slide.id, fn, merge)}
          onAdd={addElements}
        />
        <Input
          aria-label="Rotation (degrees)"
          type="number"
          className="h-7 w-16 px-1.5 text-xs"
          disabled={!selected}
          value={selected ? Math.round(selected.rotation) : ''}
          onChange={(e) =>
            selected &&
            updateElement(selected.id, { rotation: Number(e.target.value) % 360 || 0 }, `rotate:${selected.id}`)
          }
        />
        <ToolButton label="Delete" disabled={!selectedEls.length} onClick={() => removeElements(selectedIds)}>
          <Trash2 />
        </ToolButton>
        <ToolSeparator />
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button size="sm" variant="ghost" aria-label="Presentation theme">
              <Palette /> Theme
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            <DropdownMenuRadioGroup
              value={body.themeId}
              onValueChange={(themeId) => {
                if (themeId === BRAND_THEME_ID) {
                  void loadBrandTheme().then(
                    (brand) => update((b) => ({ ...b, themeId, brand })),
                    (e: unknown) => toast.error(e instanceof Error ? e.message : String(e))
                  );
                } else {
                  update((b) => ({ ...b, themeId }));
                }
              }}
            >
              {isEnterpriseEdition() ? (
                <DropdownMenuRadioItem value={BRAND_THEME_ID}>
                  <span
                    aria-hidden="true"
                    className="mr-1 inline-block size-4 rounded-sm border"
                    style={body.brand ? { background: body.brand.background, boxShadow: `inset -6px 0 0 ${body.brand.accent}` } : undefined}
                  />
                  Your brand
                </DropdownMenuRadioItem>
              ) : null}
              {THEMES.map((t) => (
                <DropdownMenuRadioItem key={t.id} value={t.id}>
                  <span
                    aria-hidden="true"
                    className="mr-1 inline-block size-4 rounded-sm border"
                    style={{ background: t.background, boxShadow: `inset -6px 0 0 ${t.accent}` }}
                  />
                  {t.name}
                </DropdownMenuRadioItem>
              ))}
            </DropdownMenuRadioGroup>
          </DropdownMenuContent>
        </DropdownMenu>
        <ColorPicker
          label="Slide background"
          icon={<PaintBucket />}
          value={slide.background}
          onPick={(c) => updateSlide(slide.id, (s) => ({ ...s, background: c }))}
        />
      </div>

      <div className="flex min-h-0 flex-1">
        <SlideList
          slides={body.slides}
          theme={theme}
          footer={body.footer}
          currentId={slide.id}
          onSelect={(id) => {
            setCurrentId(id);
            setSelectedId(null);
            setEditingId(null);
          }}
          onMove={moveSlide}
          onDuplicate={duplicateSlide}
          onDelete={deleteSlide}
          onAdd={() => addSlide('title-content')}
        />
        <div className="flex min-w-0 flex-1 flex-col">
          <SlideCanvas
            slide={slide}
            theme={theme}
            footer={slideFooter(body.footer, slide, index)}
            selectedIds={selectedIds}
            editingId={editingId}
            onSelect={(ids, toggle) => {
              // Selecting one member of a group selects the group.
              const picked = withGroups(slide.elements, ids);
              setSelectedIds((current) =>
                toggle
                  ? picked.every((id) => current.includes(id))
                    ? current.filter((id) => !picked.includes(id))
                    : [...new Set([...current, ...picked])]
                  : picked
              );
              if (!ids.includes(editingId ?? '')) setEditingId(null);
            }}
            onBoxes={(changes) =>
              updateSlide(slide.id, (s) => ({
                ...s,
                elements: s.elements.map((e) => {
                  const c = changes.find((x) => x.id === e.id);
                  return c ? { ...e, ...c.box } : e;
                }),
              }))
            }
            onStartEdit={setEditingId}
            onEndEdit={(id, text) => {
              setEditingId(null);
              const el = slide.elements.find((e) => e.id === id);
              if (el && el.text !== text) updateElement(id, { text });
            }}
            onKeyDown={onCanvasKey}
          />
          <div className="border-t p-2">
            <p id="notes-hint" className="mb-1 flex items-center gap-1 px-1 text-xs text-muted-foreground">
              <NotebookText className="size-3.5" aria-hidden="true" />
              Speaker notes: what to say on this slide. Not shown on the slide; press S while presenting to see them, or
              R for the phone remote. Saved in .pptx (PowerPoint's Notes).
            </p>
            <Textarea
              aria-label="Speaker notes"
              aria-describedby="notes-hint"
              placeholder="Click to add speaker notes"
              className="h-20 resize-none text-sm"
              value={slide.notes}
              readOnly={readOnly}
              onChange={(e) => updateSlide(slide.id, (s) => ({ ...s, notes: e.target.value }), `notes:${slide.id}`)}
            />
          </div>
        </div>
        {askOpen && canAsk && (
          <div className="w-96 max-w-[45vw] shrink-0">
            <SurfaceAgentPanel
              surface={{ kind: 'slides', id: presentationId, title }}
              getContext={askContext}
              onBeforeRun={onFlush}
              onChanged={showSavedVersion}
              onClose={() => setAskOpen(false)}
              placeholder="Ask about this deck, or ask for a change: new slides from your data, a tighter story, speaker notes, a consistent look. Aicser makes the change; Undo takes it back."
            />
          </div>
        )}
      </div>

      <SlideFooterDialog
        open={footerOpen}
        footer={body.footer}
        readOnly={readOnly}
        onOpenChange={setFooterOpen}
        onChange={(footer, merge) => update((b) => ({ ...b, footer }), merge)}
      />

      {presenting !== null && (
        <PresentMode
          slides={body.slides}
          theme={theme}
          footer={body.footer}
          fileId={presentationId}
          start={presenting}
          onExit={(at) => {
            setPresenting(null);
            const s = body.slides[at];
            if (s) setCurrentId(s.id);
          }}
        />
      )}
    </div>
  );
}

function SlideList({
  slides,
  theme,
  footer,
  currentId,
  onSelect,
  onMove,
  onDuplicate,
  onDelete,
  onAdd,
}: Readonly<{
  slides: Slide[];
  theme: ReturnType<typeof themeById>;
  footer: SlideFooter | undefined;
  currentId: string;
  onSelect: (id: string) => void;
  onMove: (from: number, to: number) => void;
  onDuplicate: () => void;
  onDelete: () => void;
  onAdd: () => void;
}>) {
  const [dragFrom, setDragFrom] = useState<number | null>(null);
  const current = slides.findIndex((s) => s.id === currentId);
  return (
    <aside className="flex w-52 shrink-0 flex-col border-r" aria-label="Slides">
      <ol
        className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto p-3"
        aria-label="Slide thumbnails"
        onKeyDown={(e) => {
          if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
            e.preventDefault();
            const next = slides[current + (e.key === 'ArrowDown' ? 1 : -1)];
            if (!next) return;
            if (e.altKey) onMove(current, current + (e.key === 'ArrowDown' ? 1 : -1));
            else onSelect(next.id);
          } else if (e.key === 'Delete' || e.key === 'Backspace') {
            e.preventDefault();
            onDelete();
          }
        }}
      >
        {slides.map((s, i) => (
          <li
            key={s.id}
            className="flex gap-1.5"
            draggable
            onDragStart={() => setDragFrom(i)}
            onDragOver={(e) => e.preventDefault()}
            onDrop={() => {
              if (dragFrom !== null) onMove(dragFrom, i);
              setDragFrom(null);
            }}
          >
            <span className="w-4 pt-1 text-right text-xs text-muted-foreground">{i + 1}</span>
            <button
              type="button"
              aria-label={`Slide ${i + 1}${slideTitle(s) ? `: ${slideTitle(s)}` : ''}`}
              aria-current={s.id === currentId ? 'true' : undefined}
              className={cn(
                'overflow-hidden rounded-sm border outline-offset-2',
                s.id === currentId ? 'border-ring ring-2 ring-ring' : 'hover:border-ring/60'
              )}
              onClick={() => onSelect(s.id)}
            >
              <SlideView
                slide={s}
                theme={theme}
                scale={160 / SLIDE_WIDTH}
                footer={slideFooter(footer, s, i)}
                className="pointer-events-none"
              />
            </button>
          </li>
        ))}
      </ol>
      <div className="flex items-center justify-center gap-0.5 border-t p-1">
        <ToolButton label="New slide" onClick={onAdd}>
          <Plus />
        </ToolButton>
        <ToolButton label="Duplicate slide" onClick={onDuplicate}>
          <Copy />
        </ToolButton>
        <ToolButton label="Move slide up" disabled={current <= 0} onClick={() => onMove(current, current - 1)}>
          <ArrowUp />
        </ToolButton>
        <ToolButton
          label="Move slide down"
          disabled={current >= slides.length - 1}
          onClick={() => onMove(current, current + 1)}
        >
          <ArrowDown />
        </ToolButton>
        <ToolButton label="Delete slide" disabled={slides.length <= 1} onClick={onDelete}>
          <Trash2 />
        </ToolButton>
      </div>
    </aside>
  );
}

/** A picture's pixel size (falls back to 4:3 when it can't be decoded). */
async function naturalSize(src: string): Promise<{ width: number; height: number }> {
  try {
    const img = new Image();
    img.src = src;
    await img.decode();
    if (img.naturalWidth && img.naturalHeight) return { width: img.naturalWidth, height: img.naturalHeight };
  } catch {
    // Fall through to the default.
  }
  return { width: 400, height: 300 };
}
