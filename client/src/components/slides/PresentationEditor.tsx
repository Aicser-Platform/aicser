'use client';

import { DesignPicker } from '@/components/office/DesignPicker';
import { designSlides } from '@/lib/office/design';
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
  Highlighter,
  ImagePlus,
  Italic,
  LayoutTemplate,
  Link2,
  List,
  ListOrdered,
  Loader2,
  Strikethrough,
  NotebookText,
  PaintBucket,
  Palette,
  PanelTop,
  Pen,
  Play,
  Plus,
  Redo2,
  SendToBack,
  Sigma,
  Shapes,
  Trash2,
  Type,
  Underline,
  Undo2,
  History as HistoryIcon,
  RefreshCw,
  Rows4,
  Table2,
  TableProperties,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useTranslations } from 'next-intl';
import { DESIGN_KEYS, designStarter, dressFromDeck, type DesignKey } from '@/lib/slides/designStarters';
import { fetchApi } from '@/utils/api';
import { toast } from 'sonner';
import { AicserCaret } from '@/components/office/AicserCaret';
import { EditorHeader } from '@/components/office/EditorHeader';
import { FontPicker, FontSizePicker } from '@/components/office/FontPicker';
import { ChartMenu } from '@/components/docs/InsertChartMenu';
import { PresentationViewer } from '@/components/slides/PresentationViewer';
import { DeckFind } from '@/components/slides/DeckFind';
import { DeckValues } from '@/components/slides/DeckValues';
import { SlideChartDialog } from '@/components/slides/SlideChartDialog';
import { TableEditor } from '@/components/slides/TableEditor';
import { FillFromList } from '@/components/office/FillFromList';
import { HistoryPanel } from '@/components/office/HistoryPanel';
import { SymbolMenu } from '@/components/office/SymbolMenu';
import { deckVariables, fillDeck, shownDeck } from '@/lib/office/mergeFields';
import { useProjectStore } from '@/stores/useProjectStore';
import { OfficeTabs } from '@/components/office/OfficeTabs';
import { ColorPicker, ToolButton, ToolGroup } from '@/components/office/Toolbar';
import { Button } from '@/components/aicser-ui/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
} from '@/components/aicser-ui/dropdown-menu';
import { Input } from '@/components/aicser-ui/input';
import { Textarea } from '@/components/aicser-ui/textarea';
import { useOfficeFile, type OfficeSaveState } from '@/hooks/useOfficeFile';
import { downloadFile, pickImages } from '@/lib/office/files';
import { deckIsEmpty, STORY_THEME } from '@/lib/slides/autoFormat';
import { commit, redo, startHistory, undo, type History } from '@/lib/slides/history';
import { SLIDE_TEMPLATES } from '@/lib/slides/templates';
import {
  LAYOUTS,
  LAYOUT_LABELS,
  applyLayout,
  SHAPE_LABELS,
  SLIDE_HEIGHT,
  SLIDE_WIDTH,
  THEMES,
  SlideFooterSchema,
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
  PresentationBodySchema,
  SlideSchema,
} from '@/lib/slides/model';
import { slideFooter } from '@/lib/slides/footer';
import { SHAPE_DEFS, SHAPE_GROUPS, SHAPE_KINDS } from '@/lib/slides/shapes';
import { SlideTools } from './SlideTools';
import { SlideElementMenu } from './SlideMenus';
import { SurfaceAgentPanel } from '@/components/agent-panel/SurfaceAgentPanel';
import { loadBrandTheme } from '@/lib/slides/brand';
import { firstChange, flashChanged } from '@/lib/office/followChange';
import { isEnterpriseEdition } from '@/utils/appPaths';
import { cn } from '@/lib/ui/utils';
import { PresentMode } from './PresentMode';
import { SlideFooterDialog } from './SlideFooterDialog';
import { SlideCanvas } from './SlideCanvas';
import { SlideView } from './SlideView';
import { useLiveRoom } from '@/hooks/useLiveRoom';
import type { LivePeer, LiveRoom } from '@/lib/live/room';
import { LiveValue } from '@/lib/live/value';
import { rebase } from '@/lib/live/json';
import { LivePeers } from '@/components/live/LivePeers';
import { useFriendlyMessage } from '@/utils/friendlyError';

const SLIDE_SYNC = { textKeys: new Set(['text', 'notes']), listKeys: new Set(['slides', 'elements']) };

const message = (error: unknown) => (error instanceof Error ? error.message : String(error));
const FONT_SIZES = [10, 12, 14, 16, 18, 20, 24, 28, 32, 36, 40, 44, 54, 60, 72, 96];

