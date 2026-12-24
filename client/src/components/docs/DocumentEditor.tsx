'use client';

import { DesignPicker } from '@/components/office/DesignPicker';
import { designDocument } from '@/lib/office/design';
import { AicserAvatar } from '@/components/ui/AicserAvatar';

import { EditorContent, ReactNodeViewRenderer, useEditor, useEditorState, type Editor, type JSONContent } from '@tiptap/react';
import { useTranslations } from 'next-intl';
import { useRouter, useSearchParams } from 'next/navigation';
import {
  AlignCenter,
  AlignJustify,
  AlignLeft,
  AlignRight,
  Bold,
  Code2,
  Columns2,
  Lightbulb,
  SquareChevronDown,
  Download,
  Eraser,
  FilePlus2,
  Highlighter,
  ImagePlus,
  IndentDecrease,
  IndentIncrease,
  Italic,
  Link2,
  List,
  ListChecks,
  ListOrdered,
  ListTree,
  Loader2,
  Minus,
  PanelLeft,
  PanelTop,
  Quote,
  Redo2,
  Search as SearchIcon,
  Sigma,
  Strikethrough,
  Subscript as SubscriptIcon,
  Superscript as SuperscriptIcon,
  Table2,
  Type,
  Underline as UnderlineIcon,
  Undo2,
  RefreshCw,
  CalendarClock,
  MessageSquare,
  Braces,
  CalendarDays,
  FileDiff,
  FingerprintPattern,
  History as HistoryIcon,
  ListChevronsUpDown,
  Rows4,
  PenLine,
  Send,
  Stamp,
  UserRound,
} from 'lucide-react';
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type MouseEvent as ReactMouseEvent, type ReactNode } from 'react';
import { toast } from 'sonner';
import { AicserCaret } from '@/components/office/AicserCaret';
import { EditorHeader } from '@/components/office/EditorHeader';
import { FontPicker, FontSizePicker } from '@/components/office/FontPicker';
import { ColorPicker, ToolButton, ToolGroup } from '@/components/office/Toolbar';
import { ZoomControl } from '@/components/office/ZoomControl';
import { Button } from '@/components/aicser-ui/button';
import { Checkbox } from '@/components/aicser-ui/checkbox';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/aicser-ui/dropdown-menu';
import { Input } from '@/components/aicser-ui/input';
import { NativeSelect, NativeSelectOption } from '@/components/aicser-ui/native-select';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/aicser-ui/popover';
import { InlinePageBand } from '@/components/docs/InlinePageBand';
import { MathView } from '@/components/docs/MathView';
import { PageSheets } from '@/components/docs/PageSheets';
import { FindReplaceBar } from '@/components/docs/FindReplaceBar';
import { SlashMenu } from '@/components/docs/SlashMenu';
import { TableHandles } from '@/components/docs/TableHandles';
import { TableSizeGrid } from '@/components/docs/TableSizeGrid';
import { NavigationPane } from '@/components/docs/NavigationPane';
import { AiWriteMenu } from '@/components/docs/AiWriteMenu';
import { AutoFormatMenu } from '@/components/docs/AutoFormatMenu';
import { SurfaceAgentPanel } from '@/components/agent-panel/SurfaceAgentPanel';
import { InsertChartMenu } from '@/components/docs/InsertChartMenu';
import { CommentsPanel, type DraftThread } from '@/components/docs/CommentsPanel';
import { SealStrip, SignDialog } from '@/components/docs/SignDialog';
import { SendDialog, SigningStrip, type PlannedParty } from '@/components/docs/SigningFlow';
import { loadSeals, reviseDocument, type SealList } from '@/lib/docs/seals';
import { actSigning, loadSigning, type SigningRequest } from '@/lib/docs/signing';
import { PageLinkSearch } from '@/components/docs/PageLinkSearch';
import { LiveChartView } from '@/components/docs/LiveChartView';
import { withChartPictures } from '@/lib/docs/liveChartExport';
import { fetchApi } from '@/utils/api';
import { firstChange, flashChanged } from '@/lib/office/followChange';
import { printDocument } from '@/lib/docs/printDocument';
import { isEnterpriseEdition } from '@/utils/appPaths';
import { Search } from '@/lib/docs/search';
import { useOfficeFile, type OfficeSaveState } from '@/hooks/useOfficeFile';
import { downloadFile, pickImages } from '@/lib/office/files';
import { documentExtensions, isSafeLink } from '@/lib/docs/extensions';
import {
  PAGE_MARGINS,
  PAGE_SIZES,
  countWords,
  documentStore,
  pageDimensions,
  pageMarginsMm,
  type DocumentBody,
  type PageSetup, DocumentBodySchema } from '@/lib/docs/model';
import type { PageElementField } from '@/lib/docs/pageElements';
import { Pagination, setPageGeometry } from '@/lib/docs/pagination';
import { SelectionSync } from '@/lib/docs/selectionSync';
import { OFFICE_FONTS } from '@/lib/office/fonts';
import { useFitZoom } from '@/lib/office/useFitZoom';
import Collaboration from '@tiptap/extension-collaboration';
import CollaborationCaret from '@tiptap/extension-collaboration-caret';
import { useLiveRoom } from '@/hooks/useLiveRoom';
import type { LiveRoom } from '@/lib/live/room';
import { LiveValue } from '@/lib/live/value';
import { PictureTools, TableTools } from '@/components/docs/DocContextTools';
import { OfficeTabs, type OfficeTab } from '@/components/office/OfficeTabs';
import { BlocksMenu } from '@/components/docs/BlocksMenu';
import { DocumentReader } from '@/components/docs/DocumentReader';
import { SuggestionsPanel } from '@/components/docs/SuggestionsPanel';
import { FillFromList } from '@/components/office/FillFromList';
import { HistoryPanel } from '@/components/office/HistoryPanel';
import { SymbolMenu } from '@/components/office/SymbolMenu';
import { isSuggesting, setSuggesting, Suggesting } from '@/lib/docs/suggest';
import { docVariables, fillDoc } from '@/lib/office/mergeFields';
import { useAuthStore } from '@/stores/useAuthStore';
import { useProjectStore } from '@/stores/useProjectStore';
import { FieldMenu } from '@/components/docs/FieldMenu';
import { SigningPlacesProvider, type SigningPlaces } from '@/components/docs/signingPlaces';
import { SmartFieldView } from '@/components/docs/SmartFieldView';
import { addSignaturePlace, fieldsOf, insertField, newFieldId, today, withFieldText } from '@/lib/docs/smartField';
import { LivePeers } from '@/components/live/LivePeers';
import { liveCaret, liveUser } from '@/components/live/carets';
import { useFriendlyMessage } from '@/utils/friendlyError';

const message = (error: unknown) => (error instanceof Error ? error.message : String(error));

const FONT_SIZES = [8, 9, 10, 11, 12, 14, 16, 18, 20, 24, 28, 32, 36, 48, 60, 72];
const DEFAULT_FONT_SIZE = 11;

/** CSS px per mm, and the grey space between two pages. */
const PX_PER_MM = 96 / 25.4;
const PAGE_GAP = 24;

const sameFont = (a: string, b: string) => a.replace(/"/g, "'") === b.replace(/"/g, "'");

const ALIGNS = [
  ['left', 'Align left', AlignLeft],
  ['center', 'Center', AlignCenter],
  ['right', 'Align right', AlignRight],
  ['justify', 'Justify', AlignJustify],
] as const;

type BlockStyle = 'paragraph' | 'title' | 'subtitle' | 'h1' | 'h2' | 'h3' | 'h4';
const BLOCK_STYLES: [BlockStyle, string][] = [
  ['paragraph', 'Normal text'],
  ['title', 'Title'],
  ['subtitle', 'Subtitle'],
  ['h1', 'Heading 1'],
  ['h2', 'Heading 2'],
  ['h3', 'Heading 3'],
  ['h4', 'Heading 4'],
];

/** The Docs editor: Word-like toolbar over a page, autosaved to the server, .docx export. */
export function DocumentEditor({ documentId }: Readonly<{ documentId: string }>) {
  const te = useTranslations('office_editor');
  const item = useOfficeFile(documentStore, documentId);
  const router = useRouter();
  const live = useLiveRoom('document', documentId, item.state.status === 'ready');
  const { reload } = item;
  // The room went on without this tab: start again from the saved file.
  useEffect(() => {
    if (live.generation > 0) reload();
  }, [live.generation]); // eslint-disable-line react-hooks/exhaustive-deps
  if (item.state.status === 'loading' || (item.state.status === 'ready' && live.status === 'connecting')) {
    return (
      <p className="flex items-center gap-2 p-6 text-sm text-muted-foreground" role="status">
        <Loader2 className="size-4 animate-spin" aria-hidden="true" />{te('opening_document')}
      </p>
    );
  }
  if (item.state.status === 'error') {
    return (
      <div role="alert" className="flex flex-col items-start gap-2 p-6 text-sm">
        {te('open_document_failed')}
        <div className="flex gap-2">
          <Button variant="outline" size="sm" onClick={item.reload}>
            {te('retry')}
          </Button>
          <Button variant="ghost" size="sm" onClick={() => router.push('/docs')}>
            {te('back_to_docs')}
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
      documentId={documentId}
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
  documentId,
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
  documentId: string;
  title: string;
  initial: DocumentBody;
  saveState: OfficeSaveState;
  role: 'owner' | 'edit' | 'view';
  onRename: (title: string) => void;
  onChange: (body: DocumentBody, meta: Record<string, unknown>) => void;
  onFlush: () => Promise<void>;
  onReload: () => void;
  /** The file as saved now (after Aicser changed it), without a loading screen. */
  onRefresh: () => Promise<{ title: string; body: DocumentBody } | null>;
}>) {
  const friendlyMessage = useFriendlyMessage();
  const te = useTranslations('office_editor');
  const router = useRouter();
  const tSign = useTranslations('docs_sign');
  const readOnly = saveState === 'readonly';
  const [seal, setSeal] = useState<SealList | null>(null);
  const [signing, setSigning] = useState<SigningRequest | null>(null);
  const [signAt, setSignAt] = useState<string | null>(null);
  const [sendOpen, setSendOpen] = useState(false);
  const [partyOpen, setPartyOpen] = useState(false);
  const frozen = seal?.frozen === true || signing?.status === 'sent' || signing?.status === 'declined';
  const locked = readOnly || frozen;
  const [page, setPage] = useState<PageSetup>(initial.page);
  const [exporting, setExporting] = useState(false);
  const [pages, setPages] = useState(1);
  const [navOpen, setNavOpen] = useState(false);
  // `?ask=<request>` (Report with Aicser on the Docs list): open Ask Aicser and start on it.
  const searchParams = useSearchParams();
  const [autoAsk, setAutoAsk] = useState(() => searchParams?.get('ask') ?? undefined);
  // A report keeps up with its data: refresh now, or on a schedule (an Agent schedule on this document).
  const refreshRequest = () =>
    `Refresh this report with today's data. Re-run the analysis behind each section, update every figure and ` +
    `statement that changed, keep the structure and wording that still hold, and add a short "What changed" ` +
    `section at the top (date, the main differences with their numbers). Live charts update by themselves.`;
  const scheduleRefresh = async (frequency: 'daily' | 'weekly') => {
    try {
      await fetchApi('api/agent/schedules', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: `Refresh "${title}"`.slice(0, 120),
          enabled: true,
          org_agent_id: null,
          skill_id: null,
          goal: `In the Aicser document with file_id ${documentId} ("${title}"): ${refreshRequest()} Use docs_read and docs_edit on that file.`,
          inputs: {},
          data_source_id: null,
          frequency,
          hour: 8,
          minute: 0,
          weekday: 0,
          timezone: Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC',
          notify: 'always',
        }),
      });
      toast.success(te(frequency === 'daily' ? 'schedule_daily' : 'schedule_weekly'), {
        action: { label: te('schedules'), onClick: () => router.push('/agent?tab=schedules') },
      });
    } catch (error) {
      toast.error(te('schedule_failed'));
    }
  };
  const [askOpen, setAskOpen] = useState(() => !!autoAsk);
  // Comments: `?comment=<thread>` (from a notification) opens the panel on that thread.
  const [focusComment] = useState(() => searchParams?.get('comment') ?? null);
  const [mode, setMode] = useState<'edit' | 'suggest' | 'view'>('edit');
  const [side, setSide] = useState<'suggestions' | 'history' | null>(null);
  const [filling, setFilling] = useState(false);
  const me = useAuthStore((s) => s.user);
  const whoRef = useRef('');
  whoRef.current = room ? liveUser(room).name : (me?.name || me?.username || me?.email || '');
  const tSuggest = useTranslations('docs_suggest');
  const tHistory = useTranslations('office_history');
  const [commentsOpen, setCommentsOpen] = useState(() => !!focusComment);
  const [aicserWorking, setAicserWorking] = useState(false);
  const caretTarget = useRef<Element | null>(null);
  const [commentDraft, setCommentDraft] = useState<DraftThread>(null);
  const startComment = () => {
    if (editor) {
      const { from, to, empty } = editor.state.selection;
      if (!empty) {
        setCommentDraft({ id: crypto.randomUUID(), quote: editor.state.doc.textBetween(from, to, ' ').slice(0, 500), from, to });
      }
    }
    setAskOpen(false);
    setCommentsOpen(true);
  };
  const canAsk = isEnterpriseEdition() && !locked;
  const canSign = isEnterpriseEdition() && role !== 'view';
  useEffect(() => {
    let live = true;
    Promise.all([loadSeals(documentId), loadSigning(documentId)]).then(
      ([nextSeal, nextSigning]) => { if (live) { setSeal(nextSeal); setSigning(nextSigning); } },
      () => { if (live) { setSeal(null); setSigning(null); } }
    );
    return () => { live = false; };
  }, [documentId]);
  useEffect(() => {
    if (autoAsk || focusComment) router.replace(`/docs/${encodeURIComponent(documentId)}`, { scroll: false });
    // only on open
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const [find, setFind] = useState<{ open: boolean; replace: boolean }>({ open: false, replace: false });
  const [band, setBand] = useState<{ field: PageElementField; page: number } | null>(null);
  // The editor's onUpdate is created once: it reads the latest page setup and callback through refs.
  const pageRef = useRef(page);
  const onChangeRef = useRef(onChange);
  useLayoutEffect(() => {
    pageRef.current = page;
    onChangeRef.current = onChange;
  });

  const loaded = useRef(!room);
  const save = (editor: Editor, nextPage = pageRef.current) => {
    if (room && (!room.saves || !loaded.current)) return; // the room's saver writes everyone's changes, once the text is in
    const text = editor.getText();
    onChangeRef.current({ content: editor.getJSON(), page: nextPage }, { words: countWords(text) });
  };

  const editor = useEditor({
    extensions: [
      ...documentExtensions({
        liveChartView: ReactNodeViewRenderer(LiveChartView),
        mathView: ReactNodeViewRenderer(MathView),
        fieldView: ReactNodeViewRenderer(SmartFieldView),
        collaborative: Boolean(room),
      }),
      ...(room
        ? [
            Collaboration.configure({ document: room.doc, field: 'body' }),
            CollaborationCaret.configure({ provider: { awareness: room.awareness }, user: liveUser(room), render: liveCaret(room) }),
          ]
        : []),
      // Who suggested something: their own name, as everyone in the room sees it.
      Suggesting.configure({ who: () => whoRef.current }),
      Pagination,
      SelectionSync,
      Search,
    ],
    // Together, the content comes from the room; an empty room is filled from the saved file (onCreate).
    content: room ? undefined : initial.content,
    onCreate: ({ editor: e }) => {
      // The text and the page setup together: one change in the room.
      room?.fill(() => {
        e.commands.setContent(initial.content, { emitUpdate: false });
        shared?.write();
      });
      loaded.current = !(room && e.isEmpty && hasText(initial.content));
    },
    // Nothing is saved while the room hasn't given its text yet.
    onTransaction: ({ editor: e }) => {
      if (!loaded.current && !e.isEmpty) loaded.current = true;
    },
    // Our styles live in docs.css (as on desktop, where TipTap's own <style> tag would break the CSP).
    injectCSS: false,
    editable: !readOnly,
    // Next renders on the server first: the editor mounts in the browser.
    immediatelyRender: false,
    shouldRerenderOnTransaction: false,
    editorProps: {
      attributes: { class: 'doc-content', 'aria-label': te('document_body'), spellcheck: 'true' },
      // ⌘/Ctrl-click follows a link, as in Word (a plain click places the cursor); pages of Aicser open here.
      handleClick: (_view, _pos, event) => {
        const a = (event.target as HTMLElement | null)?.closest('a');
        const target = a?.getAttribute('href') ?? '';
        if (!a || !target || !(event.metaKey || event.ctrlKey || readOnly)) return false;
        if (target.startsWith('/')) router.push(target);
        else window.open(target, '_blank', 'noopener');
        return true;
      },
    },
    onUpdate: ({ editor: e }) => save(e),
  });

  useEffect(() => {
    editor?.setEditable(!locked && mode !== 'view' && (!room || room.role === 'edit'));
    if (editor && !editor.isDestroyed && isSuggesting(editor) !== (mode === 'suggest' && !locked)) setSuggesting(editor, mode === 'suggest' && !locked);
  }, [editor, locked, room, mode]);

  // Together: the page setup is shared, the saver writes, and saves made elsewhere come in.
  const shared = useMemo(() => (room ? new LiveValue<{ page: PageSetup }>(room, {}, { page: initial.page }, { fill: false }) : null), [room]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (!room || !editor) return undefined;
    let saver = room.saves;
    onSaver(() => room.saves);
    if (shared) {
      setPage(shared.current.page);
      pageRef.current = shared.current.page;
    }
    const offPage = shared?.onRemote((next) => {
      setPage(next.page);
      pageRef.current = next.page;
      if (room.saves) save(editor, next.page);
    });
    const offPeers = room.onChange(() => {
      if (room.saves && !saver) save(editor); // this tab just became the one who saves
      saver = room.saves;
    });
    const offSaved = room.onSavedElsewhere((saved) => {
      if (saved.session === room.sid) return;
      if (room.peers.some((p) => p.sid === saved.session) || !room.saves) onAdopt(saved.version);
      else void showSavedVersion(); // Aicser, a restore or another tool: the saver brings it into the room
    });
    return () => {
      offPage?.();
      offPeers();
      offSaved();
      shared?.stop();
      onSaver(() => true);
    };
  }, [room, editor, shared]); // eslint-disable-line react-hooks/exhaustive-deps

  // Aicser changed the document: show the saved version in place (the change has its own Undo).
  const showSavedVersion = async () => {
    const before = (editor?.getJSON().content ?? []) as unknown[];
    const latest = await onRefresh();
    if (!latest || !editor || editor.isDestroyed) return;
    // What was saved, as it is: not a suggestion of this person's.
    editor.chain().setMeta('notSuggested', true).setContent(latest.body.content, { emitUpdate: false }).run();
    setPage(latest.body.page);
    pageRef.current = latest.body.page;
    // Follow Aicser: bring the first changed block into view and mark it for a moment.
    const at = firstChange(before, ((latest.body.content as JSONContent).content ?? []) as unknown[]);
    if (at >= 0) {
      let pos = -1;
      editor.state.doc.forEach((_node, offset, index) => {
        if (index === at) pos = offset;
      });
      if (pos >= 0) {
        window.requestAnimationFrame(() => {
          const node = editor.view.nodeDOM(pos);
          const el = node instanceof Element ? node : null;
          caretTarget.current = el;
          flashChanged(el);
        });
      }
    }
  };
  const askContext = () => {
    if (!editor) return {};
    const { from, to, empty } = editor.state.selection;
    const selection = empty ? '' : editor.state.doc.textBetween(from, to, '\n');
    return selection ? { selection } : {};
  };

  const changePage = (next: PageSetup) => {
    setPage(next);
    pageRef.current = next;
    shared?.set({ page: next });
    if (editor) save(editor, next);
  };

  const exportDocx = async () => {
    if (!editor) return;
    setExporting(true);
    try {
      // Word can't run a live chart: each one goes in as a picture of how it looks now.
      const { documentToDocx } = await import('@/lib/docs/toDocx');
      const content = withFieldText(await withChartPictures(editor.getJSON() as JSONContent, editor.view.dom), seal?.seals.filter((x) => x.matches_current) ?? []);
      const bytes = await documentToDocx(title, content, page);
      downloadFile(`${title.trim() || 'Document'}.docx`, bytes, 'docx');
    } catch (error) {
      toast.error(te('export_document_failed'));
    } finally {
      setExporting(false);
    }
  };

  const remove = async () => {
    try {
      await onFlush();
      await documentStore.remove(documentId);
      router.push(`/docs?deleted=${encodeURIComponent(documentId)}`);
    } catch (error) {
      toast.error(friendlyMessage(error));
    }
  };

  const copy = async () => {
    try {
      await onFlush();
      const made = await documentStore.duplicate(documentId);
      router.push(`/docs/${encodeURIComponent(made.id)}`);
    } catch (error) {
      toast.error(te('copy_document_failed'));
    }
  };

  const caretOf = useCallback(() => {
    if (caretTarget.current?.isConnected) return caretTarget.current;
    if (!editor) return null;
    try {
      const dom = editor.view.domAtPos(editor.state.selection.from);
      return dom.node instanceof Element ? dom.node : dom.node.parentElement;
    } catch {
      return null;
    }
  }, [editor]);

  const { widthMm, heightMm } = pageDimensions(page);
  const { deskRef, zoom, setZoom } = useFitZoom(widthMm * PX_PER_MM);
  const pageHeight = heightMm * PX_PER_MM;
  const mm = pageMarginsMm(page);
  const box = {
    top: mm.top * PX_PER_MM,
    right: mm.right * PX_PER_MM,
    bottom: mm.bottom * PX_PER_MM,
    left: mm.left * PX_PER_MM,
  };
  const stride = pageHeight + PAGE_GAP;
  useLayoutEffect(() => {
    if (editor) setPageGeometry(editor, { stride, contentHeight: pageHeight - box.top - box.bottom }, setPages);
  }, [editor, stride, pageHeight, box.top, box.bottom]);

  const sealedHere = useMemo(() => (seal?.seals ?? []).filter((x) => x.matches_current && frozen), [seal, frozen]);
  const openPlace = (fieldId: string) => {
    if (signing?.you?.can_act) setPartyOpen(true);
    else void onFlush().then(() => setSignAt(fieldId));
  };
  const places: SigningPlaces = useMemo(
    () => ({
      seals: sealedHere,
      canSign: (id) =>
        signing?.status === 'sent' && signing.matches_current
          ? Boolean(signing.you?.can_act && signing.you.field_id === id)
          : canSign && !sealedHere.some((x) => x.field_id === id),
      onSign: (id) => openPlaceRef.current(id),
    }),
    [sealedHere, signing, canSign],
  );
  // The places to sign read this while the editor keeps its own copy of what it was first given.
  const openPlaceRef = useRef(openPlace);
  useLayoutEffect(() => {
    openPlaceRef.current = openPlace;
  });
  /** Signs where the document has a place for it; a document with none gets one at its end. */
  const signSomewhere = () => {
    if (!editor) return;
    const free = fieldsOf(editor, 'signature').find((f) => f.id && !sealedHere.some((x) => x.field_id === f.id));
    const id = free?.id ?? (locked ? null : addSignaturePlace(editor, '', 'sign'));
    if (!id) return;
    editor.view.dom.querySelector(`[data-field-id="${id}"], .doc-field--mine`)?.scrollIntoView({ block: 'center' });
    void onFlush().then(() => setSignAt(id));
  };
  const placedParties: PlannedParty[] = editor && sendOpen
    ? fieldsOf(editor, 'signature').map((f) => ({ name: f.label, email: f.email ?? '', mark: f.mark ?? 'sign', field_id: f.id }))
    : [];

  // Beside the formatting tools: the header keeps what is for the whole file (Aicser, export, sharing).
  const toolVariant = (on: boolean) => (on ? 'secondary' : locked ? 'outline' : 'ghost');
  const documentTools = (
    <>
      <Button
        size="icon-sm"
        variant={toolVariant(navOpen)}
        aria-pressed={navOpen}
        aria-label={te('navigation')}
        title={te('navigation')}
        onClick={() => setNavOpen((v) => !v)}
      >
        <PanelLeft />
      </Button>
      <Button
        size="icon-sm"
        variant={toolVariant(commentsOpen)}
        aria-pressed={commentsOpen}
        aria-label={te('comments')}
        title={te('comments_m_comments_on_the_selection')}
        onClick={() => (commentsOpen ? setCommentsOpen(false) : startComment())}
      >
        <MessageSquare />
      </Button>
      <Button size="icon-sm" variant={toolVariant(side === 'suggestions')} aria-pressed={side === 'suggestions'} aria-label={tSuggest('title')} title={tSuggest('title')} onClick={() => setSide((v) => (v === 'suggestions' ? null : 'suggestions'))}>
        <FileDiff />
      </Button>
      <Button size="icon-sm" variant={toolVariant(side === 'history')} aria-pressed={side === 'history'} aria-label={tHistory('title')} title={tHistory('title')} onClick={() => setSide((v) => (v === 'history' ? null : 'history'))}>
        <HistoryIcon />
      </Button>
      {canSign && !frozen && signing?.status !== 'sent' && (
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button size="icon-sm" variant={locked ? 'outline' : 'ghost'} aria-label={tSign('signatures')} title={tSign('signatures')}>
              <PenLine />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            <DropdownMenuItem onSelect={signSomewhere}>
              <PenLine /> {tSign('sign')}
            </DropdownMenuItem>
            <DropdownMenuItem onSelect={() => { void onFlush().then(() => setSendOpen(true)); }}>
              <Send /> {tSign('send')}
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      )}
    </>
  );

  return (
    <div
      className="flex h-full min-h-0 flex-col bg-background text-foreground"
      onKeyDownCapture={(e) => {
        const mod = e.metaKey || e.ctrlKey;
        const key = e.key.toLowerCase();
        if (mod && key === 's') {
          e.preventDefault();
          void onFlush();
        } else if (mod && (key === 'f' || key === 'h')) {
          // ⌘F find, ⌘H (Ctrl+H on Windows) find and replace — as in Word.
          e.preventDefault();
          setFind({ open: true, replace: key === 'h' });
        } else if (mod && e.altKey && key === 'm') {
          // ⌘⌥M comments on the selection, as in Word and Google Docs.
          e.preventDefault();
          startComment();
        } else if (mod && key === 'j' && canAsk) {
          // ⌘J asks Aicser, as on dashboards.
          e.preventDefault();
          setAskOpen(true);
        } else if (mod && e.altKey && key === 'p') {
          e.preventDefault();
          printDocument(pageRef.current);
        }
      }}
    >
      <EditorHeader
        fileType="doc"
        noun="document"
        listLabel="Docs"
        title={title}
        fileId={documentId}
        role={role}
        saveState={saveState}
        onBack={() => router.push('/docs')}
        onRename={onRename}
        lockTitle={frozen}
        onReload={onReload}
        onCopy={() => void copy()}
        onDelete={() => void remove()}
        presence={<LivePeers room={room} />}
        menu={
          canAsk ? (
            <DropdownMenuGroup>
              <DropdownMenuLabel>{te('keep_current')}</DropdownMenuLabel>
              <DropdownMenuItem
                onSelect={() => {
                  setAskOpen(true);
                  setAutoAsk(`${refreshRequest()} (${new Date().toLocaleString()})`);
                }}
              >
                <RefreshCw />{te('refresh_with_aicser')}
              </DropdownMenuItem>
              <DropdownMenuItem onSelect={() => void scheduleRefresh('weekly')}>
                <CalendarClock />{te('refresh_every_monday')}
              </DropdownMenuItem>
              <DropdownMenuItem onSelect={() => void scheduleRefresh('daily')}>
                <CalendarClock />{te('refresh_every_day')}
              </DropdownMenuItem>
              <DropdownMenuSeparator />
            </DropdownMenuGroup>
          ) : undefined
        }
      >
        {locked ? documentTools : null}
        {canAsk && (
          <Button
            size="icon-sm"
            variant={askOpen ? 'secondary' : 'outline'}
            aria-pressed={askOpen}
            aria-label={te('ask_aicser')}
            title={te('ask_aicser_j')}
            onClick={() => {
              setCommentsOpen(false);
              setAskOpen((v) => !v);
            }}
          >
            <AicserAvatar size={16} />
          </Button>
        )}
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button size="icon-sm" variant="outline" aria-label={te('export')} title={te('export')} disabled={exporting}>
              {exporting ? <Loader2 className="animate-spin" /> : <Download />}
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            <DropdownMenuGroup>
              <DropdownMenuLabel>{te('export')}</DropdownMenuLabel>
              <DropdownMenuItem onSelect={() => void exportDocx()}>Word (.docx)</DropdownMenuItem>
              <DropdownMenuItem onSelect={() => printDocument(page)}>{te('pdf_print')}</DropdownMenuItem>
            </DropdownMenuGroup>
          </DropdownMenuContent>
        </DropdownMenu>
      </EditorHeader>

      {signing ? (
        <SigningStrip
          request={signing}
          frozen={frozen}
          canRevise={role !== 'view'}
          onAct={() => setPartyOpen(true)}
          onDecline={(reason) => {
            const partyId = signing.you?.party_id;
            if (!partyId) return;
            void actSigning(documentId, { party_id: partyId, decline: true, reason })
              .then(async (next) => {
                setSigning(next);
                setSeal(await loadSeals(documentId));
              })
              .catch((error: unknown) => toast.error(friendlyMessage(error)));
          }}
          onRevise={() => {
            void reviseDocument(documentId).then(() => onReload()).catch((error: unknown) => toast.error(friendlyMessage(error)));
          }}
        />
      ) : null}
      {seal && seal.seals.length > 0 ? (
        <SealStrip
          seals={seal.seals}
          frozen={seal.frozen}
          canRevise={role !== 'view' && !signing}
          onRevise={() => {
            void reviseDocument(documentId).then(() => onReload()).catch((error: unknown) => toast.error(friendlyMessage(error)));
          }}
        />
      ) : null}
      {canSign && (
        <SignDialog
          open={signAt !== null}
          fileId={documentId}
          fieldId={signAt}
          fixedMark={(editor && fieldsOf(editor, 'signature').find((f) => f.id === signAt)?.mark) || undefined}
          onOpenChange={(open) => !open && setSignAt(null)}
          onSealed={setSeal}
        />
      )}
      {canSign && (
        <SendDialog
          open={sendOpen}
          fileId={documentId}
          places={placedParties}
          onOpenChange={setSendOpen}
          onSent={(next) => {
            setSigning(next);
            void loadSeals(documentId).then(setSeal).catch(() => undefined);
          }}
        />
      )}
      {signing?.you?.can_act && (
        <SignDialog
          open={partyOpen}
          fileId={documentId}
          fixedMark={signing.you.mark}
          onOpenChange={setPartyOpen}
          onSealed={setSeal}
          onApply={async (image, statement, disclosure, keep) => {
            const next = await actSigning(documentId, {
              party_id: signing.you!.party_id,
              mark_image: image,
              statement,
              disclosure,
              keep,
            });
            setSigning(next);
            setSeal(await loadSeals(documentId));
          }}
        />
      )}

      {editor && !locked && (
        <DocToolbar
          editor={editor}
          title={title}
          documentId={documentId}
          onFind={() => setFind({ open: true, replace: false })}
          onPage={changePage}
          onTitle={onRename}
          tools={documentTools}
          pageTools={<PageSetupMenu page={page} onChange={changePage} onEditBand={() => setBand({ field: 'header', page: 0 })} />}
          contentWidth={Math.round(widthMm * PX_PER_MM - box.left - box.right)}
          canSign={canSign}
          onFill={() => setFilling(true)}
          end={
            <NativeSelect size="sm" aria-label={tSuggest('mode')} className="w-32" value={mode} onChange={(e) => setMode(e.target.value as typeof mode)}>
              <NativeSelectOption value="edit">{tSuggest('mode_edit')}</NativeSelectOption>
              <NativeSelectOption value="suggest">{tSuggest('mode_suggest')}</NativeSelectOption>
              <NativeSelectOption value="view">{tSuggest('mode_view')}</NativeSelectOption>
            </NativeSelect>
          }
        />
      )}
      {filling && editor ? (
        <FillFromList
          open
          onOpenChange={setFilling}
          title={title}
          variables={docVariables(editor.getJSON() as JSONContent)}
          make={async (name, values) => {
            const body = { content: fillDoc(editor.getJSON() as JSONContent, values, newFieldId), page: pageRef.current } as DocumentBody;
            await documentStore.create({ title: name, body }, useProjectStore.getState().currentProject?.id ? String(useProjectStore.getState().currentProject?.id) : null);
          }}
          onDone={() => router.push('/docs')}
        />
      ) : null}
      {editor && find.open && (
        <FindReplaceBar editor={editor} replace={find.replace} readOnly={readOnly} onClose={() => setFind({ open: false, replace: false })} />
      )}

      <div className="flex min-h-0 flex-1">
      {editor && navOpen && <NavigationPane editor={editor} documentId={documentId} onClose={() => setNavOpen(false)} />}
      <div ref={deskRef} className="doc-desk min-h-0 flex-1 overflow-auto bg-muted/60 py-4 sm:py-8">
        <div style={{ zoom }} className="mx-auto w-fit">
          {/* Separate sheets of paper behind one editor; Pagination keeps each block on one sheet. */}
          <div className="relative" style={{ width: `${widthMm}mm`, height: pages * stride - PAGE_GAP }}>
            <PageSheets page={page} pages={pages} stride={stride} pageHeight={pageHeight} box={box} editing={band} />
            <div
              className="doc-page relative h-full text-black"
              style={{ paddingTop: box.top, paddingRight: box.right, paddingBottom: box.bottom, paddingLeft: box.left }}
              // As in Word and Google Docs: double-click a page's top or bottom margin to edit its header or footer.
              onMouseDown={() => {
                if (band) setBand(null);
              }}
              onDoubleClick={(e) => {
                if (locked) return;
                const hit = marginBandAt(e, { stride, pageHeight, top: box.top, bottom: box.bottom });
                if (hit) setBand(hit);
              }}
            >
              <SigningPlacesProvider value={places}>
                <EditorContent editor={editor} className="h-full" />
              </SigningPlacesProvider>
              {!locked && editor && <SlashMenu editor={editor} canSign={canSign} />}
              {!locked && editor && <FieldMenu editor={editor} canSign={canSign} />}
              {!locked && editor && <TableHandles editor={editor} />}
              {!locked && band && (
                <InlinePageBand
                  field={band.field}
                  pageIndex={band.page}
                  page={page}
                  box={box}
                  stride={stride}
                  pageHeight={pageHeight}
                  onChange={changePage}
                  onClose={() => setBand(null)}
                />
              )}
            </div>
          </div>
        </div>
      </div>
      {side === 'suggestions' && editor && (
        <div className="w-80 max-w-[45vw] shrink-0">
          <SuggestionsPanel editor={editor} canDecide={!locked && (!room || room.role === 'edit')} onClose={() => setSide(null)} />
        </div>
      )}
      {side === 'history' && (
        <div className="w-80 max-w-[45vw] shrink-0">
          <HistoryPanel
            fileId={documentId}
            canEdit={!locked}
            before={onFlush}
            preview={(body) => {
              const read = DocumentBodySchema.safeParse(body);
              return read.success ? <DocumentReader body={read.data as DocumentBody} /> : null;
            }}
            onRestored={() => void showSavedVersion()}
            onClose={() => setSide(null)}
          />
        </div>
      )}
      {commentsOpen && editor && (
        <div className="w-80 max-w-[40vw] shrink-0">
          <CommentsPanel
            editor={editor}
            documentId={documentId}
            canEdit={!readOnly}
            draft={commentDraft}
            onDraftDone={() => setCommentDraft(null)}
            focusId={focusComment}
            onAskAicser={
              canAsk
                ? (request, quote) => {
                    setCommentsOpen(false);
                    setAskOpen(true);
                    setAutoAsk(quote ? `About the passage "${quote}": ${request}` : request);
                  }
                : undefined
            }
            onClose={() => setCommentsOpen(false)}
          />
        </div>
      )}
      {askOpen && canAsk && (
        <div className="w-96 max-w-[45vw] shrink-0">
          <SurfaceAgentPanel
            surface={{ kind: 'doc', id: documentId, title }}
            getContext={askContext}
            onBeforeRun={onFlush}
            onChanged={room ? () => undefined : showSavedVersion}
            onPresence={(active) => {
              if (active) caretTarget.current = null;
              setAicserWorking(active);
            }}
            onClose={() => setAskOpen(false)}
            autoAsk={autoAsk}
            placeholder={te('ask_about_this_document_or_ask_for_a_change_a_ne')}
          />
        </div>
      )}
      </div>

      <AicserCaret active={aicserWorking} target={caretOf} />
      <footer className="flex items-center gap-4 border-t bg-background px-4 py-1 text-xs text-muted-foreground">
        {editor && <Counts editor={editor} />}
        <span className="ml-auto" />
        <ZoomControl zoom={zoom} onZoom={setZoom} />
      </footer>
    </div>
  );
}