/** The Slides editor: thumbnails, the slide canvas, toolbar, speaker notes, present full screen, .pptx export. */
export function PresentationEditor({ presentationId }: Readonly<{ presentationId: string }>) {
  const te = useTranslations('office_editor');
  const item = useOfficeFile(presentationStore, presentationId);
  const router = useRouter();
  const live = useLiveRoom('presentation', presentationId, item.state.status === 'ready');
  const { reload } = item;
  useEffect(() => {
    if (live.generation > 0) reload(); // the room went on without this tab: start again from the saved file
  }, [live.generation]); // eslint-disable-line react-hooks/exhaustive-deps
  if (item.state.status === 'loading' || (item.state.status === 'ready' && live.status === 'connecting')) {
    return (
      <p className="flex items-center gap-2 p-6 text-sm text-muted-foreground" role="status">
        <Loader2 className="size-4 animate-spin" aria-hidden="true" />{te('opening_presentation')}
      </p>
    );
  }
  if (item.state.status === 'error') {
    return (
      <div role="alert" className="flex flex-col items-start gap-2 p-6 text-sm">
        {te('open_presentation_failed')}
        <div className="flex gap-2">
          <Button variant="outline" size="sm" onClick={item.reload}>
            {te('retry')}
          </Button>
          <Button variant="ghost" size="sm" onClick={() => router.push('/slides')}>
            {te('back_to_slides')}
          </Button>
        </div>
      </div>
    );
  }
  return (
    <LoadedEditor
      key={live.generation}
      room={live.room}
      onSaver={item.setSaver}
      onAdopt={item.adopt}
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
  room,
  onSaver,
  onAdopt,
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
  /** Edited together with whoever else has it open; null alone. */
  room: LiveRoom | null;
  onSaver: (saves: () => boolean) => void;
  onAdopt: (version: number) => void;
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
  const friendlyMessage = useFriendlyMessage();
  const te = useTranslations('office_editor');
  const router = useRouter();
  const [askOpen, setAskOpen] = useState(false);
  const [aicserWorking, setAicserWorking] = useState(false);
  // Shared with this person to view: look and present, no changes.
  const tLive = useTranslations('live');
  const tTabs = useTranslations('office_tabs');
  const tDesigns = useTranslations('slide_designs');
  const readOnly = saveState === 'readonly' || room?.role === 'view';
  // Together: the deck is shared; each slide, element and text merges on its own (lib/live/json).
  const shared = useMemo(
    () => (room ? new LiveValue<PresentationBody>(room, SLIDE_SYNC, initial.slides.length ? initial : { ...initial, slides: [newSlide('title')] }) : null),
    [room] // eslint-disable-line react-hooks/exhaustive-deps
  );
  const [history, setHistory] = useState<History<PresentationBody>>(() =>
    startHistory(shared ? shared.current : initial.slides.length ? initial : { ...initial, slides: [newSlide('title')] })
  );
  const body = history.present;
  const [currentId, setCurrentId] = useState(() => body.slides[0]?.id ?? '');
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const setSelectedId = (id: string | null) => setSelectedIds(id ? [id] : []);
  const [editingId, setEditingText] = useState<string | null>(null);
  const [tableId, setTableId] = useState<string | null>(null);
  const [chart, setChart] = useState<{ chartId: string; replace: string | null } | null>(null);
  const [filling, setFilling] = useState(false);
  const [historyOpen, setHistoryOpen] = useState(false);
  const tFields = useTranslations('docs_fields');
  const tHistory = useTranslations('office_history');
  /** Text is written where it is; a table opens its cells. */
  const setEditingId = (id: string | null) => {
    if (id && slide.elements.find((e) => e.id === id)?.kind === 'table') setTableId(id);
    else setEditingText(id);
  };
  const [presenting, setPresenting] = useState<number | null>(null);
  const [exporting, setExporting] = useState(false);
  const [zoom, setZoom] = useState(1);
  const [footerOpen, setFooterOpen] = useState(false);
  const [footerEditing, setFooterEditing] = useState(false);
  const [elementMenu, setElementMenu] = useState<{ id: string; x: number; y: number } | null>(null);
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
      shared?.set(next.present);
      onChange(next.present, { slides: next.present.slides.length });
    },
    [onChange, readOnly, shared]
  );

  useEffect(() => {
    if (!room || !shared) return undefined;
    let saver = room.saves;
    onSaver(() => room.saves);
    // Others' changes: shown, and folded into this person's undo steps so Undo never takes them back.
    const offRemote = shared.onRemote((next, prev) => {
      const h = historyRef.current;
      const carry = (b: PresentationBody) => rebase(prev as never, next as never, b as never) as unknown as PresentationBody;
      const moved: History<PresentationBody> = { past: h.past.map(carry), present: next, future: h.future.map(carry), lastMerge: null };
      historyRef.current = moved;
      setHistory(moved);
      if (room.saves) onChange(next, { slides: next.slides.length });
    });
    const offPeers = room.onChange(() => {
      if (room.saves && !saver) onChange(historyRef.current.present, { slides: historyRef.current.present.slides.length });
      saver = room.saves;
    });
    const offSaved = room.onSavedElsewhere((saved) => {
      if (saved.session === room.sid) return;
      if (room.peers.some((p) => p.sid === saved.session) || !room.saves) onAdopt(saved.version);
      else void showSavedVersion();
    });
    return () => {
      offRemote();
      offPeers();
      offSaved();
      shared.stop();
      onSaver(() => true);
    };
  }, [room, shared]); // eslint-disable-line react-hooks/exhaustive-deps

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

  const addDesignedSlide = async (design: DesignKey) => {
    try {
      const made = await fetchApi<unknown>('api/office-files/slides/design', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ design, content: designStarter(design, tDesigns), theme_id: body.themeId, brand: body.themeId === BRAND_THEME_ID ? (body.brand ?? null) : null }),
      });
      const parsed = SlideSchema.safeParse(made);
      if (!parsed.success) throw parsed.error;
      const s = dressFromDeck(parsed.data, body);
      update((b) => {
        const slides = [...b.slides];
        slides.splice(index + 1, 0, s);
        return { ...b, slides };
      });
      setCurrentId(s.id);
      setSelectedId(null);
    } catch {
      toast.error(tDesigns('failed'));
    }
  };

  const redesignSlide = async (design: DesignKey) => {
    try {
      const made = await fetchApi<unknown>('api/office-files/slides/design', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ design, slide, theme_id: body.themeId, brand: body.themeId === BRAND_THEME_ID ? (body.brand ?? null) : null }),
      });
      const parsed = SlideSchema.safeParse(made);
      if (!parsed.success) throw parsed.error;
      const next = dressFromDeck({ ...parsed.data, id: slide.id }, body);
      updateSlide(slide.id, () => next);
      setSelectedId(null);
    } catch {
      toast.error(tDesigns('failed'));
    }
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
      toast.error(te('need_one_slide'));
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

  const insertTable = () =>
    addElement({
      ...textElement({ x: 130, y: 150, w: 700, h: 200, text: '\t\t\n\t\t\n\t\t', style: TextStyleSchema.parse({ fontSize: 16 }) }),
      kind: 'table',
      header: true,
    });

  /** Into the selected text, or a new text box. */
  const insertWords = (words: string) => {
    if (selected && (selected.kind === 'text' || selected.kind === 'shape')) updateElement(selected.id, { text: `${selected.text}${words}` });
    else addElement(textElement({ x: 280, y: 220, w: 400, h: 80, text: words, style: TextStyleSchema.parse({ fontSize: 24 }) }));
  };

  const insertEquation = () =>
    addElement(
      textElement({
        x: 180,
        y: 220,
        w: 600,
        h: 90,
        text: '$$E = mc^2$$',
        style: TextStyleSchema.parse({ fontSize: 28, align: 'center', valign: 'middle' }),
      })
    );

  const fillShape = async (id: string) => {
    try {
      const [image] = await pickImages(1);
      if (!image) return;
      updateElement(id, { src: image.dataUrl, pictureFit: 'cover' });
    } catch (error) {
      toast.error(te('add_picture_failed'));
    }
  };

  const insertImage = async () => {
    try {
      const [image] = await pickImages(1);
      if (!image) return;
      const src = image.dataUrl;
      const size = await naturalSize(src);
      const fit = Math.min(1, (SLIDE_WIDTH * 0.6) / size.width, (SLIDE_HEIGHT * 0.6) / size.height);
      const w = size.width * fit;
      const h = size.height * fit;
      addElement({
        ...textElement({ x: (SLIDE_WIDTH - w) / 2, y: (SLIDE_HEIGHT - h) / 2, w, h }),
        kind: 'image',
        src,
        pictureFit: 'contain',
      });
    } catch (error) {
      toast.error(te('add_picture_failed'));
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
      const { presentationToPptx } = await import('@/lib/slides/toPptx');
      const bytes = await presentationToPptx(title, body);
      downloadFile(`${title.trim() || 'Presentation'}.pptx`, bytes, 'pptx');
    } catch (error) {
      toast.error(te('export_presentation_failed'));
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
      toast.error(friendlyMessage(error));
    }
  };

  const copy = async () => {
    try {
      await onFlush();
      const made = await presentationStore.duplicate(presentationId);
      router.push(`/slides/${encodeURIComponent(made.id)}`);
    } catch (error) {
      toast.error(te('copy_presentation_failed'));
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
  // Which slide this person is on, for the faces in the header.
  useEffect(() => {
    room?.awareness.setLocalStateField('slide', currentId);
  }, [room, currentId]);
  const slideOf = (peer: LivePeer) => {
    const at = peer.client_id != null ? (room?.awareness.getStates().get(peer.client_id) as { slide?: string } | undefined)?.slide : undefined;
    const n = body.slides.findIndex((x) => x.id === at);
    return n >= 0 ? n : null;
  };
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
    shared?.set(latest.body);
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
  const caretOf = useCallback(
    () => document.querySelector('[data-slide-canvas] .ai-just-changed, [data-slide-canvas]'),
    []
  );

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
        presence={<LivePeers room={room} where={(p) => { const n = slideOf(p); return n == null ? null : tLive('on_slide', { n: n + 1 }); }} onFollow={(p) => { const n = slideOf(p); if (n != null) setCurrentId(body.slides[n]!.id); }} />}
        menu={
          <DropdownMenuGroup>
            <DropdownMenuLabel>{te('present')}</DropdownMenuLabel>
            <DropdownMenuItem onSelect={() => setPresenting(index)}>
              <Play />{te('present_from_this_slide')}
            </DropdownMenuItem>
            <DropdownMenuSeparator />
          </DropdownMenuGroup>
        }
      >
        {canAsk && (
          <Button size="icon-sm" variant={askOpen ? 'secondary' : 'outline'} aria-pressed={askOpen} aria-label={te('ask_aicser')} title={te('ask_aicser_j')} onClick={() => setAskOpen((v) => !v)}>
            <AicserAvatar size={16} />
          </Button>
        )}
        <Button size="icon-sm" variant="outline" aria-label={te('zoom_out')} title={te('zoom_out')} onClick={() => setZoom((z) => Math.max(0.5, Number((z - 0.1).toFixed(1))))}>
          <ZoomOut />
        </Button>
        <Button size="sm" variant="ghost" aria-label={te('zoom_fit')} title={te('zoom_fit')} onClick={() => setZoom(1)} className="min-w-[50px] px-1.5 tabular-nums text-xs">
          {Math.round(zoom * 100)}%
        </Button>
        <Button size="icon-sm" variant="outline" aria-label={te('zoom_in')} title={te('zoom_in')} onClick={() => setZoom((z) => Math.min(2, Number((z + 0.1).toFixed(1))))}>
          <ZoomIn />
        </Button>
        <Button size="icon-sm" variant="outline" aria-label={te('export_powerpoint')} title={te('export_pptx')} onClick={() => void exportPptx()} disabled={exporting}>
          {exporting ? <Loader2 className="animate-spin" /> : <Download />}
        </Button>
        <Button size="icon-sm" aria-label={te('present')} title={te('present')} onClick={() => setPresenting(0)}>
          <Play />
        </Button>
      </EditorHeader>

      {readOnly ? null : (
        <OfficeTabs
          label={tTabs('tools')}
          tabs={[
            {
              id: 'home',
              label: tTabs('home'),
              content: (
                <>
        <ToolGroup label={te('history')}>
          <DesignPicker onPick={(id) => update(b => designSlides(b, id))} />
          <ToolButton label={te('undo')} onClick={() => apply(undo(historyRef.current))} disabled={!history.past.length}>
            <Undo2 />
          </ToolButton>
          <ToolButton label={te('redo')} onClick={() => apply(redo(historyRef.current))} disabled={!history.future.length}>
            <Redo2 />
          </ToolButton>
        </ToolGroup>
                  <ToolGroup label={te('slides')}>
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button size="sm" variant="ghost">
                <Plus />{te('new_slide')}
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="start">
              <DropdownMenuGroup>
                <DropdownMenuLabel>{tDesigns('layouts')}</DropdownMenuLabel>
                {LAYOUTS.map((layout) => (
                  <DropdownMenuItem key={layout} onSelect={() => addSlide(layout)}>
                    {LAYOUT_LABELS[layout]}
                  </DropdownMenuItem>
                ))}
              </DropdownMenuGroup>
              <DropdownMenuSeparator />
              <DropdownMenuSub>
                <DropdownMenuSubTrigger>{tDesigns('menu')}</DropdownMenuSubTrigger>
                <DropdownMenuSubContent>
                  {DESIGN_KEYS.map((design) => (
                    <DropdownMenuItem key={design} onSelect={() => void addDesignedSlide(design)}>
                      {tDesigns(`names.${design}`)}
                    </DropdownMenuItem>
                  ))}
                </DropdownMenuSubContent>
              </DropdownMenuSub>
            </DropdownMenuContent>
          </DropdownMenu>
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button size="sm" variant="ghost" aria-label={te('change_layout')}>
                <LayoutTemplate />{te('layout')}
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="start">
              <DropdownMenuGroup>
                <DropdownMenuLabel>{te('this_slide')}</DropdownMenuLabel>
                {LAYOUTS.map((layout) => (
                  <DropdownMenuItem key={layout} onSelect={() => updateSlide(slide.id, (s) => applyLayout(s, layout))}>
                    {LAYOUT_LABELS[layout]}
                  </DropdownMenuItem>
                ))}
                <DropdownMenuSeparator />
                <DropdownMenuSub>
                  <DropdownMenuSubTrigger>{tDesigns('redesign')}</DropdownMenuSubTrigger>
                  <DropdownMenuSubContent>
                    {DESIGN_KEYS.map((design) => (
                      <DropdownMenuItem key={design} onSelect={() => void redesignSlide(design)}>
                        {tDesigns(`names.${design}`)}
                      </DropdownMenuItem>
                    ))}
                  </DropdownMenuSubContent>
                </DropdownMenuSub>
              </DropdownMenuGroup>
            </DropdownMenuContent>
          </DropdownMenu>
                  </ToolGroup>
        <ToolGroup label={te('text')}>
          <FontPicker
            value={selected?.style.fontFamily}
            defaultLabel={te('theme_font')}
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
            label={te('bold')}
            disabled={!hasText}
            pressed={selected?.style.bold}
            onClick={() => updateStyle({ bold: !selected?.style.bold })}
          >
            <Bold />
          </ToolButton>
          <ToolButton
            label={te('italic')}
            disabled={!hasText}
            pressed={selected?.style.italic}
            onClick={() => updateStyle({ italic: !selected?.style.italic })}
          >
            <Italic />
          </ToolButton>
          <ToolButton
            label={te('underline')}
            disabled={!hasText}
            pressed={selected?.style.underline}
            onClick={() => updateStyle({ underline: !selected?.style.underline })}
          >
            <Underline />
          </ToolButton>
          <ColorPicker
            label={te('text_color')}
            icon={<Pen />}
            disabled={!hasText}
            value={selected?.style.color ?? null}
            onPick={(c) => updateStyle({ color: c ?? undefined })}
          />
          <ToolButton
            label={te('bullets')}
            disabled={!hasText}
            pressed={selected?.style.bullets && !selected?.style.numbered}
            onClick={() => updateStyle({ bullets: !selected?.style.bullets, numbered: false })}
          >
            <List />
          </ToolButton>
          <ToolButton
            label={te('numbered_list')}
            disabled={!hasText}
            pressed={selected?.style.numbered}
            onClick={() => updateStyle({ numbered: !selected?.style.numbered, bullets: false })}
          >
            <ListOrdered />
          </ToolButton>
          <ToolButton
            label={te('strikethrough')}
            disabled={!hasText}
            pressed={selected?.style.strike}
            onClick={() => updateStyle({ strike: !selected?.style.strike })}
          >
            <Strikethrough />
          </ToolButton>
          <ColorPicker
            label={te('highlight')}
            icon={<Highlighter />}
            disabled={!hasText}
            value={selected?.style.highlight ?? null}
            onPick={(c) => updateStyle({ highlight: c })}
          />
        </ToolGroup>
        <ToolGroup label={te('align')} last>
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button size="icon-sm" variant="ghost" aria-label={te('alignment')} title={te('alignment')} disabled={!hasText}>
                {hasText && selected.style.align === 'center' ? <AlignCenter /> : hasText && selected.style.align === 'right' ? <AlignRight /> : <AlignLeft />}
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="start">
              <DropdownMenuGroup>
                {(
                  [
                    ['left', 'Align left', AlignLeft],
                    ['center', 'Center', AlignCenter],
                    ['right', 'Align right', AlignRight],
                  ] as const
                ).map(([align, , Icon]) => (
                  <DropdownMenuItem key={align} onSelect={() => updateStyle({ align })}>
                    <Icon /> {te(`align_${align}`)}
                  </DropdownMenuItem>
                ))}
                <DropdownMenuSeparator />
                {(
                  [
                    ['top', 'Align top', AlignVerticalJustifyStart],
                    ['middle', 'Align middle', AlignVerticalJustifyCenter],
                    ['bottom', 'Align bottom', AlignVerticalJustifyEnd],
                  ] as const
                ).map(([valign, , Icon]) => (
                  <DropdownMenuItem key={valign} onSelect={() => updateStyle({ valign })}>
                    <Icon /> {te(`align_${valign}`)}
                  </DropdownMenuItem>
                ))}
              </DropdownMenuGroup>
            </DropdownMenuContent>
          </DropdownMenu>
        </ToolGroup>
                </>
              ),
            },
            {
              id: 'insert',
              label: tTabs('insert'),
              content: (
                <>
                  <ToolGroup label={te('insert')} last>
          <ToolButton label={te('text_box')} onClick={insertText}>
            <Type />
          </ToolButton>
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button size="icon-sm" variant="ghost" aria-label={te('shape')}>
                <Shapes />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="start" className="max-h-[70vh] overflow-y-auto">
              {SHAPE_GROUPS.map((group) => (
                <DropdownMenuGroup key={group}>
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
                </DropdownMenuGroup>
              ))}
            </DropdownMenuContent>
          </DropdownMenu>
          <ToolButton label={te('picture')} onClick={() => void insertImage()}>
            <ImagePlus />
          </ToolButton>
          <ToolButton label={te('equation')} onClick={insertEquation}>
            <Sigma />
          </ToolButton>
          <ToolButton label={tTabs('table')} onClick={insertTable}>
            <Table2 />
          </ToolButton>
          <ChartMenu onPick={(c) => setChart({ chartId: c.id, replace: null })} />
          <SymbolMenu onPick={(c) => insertWords(c)} />
          <DeckValues body={body} onInsert={insertWords} onValues={(variables) => update((b) => ({ ...b, variables }))} />
          <ToolButton label={tFields('fill')} onClick={() => setFilling(true)}>
            <Rows4 />
          </ToolButton>
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button size="icon-sm" variant="ghost" aria-label={te('link')} disabled={!selected || selected.kind === 'connector'} title={te('link')}>
                <Link2 />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="start" className="w-64 p-2">
              <Input
                key={selected?.id ?? 'link'}
                aria-label={te('link_address')}
                placeholder={te('https_or_docs')}
                defaultValue={selected?.href ?? ''}
                onKeyDown={(e) => e.stopPropagation()}
                onBlur={(e) => {
                  if (!selected) return;
                  const value = e.target.value.trim();
                  const ok = /^(https?:|mailto:|\/(?!\/))/.test(value);
                  updateElement(selected.id, { href: value && ok ? value : undefined });
                }}
              />
            </DropdownMenuContent>
          </DropdownMenu>
                  </ToolGroup>
                </>
              ),
            },
            {
              id: 'design',
              label: tTabs('design'),
              content: (
                <>
        <ToolGroup label={te('design')} last>
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button size="icon-sm" variant="ghost" aria-label={te('autoformat')} title={te('autoformat')}>
                <Palette />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="w-72">
              <DropdownMenuGroup>
                <DropdownMenuLabel>{te('story')}</DropdownMenuLabel>
                {SLIDE_TEMPLATES.map((tpl) => (
                  <DropdownMenuItem
                    key={tpl.key}
                    onSelect={() => {
                      const themeId = STORY_THEME[tpl.key] ?? 'office';
                      if (deckIsEmpty(body)) {
                        const made = tpl.make();
                        update((b) => ({ ...b, ...made.body, themeId }));
                        if (!title.trim() || title === 'Untitled presentation') onRename(made.title);
                      } else {
                        update((b) => ({ ...b, themeId }));
                        toast.message(te('look_applied', { name: tpl.name }));
                      }
                    }}
                  >
                    <span className="min-w-0">
                      <span className="block">{tpl.name}</span>
                      <span className="block truncate text-xs text-muted-foreground">{tpl.description}</span>
                    </span>
                  </DropdownMenuItem>
                ))}
              </DropdownMenuGroup>
              <DropdownMenuSeparator />
              <DropdownMenuGroup>
                <DropdownMenuLabel>{te('look')}</DropdownMenuLabel>
                <DropdownMenuRadioGroup
                  value={body.themeId}
                  onValueChange={(themeId) => {
                    if (themeId === BRAND_THEME_ID) {
                      void loadBrandTheme().then(
                        (brand) => update((b) => ({ ...b, themeId, brand })),
                        (e: unknown) => toast.error(friendlyMessage(e))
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
                      {te('your_brand')}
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
              </DropdownMenuGroup>
            </DropdownMenuContent>
          </DropdownMenu>
          <ColorPicker
            label={te('slide_background')}
            icon={<PaintBucket />}
            value={slide.background}
            onPick={(c) => updateSlide(slide.id, (s) => ({ ...s, background: c }))}
          />
          <ToolButton label={te('header_and_footer')} onClick={() => setFooterOpen(true)}>
            <PanelTop />
          </ToolButton>
          <SlideTools
            part="slide"
            slide={slide}
            selected={selectedEls}
            theme={theme}
            onUpdate={(fn, merge) => updateElements(fn, selectedIds, merge)}
            onSlide={(fn, merge) => updateSlide(slide.id, fn, merge)}
            onAdd={addElements}
          />
        </ToolGroup>
                </>
              ),
            },
            {
              id: 'review',
              label: tTabs('review'),
              content: (
                <ToolGroup label={tTabs('review')} last>
                  <DeckFind body={body} onGo={setCurrentId} onReplace={(next) => update(() => next)} />
                  <ToolButton label={tHistory('title')} pressed={historyOpen} onClick={() => setHistoryOpen((v) => !v)}>
                    <HistoryIcon />
                  </ToolButton>
                </ToolGroup>
              ),
            },
            ...(selectedEls.length
              ? [
                  {
                    id: 'selection',
                    label: tTabs(selected?.kind === 'table' ? 'table' : selected?.kind === 'image' ? 'picture' : selected?.kind === 'connector' || selected?.kind === 'shape' ? 'shape' : 'object'),
                    context: true,
                    content: (
                      <>
        <ToolGroup label={te('selection')} last>
          {selected?.kind === 'table' ? (
            <>
              <ToolButton label={tTabs('edit_cells')} onClick={() => setTableId(selected.id)}>
                <TableProperties />
              </ToolButton>
              <ToolButton label={tTabs('header_row')} pressed={selected.header !== false} onClick={() => updateElement(selected.id, { header: selected.header === false })}>
                <PanelTop />
              </ToolButton>
            </>
          ) : null}
          {selected?.chartId ? (
            <ToolButton label={tTabs('refresh_chart')} onClick={() => setChart({ chartId: selected.chartId!, replace: selected.id })}>
              <RefreshCw />
            </ToolButton>
          ) : null}
          <ColorPicker
            label={te('fill')}
            icon={<PaintBucket />}
            disabled={!selected || selected.kind === 'image' || selected.shape === 'line'}
            value={selected?.fill ?? null}
            onPick={(c) => selected && updateElement(selected.id, { fill: c })}
          />
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button
                size="icon-sm"
                variant="ghost"
                aria-label={te('picture_style')}
                title={te('picture_style')}
                disabled={!selected || selected.kind === 'connector' || selected.shape === 'line'}
              >
                <ImagePlus />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="start">
              <DropdownMenuGroup>
                <DropdownMenuLabel>{te('picture')}</DropdownMenuLabel>
                {selected && (selected.kind === 'image' || selected.src) && (
                  <>
                    <DropdownMenuItem onSelect={() => updateElement(selected.id, { pictureFit: 'contain' })}>{te('fit')}</DropdownMenuItem>
                    <DropdownMenuItem onSelect={() => updateElement(selected.id, { pictureFit: 'cover' })}>{te('cover')}</DropdownMenuItem>
                    <DropdownMenuItem onSelect={() => updateElement(selected.id, { pictureFit: 'fill' })}>{te('stretch')}</DropdownMenuItem>
                  </>
                )}
                {selected && selected.kind === 'shape' && selected.shape !== 'line' && (
                  <DropdownMenuItem onSelect={() => void fillShape(selected.id)}>{te('picture_fill')}</DropdownMenuItem>
                )}
                {selected?.kind === 'shape' && selected.src && (
                  <DropdownMenuItem
                    onSelect={() =>
                      updateElements((el) => {
                        if (!selected || el.id !== selected.id) return el;
                        const { src: _src, ...rest } = el;
                        return { ...rest, pictureFit: 'fill' };
                      }, [selected.id])
                    }
                  >
                    {te('remove_picture')}
                  </DropdownMenuItem>
                )}
              </DropdownMenuGroup>
            </DropdownMenuContent>
          </DropdownMenu>
          <ColorPicker
            label={te('outline')}
            icon={<Shapes />}
            disabled={!selected}
            value={selected?.stroke ?? null}
            onPick={(c) =>
              selected &&
              updateElement(selected.id, { stroke: c, strokeWidth: c ? Math.max(1, selected.strokeWidth) : 0 })
            }
          />
          <ToolButton label={te('bring_to_front')} disabled={!selectedEls.length} onClick={() => reorder(selectedIds, 'front')}>
            <BringToFront />
          </ToolButton>
          <ToolButton label={te('send_to_back')} disabled={!selectedEls.length} onClick={() => reorder(selectedIds, 'back')}>
            <SendToBack />
          </ToolButton>
          <SlideTools
            part="selection"
            slide={slide}
            selected={selectedEls}
            theme={theme}
            onUpdate={(fn, merge) => updateElements(fn, selectedIds, merge)}
            onSlide={(fn, merge) => updateSlide(slide.id, fn, merge)}
            onAdd={addElements}
          />
          <Input
            aria-label={te('rotation_degrees')}
            type="number"
            className="h-7 w-16 px-1.5 text-xs"
            disabled={!selected}
            value={selected ? Math.round(selected.rotation) : ''}
            onChange={(e) =>
              selected &&
              updateElement(selected.id, { rotation: Number(e.target.value) % 360 || 0 }, `rotate:${selected.id}`)
            }
          />
          <ToolButton label={te('delete')} disabled={!selectedEls.length} onClick={() => removeElements(selectedIds)}>
            <Trash2 />
          </ToolButton>
        </ToolGroup>
                      </>
                    ),
                  },
                ]
              : []),
          ]}
        />
      )}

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
        <div className="flex min-w-0 flex-1 flex-col overflow-auto">
          <div className="flex flex-1 flex-col origin-top" style={zoom !== 1 ? { transform: `scale(${zoom})`, transformOrigin: 'top center' } : undefined}>
          <SlideCanvas
            slide={slide}
            theme={theme}
            footer={slideFooter(body.footer, slide, index)}
            footerEditable={!readOnly}
            footerEditing={footerEditing}
            onFooterEdit={setFooterEditing}
            onFooterText={(text) => {
              const current = body.footer ?? SlideFooterSchema.parse({});
              update((b) => ({ ...b, footer: { ...current, text } }), 'slide-footer-text');
            }}
            footerDateOn={body.footer?.date === true}
            footerNumbersOn={body.footer?.slideNumbers === true}
            onFooterDate={() => {
              const current = body.footer ?? SlideFooterSchema.parse({});
              update((b) => ({ ...b, footer: { ...current, date: !current.date } }));
            }}
            onFooterNumbers={() => {
              const current = body.footer ?? SlideFooterSchema.parse({});
              update((b) => ({ ...b, footer: { ...current, slideNumbers: !current.slideNumbers } }));
            }}
            onFooterImage={() => {
              void pickImages(1)
                .then(([image]) => {
                  if (!image) return;
                  const current = historyRef.current.present.footer ?? SlideFooterSchema.parse({});
                  update((b) => ({ ...b, footer: { ...current, image: image.dataUrl } }));
                })
                .catch((error: unknown) => toast.error(friendlyMessage(error)));
            }}
            selectedIds={selectedIds}
            editingId={editingId}
            onTextStyle={(id, patch) => {
              const el = slide.elements.find((item) => item.id === id);
              if (el) updateElement(id, { style: { ...el.style, ...patch } });
            }}
            onElementMenu={(id, x, y) => {
              setSelectedId(id);
              setElementMenu({ id, x, y });
            }}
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
          </div>
          <div className="border-t p-2">
            <p id="notes-hint" className="mb-1 flex items-center gap-1 px-1 text-xs text-muted-foreground">
              <NotebookText className="size-3.5" aria-hidden="true" />
              {te('speaker_notes_hint')}
            </p>
            <Textarea
              aria-label={te('speaker_notes')}
              aria-describedby="notes-hint"
              placeholder={te('click_to_add_speaker_notes')}
              className="h-20 resize-none text-sm"
              value={slide.notes}
              readOnly={readOnly}
              onChange={(e) => updateSlide(slide.id, (s) => ({ ...s, notes: e.target.value }), `notes:${slide.id}`)}
            />
          </div>
        </div>
        {historyOpen ? (
          <div className="w-80 max-w-[45vw] shrink-0">
            <HistoryPanel
              fileId={presentationId}
              canEdit={!readOnly}
              before={onFlush}
              preview={(saved) => {
                const read = PresentationBodySchema.safeParse(saved);
                return read.success ? <PresentationViewer body={read.data as PresentationBody} /> : null;
              }}
              onRestored={() => void showSavedVersion()}
              onClose={() => setHistoryOpen(false)}
            />
          </div>
        ) : null}
        {askOpen && canAsk && (
          <div className="w-96 max-w-[45vw] shrink-0">
            <SurfaceAgentPanel
              surface={{ kind: 'slides', id: presentationId, title }}
              getContext={askContext}
              onBeforeRun={onFlush}
              onChanged={room ? () => undefined : showSavedVersion}
              onPresence={setAicserWorking}
              onClose={() => setAskOpen(false)}
              placeholder={te('ask_about_this_deck_or_ask_for_a_change_new_slid')}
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

      {elementMenu ? (
        <SlideElementMenu
          x={elementMenu.x}
          y={elementMenu.y}
          canEditText={(() => {
            const kind = slide.elements.find((item) => item.id === elementMenu.id)?.kind;
            return kind === 'text' || kind === 'shape';
          })()}
          onClose={() => setElementMenu(null)}
          onEdit={() => setEditingId(elementMenu.id)}
          onDuplicate={() => {
            const el = slide.elements.find((item) => item.id === elementMenu.id);
            if (el) addElements(copyElements([el], 16));
          }}
          onDelete={() => removeElements([elementMenu.id])}
          onForward={() => reorder(elementMenu.id, 'forward')}
          onBack={() => reorder(elementMenu.id, 'backward')}
          onBullets={() => {
            const el = slide.elements.find((item) => item.id === elementMenu.id);
            if (el) updateElement(el.id, { style: { ...el.style, bullets: !el.style.bullets, numbered: false } });
          }}
          onNumbered={() => {
            const el = slide.elements.find((item) => item.id === elementMenu.id);
            if (el) updateElement(el.id, { style: { ...el.style, numbered: !el.style.numbered, bullets: false } });
          }}
        />
      ) : null}

      {tableId && slide.elements.some((e) => e.id === tableId) ? (
        <TableEditor element={slide.elements.find((e) => e.id === tableId)!} onSave={(text) => updateElement(tableId, { text })} onClose={() => setTableId(null)} />
      ) : null}
      {chart ? (
        <SlideChartDialog
          chartId={chart.chartId}
          onClose={() => setChart(null)}
          onPicture={(src) => {
            if (chart.replace) updateElement(chart.replace, { src });
            else addElement({ ...textElement({ x: 130, y: 110, w: 700, h: 350 }), kind: 'image', src, chartId: chart.chartId, pictureFit: 'contain' });
          }}
        />
      ) : null}
      {filling ? (
        <FillFromList
          open
          onOpenChange={setFilling}
          title={title}
          variables={deckVariables(body)}
          make={async (name, values) => {
            const project = useProjectStore.getState().currentProject?.id;
            await presentationStore.create({ title: name, body: fillDeck(body, values) }, project ? String(project) : null);
          }}
          onDone={() => router.push('/slides')}
        />
      ) : null}
      <AicserCaret active={aicserWorking} target={caretOf} />
      {presenting !== null && (
        <PresentMode
          slides={shownDeck(body).slides}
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
  const te = useTranslations('office_editor');
  const [dragFrom, setDragFrom] = useState<number | null>(null);
  const current = slides.findIndex((s) => s.id === currentId);
  return (
    <aside className="flex w-52 shrink-0 flex-col border-r" aria-label={te('slides')}>
      <ol
        className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto p-3"
        aria-label={te('slide_thumbnails')}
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
              aria-label={`${te('slide_n', { n: i + 1 })}${slideTitle(s) ? `: ${slideTitle(s)}` : ''}`}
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
        <ToolButton label={te('new_slide')} onClick={onAdd}>
          <Plus />
        </ToolButton>
        <ToolButton label={te('duplicate_slide')} onClick={onDuplicate}>
          <Copy />
        </ToolButton>
        <ToolButton label={te('move_slide_up')} disabled={current <= 0} onClick={() => onMove(current, current - 1)}>
          <ArrowUp />
        </ToolButton>
        <ToolButton
          label={te('move_slide_down')}
          disabled={current >= slides.length - 1}
          onClick={() => onMove(current, current + 1)}
        >
          <ArrowDown />
        </ToolButton>
        <ToolButton label={te('delete_slide')} disabled={slides.length <= 1} onClick={onDelete}>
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