/**
 * The header or footer margin under a double-click, if any. Only the page's own margins count (not the text or the
 * grey space between pages). The page is zoomed with CSS `zoom`: compare the box's drawn and layout heights.
 */
function marginBandAt(
  e: ReactMouseEvent<HTMLElement>,
  g: { stride: number; pageHeight: number; top: number; bottom: number }
): { field: PageElementField; page: number } | null {
  const target = e.target as HTMLElement;
  // Clicks in the text are the editor's (select a word); margins are the page box itself or a page gap.
  if (target !== e.currentTarget && !target.closest('.doc-page-gap')) return null;
  const box = e.currentTarget.getBoundingClientRect();
  const scale = e.currentTarget.offsetHeight ? box.height / e.currentTarget.offsetHeight : 1;
  const y = (e.clientY - box.top) / (scale || 1);
  const page = Math.max(0, Math.floor(y / g.stride));
  const inPage = y - page * g.stride;
  if (inPage < g.top) return { field: 'header', page };
  if (inPage > g.pageHeight - g.bottom && inPage <= g.pageHeight) return { field: 'footer', page };
  return null;
}

function Counts({ editor }: Readonly<{ editor: Editor }>) {
  const te = useTranslations('office_editor');
  const counts = useEditorState({
    editor,
    selector: ({ editor: e }) => ({
      words: countWords(e.getText()),
      characters: e.storage.characterCount.characters(),
    }),
  });
  return (
    <span role="status" aria-label={te('word_count')}>
      {counts.words} {counts.words === 1 ? 'word' : 'words'} · {counts.characters} characters
    </span>
  );
}

function PageSetupMenu({
  page,
  onChange,
  onEditBand,
}: Readonly<{ page: PageSetup; onChange: (page: PageSetup) => void; onEditBand: () => void }>) {
  const te = useTranslations('office_editor');
  const sides = pageMarginsMm(page);
  const custom = page.marginTop != null || page.marginRight != null || page.marginBottom != null || page.marginLeft != null;
  const setSide = (key: 'marginTop' | 'marginRight' | 'marginBottom' | 'marginLeft' | 'gutter' | 'headerFromEdge' | 'footerFromEdge', raw: string) => {
    const cm = Number(raw);
    if (!Number.isFinite(cm)) return;
    const cap = key.startsWith('margin') ? 100 : 50;
    onChange({ ...page, [key]: Math.min(cap, Math.max(0, Math.round(cm * 100) / 10)) });
  };
  const applyPreset = (margins: PageSetup['margins']) => {
    const { marginTop: _t, marginRight: _r, marginBottom: _b, marginLeft: _l, ...rest } = page;
    onChange({ ...rest, margins });
  };
  const field = (
    key: 'marginTop' | 'marginRight' | 'marginBottom' | 'marginLeft' | 'gutter' | 'headerFromEdge' | 'footerFromEdge',
    label: string,
    mm: number
  ) => (
    <label key={key} className="grid gap-1 text-xs">
      {label}
      <Input
        aria-label={te('margin_cm', { side: label })}
        type="number"
        min={0}
        max={10}
        step={0.1}
        className="h-8"
        value={Number((mm / 10).toFixed(2))}
        onChange={(e) => setSide(key, e.target.value)}
      />
    </label>
  );
  return (
    <Popover>
      <PopoverTrigger asChild>
        <Button size="icon-sm" variant="ghost" aria-label={te('page')} title={te('page')}>
          <PanelTop />
        </Button>
      </PopoverTrigger>
      <PopoverContent align="end" className="w-80 gap-3 p-3">
        <div className="grid gap-1">
          <span className="text-xs font-medium">{te('paper')}</span>
          <NativeSelect className="w-full" aria-label={te('paper_size')} value={page.size} onChange={(e) => onChange({ ...page, size: e.target.value as PageSetup['size'] })}>
            {Object.entries(PAGE_SIZES).map(([key, size]) => (
              <NativeSelectOption key={key} value={key}>
                {size.label}
              </NativeSelectOption>
            ))}
          </NativeSelect>
        </div>
        <div className="grid gap-1">
          <span className="text-xs font-medium">{te('orientation')}</span>
          <NativeSelect className="w-full" aria-label={te('orientation')} value={page.orientation} onChange={(e) => onChange({ ...page, orientation: e.target.value as PageSetup['orientation'] })}>
            <NativeSelectOption value="portrait">{te('portrait')}</NativeSelectOption>
            <NativeSelectOption value="landscape">{te('landscape')}</NativeSelectOption>
          </NativeSelect>
        </div>
        <div className="grid gap-1">
          <span className="text-xs font-medium">{te('margins')}</span>
          <div className="grid grid-cols-4 gap-1">
            {Object.entries(PAGE_MARGINS).map(([key, preset]) => (
              <Button
                key={key}
                size="xs"
                className="px-1"
                variant={!custom && page.margins === key ? 'secondary' : 'outline'}
                onClick={() => applyPreset(key as PageSetup['margins'])}
              >
                {preset.label}
              </Button>
            ))}
          </div>
        </div>
        <div className="grid grid-cols-4 gap-2">
          {field('marginTop', te('side_top'), sides.top)}
          {field('marginRight', te('side_right'), sides.right)}
          {field('marginBottom', te('side_bottom'), sides.bottom)}
          {field('marginLeft', te('side_left'), sides.left)}
        </div>
        <div className="grid grid-cols-3 gap-2">
          {field('gutter', te('side_gutter'), page.gutter ?? 0)}
          {field('headerFromEdge', te('side_header'), page.headerFromEdge ?? sides.top / 2)}
          {field('footerFromEdge', te('side_footer'), page.footerFromEdge ?? sides.bottom / 2)}
        </div>
        <label className="flex items-center gap-2 text-xs">
          <Checkbox checked={page.mirrorMargins === true} onCheckedChange={(checked) => onChange({ ...page, mirrorMargins: checked === true })} />
          {te('mirror_margins')}
        </label>
        <p className="text-xs text-muted-foreground">{te('margin_hint')}</p>
        <Button variant="outline" onClick={onEditBand}>
          {te('edit_header_and_footer')}
        </Button>
      </PopoverContent>
    </Popover>
  );
}

/** Whether saved content says anything (a document can be just its page setup). */
function hasText(node: JSONContent | undefined): boolean {
  return Boolean(node && ((node.type === 'text' && node.text) || (node.type !== 'doc' && node.type !== 'paragraph' && node.type !== 'text') || node.content?.some(hasText)));
}

function DocToolbar({
  editor,
  title,
  onFind,
  documentId,
  onPage,
  onTitle,
  tools,
  pageTools,
  contentWidth,
  canSign,
  onFill,
  end,
}: Readonly<{
  onFill: () => void;
  /** Beside the tabs, always at hand. */
  end: ReactNode;
  pageTools: ReactNode;
  contentWidth: number;
  canSign: boolean;
  /** The document's own tools, after the formatting ones. */
  tools: ReactNode;
  editor: Editor;
  title: string;
  onFind: () => void;
  documentId: string;
  onPage: (page: PageSetup) => void;
  onTitle: (title: string) => void;
}>) {
  const te = useTranslations('office_editor');
  const tFields = useTranslations('docs_fields');
  const tTabs = useTranslations('office_tabs');
  const [naming, setNaming] = useState(false);
  const s = useEditorState({
    editor,
    selector: ({ editor: e }) => {
      const style = e.getAttributes('textStyle') as { fontFamily?: string; fontSize?: string; color?: string };
      let block: BlockStyle = 'paragraph';
      for (const level of [1, 2, 3, 4] as const) if (e.isActive('heading', { level })) block = `h${level}`;
      const named = (e.getAttributes('paragraph') as { blockStyle?: string }).blockStyle;
      if (block === 'paragraph' && (named === 'title' || named === 'subtitle')) block = named;
      return {
        block,
        fontFamily: style.fontFamily ?? '',
        fontSize: style.fontSize ?? '',
        color: style.color ?? null,
        highlight: (e.getAttributes('highlight') as { color?: string }).color ?? null,
        bold: e.isActive('bold'),
        italic: e.isActive('italic'),
        underline: e.isActive('underline'),
        strike: e.isActive('strike'),
        subscript: e.isActive('subscript'),
        superscript: e.isActive('superscript'),
        link: e.isActive('link'),
        href: (e.getAttributes('link') as { href?: string }).href ?? '',
        align: (['left', 'center', 'right', 'justify'] as const).find((a) => e.isActive({ textAlign: a })) ?? 'left',
        bullet: e.isActive('bulletList'),
        ordered: e.isActive('orderedList'),
        task: e.isActive('taskList'),
        quote: e.isActive('blockquote'),
        code: e.isActive('codeBlock'),
        spacing: String(e.getAttributes('paragraph').lineSpacing ?? e.getAttributes('heading').lineSpacing ?? '1.5'),
        picture: e.isActive('image'),
        table: e.isActive('table'),
        canUndo: e.can().undo(),
        canRedo: e.can().redo(),
        canSink: e.can().sinkListItem('listItem') || e.can().sinkListItem('taskItem'),
        canLift: e.can().liftListItem('listItem') || e.can().liftListItem('taskItem'),
      };
    },
  });
  const chain = () => focusedChain(editor);
  const font = OFFICE_FONTS.find((f) => s.fontFamily && sameFont(f.stack, s.fontFamily));
  const pt = /^(\d+(?:\.\d+)?)pt$/.exec(s.fontSize)?.[1];
  const sizePt = pt ? Number(pt) : s.fontSize ? null : DEFAULT_FONT_SIZE;

  const setBlock = (value: BlockStyle) => {
    if (value === 'paragraph') chain().setParagraph().updateAttributes('paragraph', { blockStyle: null }).run();
    else if (value === 'title' || value === 'subtitle') chain().setParagraph().updateAttributes('paragraph', { blockStyle: value }).run();
    else
      chain()
        .setHeading({ level: Number(value.slice(1)) as 1 | 2 | 3 | 4 })
        .run();
  };

  const insertImage = async () => {
    try {
      const [image] = await pickImages(1);
      if (image) chain().setImage({ src: image.dataUrl, alt: image.name }).run();
    } catch (error) {
      toast.error(te('add_image_failed'));
    }
  };

  const home = (
    <>
      <ToolGroup label={te('history')}>
          <DesignPicker onPick={(id) => editor.chain().focus().setContent(designDocument(editor.getJSON(), id)).run()} />
        <ToolButton label={te('undo')} onClick={() => chain().undo().run()} disabled={!s.canUndo}>
          <Undo2 />
        </ToolButton>
        <ToolButton label={te('redo')} onClick={() => chain().redo().run()} disabled={!s.canRedo}>
          <Redo2 />
        </ToolButton>
      </ToolGroup>
      <ToolGroup label={te('style')}>
        <NativeSelect
          size="sm"
          aria-label={te('text_style')}
          className="w-32"
          value={s.block}
          onChange={(e) => setBlock(e.target.value as BlockStyle)}
        >
          {BLOCK_STYLES.map(([value]) => (
            <NativeSelectOption key={value} value={value}>
              {te(`block_${value}`)}
            </NativeSelectOption>
          ))}
        </NativeSelect>
        <FontPicker
          value={font?.name}
          restoreFocus={false}
          onChange={(name) => {
            const next = OFFICE_FONTS.find((f) => f.name === name);
            if (next) chain().setFontFamily(next.stack).run();
            else chain().unsetFontFamily().run();
          }}
        />
        <FontSizePicker
          value={sizePt}
          sizes={FONT_SIZES}
          min={1}
          max={400}
          restoreFocus={false}
          onChange={(size) => chain().setFontSize(`${size}pt`).run()}
        />
      </ToolGroup>
      <ToolGroup label={te('format')}>
        <ToolButton label={te('bold')} pressed={s.bold} onClick={() => chain().toggleBold().run()}>
          <Bold />
        </ToolButton>
        <ToolButton label={te('italic')} pressed={s.italic} onClick={() => chain().toggleItalic().run()}>
          <Italic />
        </ToolButton>
        <ToolButton label={te('underline')} pressed={s.underline} onClick={() => chain().toggleUnderline().run()}>
          <UnderlineIcon />
        </ToolButton>
        <ToolButton label={te('strikethrough')} pressed={s.strike} onClick={() => chain().toggleStrike().run()}>
          <Strikethrough />
        </ToolButton>
        <ToolButton label={te('subscript')} pressed={s.subscript} onClick={() => chain().toggleSubscript().run()}>
          <SubscriptIcon />
        </ToolButton>
        <ToolButton label={te('superscript')} pressed={s.superscript} onClick={() => chain().toggleSuperscript().run()}>
          <SuperscriptIcon />
        </ToolButton>
        <ColorPicker
          label={te('text_color')}
          icon={<Type />}
          value={s.color}
          onPick={(c) => (c ? chain().setColor(c).run() : chain().unsetColor().run())}
        />
        <ColorPicker
          label={te('highlight')}
          icon={<Highlighter />}
          value={s.highlight}
          onPick={(c) => (c ? chain().setHighlight({ color: c }).run() : chain().unsetHighlight().run())}
        />
        <ToolButton label={te('clear_formatting')} onClick={() => chain().unsetAllMarks().clearNodes().run()}>
          <Eraser />
        </ToolButton>
      </ToolGroup>
      <ToolGroup label={te('align')}>
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button size="icon-sm" variant="ghost" aria-label={tTabs('line_spacing')} title={tTabs('line_spacing')} onMouseDown={(e) => e.preventDefault()}>
              <ListChevronsUpDown />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="start" onCloseAutoFocus={(e) => e.preventDefault()}>
            <DropdownMenuRadioGroup value={s.spacing} onValueChange={(v) => chain().setLineSpacing(v === '1.5' ? null : v).run()}>
              {['1', '1.15', '1.5', '2', '2.5'].map((v) => (
                <DropdownMenuRadioItem key={v} value={v}>{v}</DropdownMenuRadioItem>
              ))}
            </DropdownMenuRadioGroup>
          </DropdownMenuContent>
        </DropdownMenu>
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button size="icon-sm" variant="ghost" aria-label={te('alignment')} title={te('alignment')} onMouseDown={(e) => e.preventDefault()}>
              {(() => {
                const Icon = ALIGNS.find(([align]) => align === s.align)?.[2] ?? AlignLeft;
                return <Icon />;
              })()}
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="start" onCloseAutoFocus={(e) => e.preventDefault()}>
            {ALIGNS.map(([align, , Icon]) => (
              <DropdownMenuItem key={align} onSelect={() => chain().setTextAlign(align).run()}>
                <Icon /> {te(`align_${align}`)}
              </DropdownMenuItem>
            ))}
          </DropdownMenuContent>
        </DropdownMenu>
      </ToolGroup>
      <ToolGroup label={te('lists')} last>
        <ToolButton label={te('bulleted_list')} pressed={s.bullet} onClick={() => chain().toggleBulletList().run()}>
          <List />
        </ToolButton>
        <ToolButton label={te('numbered_list')} pressed={s.ordered} onClick={() => chain().toggleOrderedList().run()}>
          <ListOrdered />
        </ToolButton>
        <ToolButton label={te('checklist')} pressed={s.task} onClick={() => chain().toggleTaskList().run()}>
          <ListChecks />
        </ToolButton>
        <ToolButton
          label={te('decrease_indent')}
          disabled={!s.canLift}
          onClick={() =>
            editor.isActive('taskItem') ? chain().liftListItem('taskItem').run() : chain().liftListItem('listItem').run()
          }
        >
          <IndentDecrease />
        </ToolButton>
        <ToolButton
          label={te('increase_indent')}
          disabled={!s.canSink}
          onClick={() =>
            editor.isActive('taskItem') ? chain().sinkListItem('taskItem').run() : chain().sinkListItem('listItem').run()
          }
        >
          <IndentIncrease />
        </ToolButton>
      </ToolGroup>
    </>
  );
  const insert = (
    <>
      <ToolGroup label={tFields('media')}>
        <ToolButton label={te('image')} onClick={() => void insertImage()}>
          <ImagePlus />
        </ToolButton>
        <TableMenu editor={editor} />
        <InsertChartMenu editor={editor} />
        <ToolButton label={te('equation')} onClick={() => chain().insertMath('E = mc^2').run()}>
          <Sigma />
        </ToolButton>
        <SymbolMenu onPick={(c) => chain().insertContent(c).run()} />
        <BlocksMenu editor={editor} />
        <LinkButton editor={editor} active={s.link} href={s.href} documentId={documentId} />
      </ToolGroup>
      <ToolGroup label={tFields('blocks')}>
        <ToolButton label={te('quote')} pressed={s.quote} onClick={() => chain().toggleBlockquote().run()}>
          <Quote />
        </ToolButton>
        <ToolButton label={te('callout')} onClick={() => chain().insertCallout().run()}>
          <Lightbulb />
        </ToolButton>
        <ToolButton label={te('toggle')} onClick={() => chain().insertToggle().run()}>
          <SquareChevronDown />
        </ToolButton>
        <ToolButton label={te('two_columns')} onClick={() => chain().insertColumns().run()}>
          <Columns2 />
        </ToolButton>
        <ToolButton label={te('code_block')} pressed={s.code} onClick={() => chain().toggleCodeBlock().run()}>
          <Code2 />
        </ToolButton>
        <ToolButton label={te('horizontal_line')} onClick={() => chain().setHorizontalRule().run()}>
          <Minus />
        </ToolButton>
        <ToolButton label={te('page_break')} onClick={() => chain().setPageBreak().run()}>
          <FilePlus2 />
        </ToolButton>
        <ToolButton label={te('table_of_contents')} onClick={() => chain().insertTableOfContents().run()}>
          <ListTree />
        </ToolButton>
      </ToolGroup>
      <ToolGroup label={tFields('fields')} last>
        <ToolButton label={tFields('person')} onClick={() => chain().insertContent(' @').run()}>
          <UserRound />
        </ToolButton>
        <ToolButton label={tFields('date')} onClick={() => insertField(editor, { kind: 'date', value: today() })}>
          <CalendarDays />
        </ToolButton>
        <ToolButton label={tFields('variable')} onClick={() => setNaming(true)}>
          <Braces />
        </ToolButton>
        <ToolButton label={tFields('fill')} onClick={onFill}>
          <Rows4 />
        </ToolButton>
        {canSign
          ? ([['sign', PenLine], ['stamp', Stamp], ['thumb', FingerprintPattern]] as const).map(([mark, Icon]) => (
              <ToolButton key={mark} label={tFields(`place_${mark}`)} onClick={() => insertField(editor, { kind: 'signature', id: newFieldId(), mark })}>
                <Icon />
              </ToolButton>
            ))
          : null}
        <Popover open={naming} onOpenChange={setNaming}>
          <PopoverTrigger asChild><span aria-hidden className="h-7 w-0" /></PopoverTrigger>
          <PopoverContent className="w-72">
            <form
              className="flex flex-col gap-2"
              onSubmit={(e) => {
                e.preventDefault();
                const data = new FormData(e.currentTarget);
                const label = String(data.get('name') ?? '').trim();
                if (!label) return;
                const known = fieldsOf(editor, 'variable').find((f) => f.label === label);
                insertField(editor, { kind: 'variable', label, value: String(data.get('value') ?? '').trim() || known?.value || '' });
                setNaming(false);
              }}
            >
              <Input name="name" maxLength={80} autoFocus placeholder={tFields('variable_name')} aria-label={tFields('variable_name')} list="doc-variables" />
              <datalist id="doc-variables">{[...new Set(fieldsOf(editor, 'variable').map((f) => f.label))].map((l) => <option key={l} value={l} />)}</datalist>
              <Input name="value" maxLength={500} placeholder={tFields('variable_value')} aria-label={tFields('variable_value')} />
              <p className="m-0 text-xs text-muted-foreground">{tFields('variable_hint')}</p>
              <Button type="submit" size="sm">{tFields('insert')}</Button>
            </form>
          </PopoverContent>
        </Popover>
      </ToolGroup>
    </>
  );
  const tabs: OfficeTab[] = [
    { id: 'home', label: tTabs('home'), content: home },
    { id: 'insert', label: tTabs('insert'), content: insert },
    {
      id: 'layout',
      label: tTabs('layout'),
      content: (
        <>
          <ToolGroup label={tTabs('layout')} last>
            {pageTools}
            <AutoFormatMenu editor={editor} title={title} onPage={onPage} onTitle={onTitle} />
          </ToolGroup>
        </>
      ),
    },
    {
      id: 'review',
      label: tTabs('review'),
      content: (
        <>
      {isEnterpriseEdition() && (
        <ToolGroup label={te('ai')}>
          <AiWriteMenu editor={editor} title={title} />
        </ToolGroup>
      )}
          <ToolGroup label={tTabs('review')} last>
            <ToolButton label={te('find_and_replace')} onClick={onFind}>
              <SearchIcon />
            </ToolButton>
            {tools}
          </ToolGroup>
        </>
      ),
    },
    ...(s.table ? [{ id: 'table', label: tTabs('table'), context: true, content: <TableTools editor={editor} /> }] : []),
    ...(s.picture ? [{ id: 'picture', label: tTabs('picture'), context: true, content: <PictureTools editor={editor} contentWidth={contentWidth} /> }] : []),
  ];
  return <OfficeTabs tabs={tabs} label={tTabs('tools')} end={end} />;
}

function LinkButton({ editor, active, href, documentId }: Readonly<{ editor: Editor; active: boolean; href: string; documentId?: string }>) {
  const te = useTranslations('office_editor');
  const [open, setOpen] = useState(false);
  const [value, setValue] = useState('');
  const apply = () => {
    const url = value.trim();
    if (!url) {
      editor.chain().focus().extendMarkRange('link').unsetLink().run();
    } else {
      const full = /^[a-z]+:/i.test(url) || url.startsWith('/') ? url : `https://${url}`;
      if (!isSafeLink(full)) {
        toast.error(te('link_invalid'));
        return;
      }
      editor.chain().focus().extendMarkRange('link').setLink({ href: full }).run();
    }
    setOpen(false);
  };
  return (
    <Popover
      open={open}
      onOpenChange={(next) => {
        if (next) setValue(href);
        setOpen(next);
      }}
    >
      <PopoverTrigger asChild>
        <Button
          variant={active ? 'secondary' : 'ghost'}
          size="icon-sm"
          aria-label={te('link')}
          aria-pressed={active}
          onMouseDown={(e) => e.preventDefault()}
        >
          <Link2 />
        </Button>
      </PopoverTrigger>
      <PopoverContent className="w-80">
        <form
          className="flex gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            apply();
          }}
        >
          <Input
            aria-label={te('link_address')}
            placeholder="https://example.com"
            value={value}
            onChange={(e) => setValue(e.target.value)}
          />
          <Button type="submit" size="sm">
            {te(value.trim() || !active ? 'apply' : 'remove')}
          </Button>
        </form>
        <PageLinkSearch
          query={value}
          exclude={documentId}
          onPick={(page) => {
            const target = `/docs/${page.id}`;
            const { empty } = editor.state.selection;
            if (empty && !active) {
              // Nothing selected: the page's title becomes the link text.
              editor.chain().focus().insertContent({ type: 'text', text: page.title || 'Untitled document', marks: [{ type: 'link', attrs: { href: target } }] }).run();
            } else {
              editor.chain().focus().extendMarkRange('link').setLink({ href: target }).run();
            }
            setOpen(false);
          }}
        />
      </PopoverContent>
    </Popover>
  );
}

/**
 * A command chain with the editor focused at once. TipTap's own `focus()` waits a frame when the editor isn't
 * focused (after a menu pick such as the font), and a key typed in that frame would be lost.
 */
function focusedChain(editor: Editor) {
  if (!editor.view.hasFocus()) editor.view.focus();
  return editor.chain().focus();
}

function TableMenu({ editor }: Readonly<{ editor: Editor }>) {
  const te = useTranslations('office_editor');
  const [open, setOpen] = useState(false);
  return (
    <DropdownMenu open={open} onOpenChange={setOpen}>
      <DropdownMenuTrigger asChild>
        <Button variant="ghost" size="icon-sm" aria-label={te('table')} title={te('table')} onMouseDown={(e) => e.preventDefault()}>
          <Table2 />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" onCloseAutoFocus={(e) => e.preventDefault()}>
        <DropdownMenuGroup>
          <DropdownMenuLabel>{te('insert_table')}</DropdownMenuLabel>
          <TableSizeGrid
            onPick={(rows, cols) => {
              setOpen(false);
              focusedChain(editor).insertTable({ rows, cols, withHeaderRow: true }).run();
            }}
          />
        </DropdownMenuGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
