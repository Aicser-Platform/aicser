'use client';

import { startWork } from '@/lib/ui/backgroundWork';
import {
  ChevronDown,
  ChevronRight,
  Camera,
  Clock,
  Eye,
  Folder as FolderIcon,
  FolderPlus,
  Gem,
  HardDrive,
  LayoutGrid,
  List,
  Plus,
  RefreshCw,
  PenTool,
  ScanText,
  Search,
  Sparkles,
  Upload,
  Trash2,
  Users,
  X,
} from 'lucide-react';
import { useQuery } from '@tanstack/react-query';
import { useRouter, useSearchParams } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { type DragEvent, type ReactNode, useCallback, useDeferredValue, useEffect, useMemo, useRef, useState } from 'react';
import { toast } from 'sonner';
import { Button } from '@/components/aicser-ui/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/aicser-ui/dropdown-menu';
import { Input } from '@/components/aicser-ui/input';
import { Segmented } from '@/components/aicser-ui/segmented';
import { Skeleton } from '@/components/aicser-ui/skeleton';
import { useHasFeature } from '@/components/app-shell/useNavItems';
import { blankDocument, documentStore } from '@/lib/docs/model';
import { touchedAt, type DriveFile } from '@/lib/drive/api';
import { downloadFile } from '@/lib/drive/downloads';
import { CATEGORIES, type DriveCategory, type DriveKind, KINDS } from '@/lib/drive/kinds';
import { importDocx, importPptx } from '@/lib/office/imports';
import { blankPresentation, presentationStore } from '@/lib/slides/model';
import { cn } from '@/lib/ui/utils';
import type { Folder, FolderAsset } from '@/services/folderService';
import { folderService } from '@/services/folderService';
import { notebookService } from '@/services/notebookService';
import { workbookService } from '@/services/workbookService';
import { isEnterpriseEdition } from '@/utils/appPaths';
import { MoveDialog, NameDialog } from './DriveDialogs';
import { FilePanel } from './FilePanel';
import { buildAskSelectedPrompt, QuickLookModal } from './QuickLookModal';
import { TemplatesSheet } from './TemplatesSheet';
import { filesService, opensInEditor } from '@/services/filesService';
import {
  DRAG_TYPE,
  type FileActions,
  FileCard,
  FileTable,
  FolderCard,
  type FolderActions,
  KindTile,
  Section,
  type SortKey,
  useDropTarget,
} from './FileViews';
import { DriveBin } from './DriveBin';
import { useDrive } from './useDrive';
import { openRecorder } from '@/recorder/open';
import { plainError } from '@/lib/ui/plainError';

type View = 'home' | 'files' | 'shared' | 'bin' | DriveCategory;
type Layout = 'grid' | 'list';

const message = (e: unknown) => (plainError(e));
const LAYOUT_KEY = 'aicser:drive:layout';
const readLayout = (): Layout => {
  try {
    return localStorage.getItem(LAYOUT_KEY) === 'list' ? 'list' : 'grid';
  } catch {
    return 'grid';
  }
};
/** Kinds a connected drive can keep a copy of (server: ee/modules/drives/exporter.py). */
const SYNCABLE: Partial<Record<DriveKind, { type: string; format: string }>> = {
  doc: { type: 'document', format: 'docx' },
  slides: { type: 'presentation', format: 'pptx' },
  sheet: { type: 'workbook', format: 'xlsx' },
  app: { type: 'app', format: 'zip' },
};
/** Office files open in their editors; the rest are read by Files (server: src/modules/files/triage.py). */
const UPLOADS = [
  '.docx', '.pptx', '.xlsx', '.xls', '.csv', '.tsv', '.parquet', '.json', '.jsonl', '.txt', '.md', '.pdf', '.html',
  '.png', '.jpg', '.jpeg', '.webp', '.tif', '.tiff', '.bmp', '.vtt', '.srt', '.xml',
].join(',');

export function DrivePage() {
  const t = useTranslations('drive');
  const router = useRouter();
  const params = useSearchParams();
  const view = (params?.get('view') as View) || (params?.get('folder') ? 'files' : 'home');
  const folderId = params?.get('folder') || null;
  const openFileId = params?.get('file') || null;
  const { projectId, files, folders, refresh, move, createFolder, renameFolder, moveFolder, deleteFolder } = useDrive();
  const hasFeature = useHasFeature();
  const ee = isEnterpriseEdition();
  const syncLocked = !ee || !hasFeature('channel_pack');

  const [layout, setLayoutState] = useState<Layout>(readLayout);
  const setLayout = (l: Layout) => {
    setLayoutState(l);
    try {
      localStorage.setItem(LAYOUT_KEY, l);
    } catch {
      /* per-browser convenience only */
    }
  };
  const [search, setSearch] = useState('');
  const needle = useDeferredValue(search.trim().toLowerCase());
  const [kind, setKind] = useState<DriveKind | 'all'>('all');
  const [sort, setSort] = useState<SortKey>('touched');
  const [naming, setNaming] = useState<{ folder?: Folder } | null>(null);
  const [moving, setMoving] = useState<{ file?: DriveFile; folder?: Folder } | null>(null);
  const [dropping, setDropping] = useState(false);
  const uploadRef = useRef<HTMLInputElement>(null);
  const [templatesOpen, setTemplatesOpen] = useState(false);
  const [selectedKeys, setSelectedKeys] = useState<Set<string>>(() => new Set());
  const [quickLookIndex, setQuickLookIndex] = useState<number | null>(null);

  const all = files.data?.files ?? [];
  // Readings of forms that wait for a person (low confidence, a failed check, a required field missing).
  const waiting = useQuery({
    queryKey: ['file-extractions', 'needs_review', projectId],
    queryFn: () => filesService.extractions(projectId, { status: 'needs_review' }),
    enabled: ee,
    refetchInterval: 30_000,
  });
  const toReview = waiting.data?.items ?? [];
  const tree = folders.data ?? [];
  const available = new Set(files.data?.types ?? []);
  const folderById = useMemo(() => new Map(tree.map((f) => [f.id, f])), [tree]);
  const known = (id: string | null) => !!id && folderById.has(id);

  const go = useCallback(
    (next: { view?: View; folder?: string | null }) => {
      const qs = new URLSearchParams();
      const v = next.view ?? (next.folder ? 'files' : 'home');
      if (v !== 'home') qs.set('view', v);
      if (next.folder) qs.set('folder', next.folder);
      setKind('all');
      router.push(qs.toString() ? `/drive?${qs.toString()}` : '/drive', { scroll: false });
    },
    [router]
  );

  const pathOf = useCallback(
    (id: string | null): Folder[] => {
      const out: Folder[] = [];
      const seen = new Set<string>();
      let cur = id ? folderById.get(id) : undefined;
      while (cur && !seen.has(cur.id)) {
        out.unshift(cur);
        seen.add(cur.id);
        cur = cur.parent_id ? folderById.get(cur.parent_id) : undefined;
      }
      return out;
    },
    [folderById]
  );
  const locationOf = (f: DriveFile) => (known(f.folder_id) ? pathOf(f.folder_id).map((p) => p.name).join(' / ') : null);
  const counts = useMemo(() => {
    const c: Record<string, number> = {};
    for (const f of all) if (f.folder_id) c[f.folder_id] = (c[f.folder_id] ?? 0) + 1;
    for (const f of tree) if (f.parent_id) c[f.parent_id] = (c[f.parent_id] ?? 0) + 1;
    return c;
  }, [all, tree]);

  // What the current view shows, before the kind filter and sorting.
  const searching = needle.length > 0;
  const scoped = useMemo(() => {
    if (searching) return all.filter((f) => `${f.name} ${f.detail ?? ''} ${KINDS[f.type].label}`.toLowerCase().includes(needle));
    if (view === 'files') return all.filter((f) => (folderId ? f.folder_id === folderId : !known(f.folder_id)));
    if (view === 'shared') return all.filter((f) => f.mine === false);
    if (view === 'home') return all;
    return all.filter((f) => f.category === view);
    // known() reads folderById
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [all, needle, searching, view, folderId, folderById]);
  const kindsHere = CATEGORIES.flatMap((c) => c.kinds).filter((k) => scoped.some((f) => f.type === k));
  const shown = useMemo(() => {
    const list = kind === 'all' ? scoped : scoped.filter((f) => f.type === kind);
    return [...list].sort((a, b) => (sort === 'name' ? a.name.localeCompare(b.name) : touchedAt(b).localeCompare(touchedAt(a))));
  }, [scoped, kind, sort]);
  const subfolders = useMemo(
    () =>
      view === 'files' && !searching && kind === 'all'
        ? tree.filter((f) => (folderId ? f.parent_id === folderId : !known(f.parent_id))).sort((a, b) => a.name.localeCompare(b.name))
        : [],
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [tree, view, folderId, searching, kind, folderById]
  );

  // ── actions ──────────────────────────────────────────────────────────────────────────────
  /** Uploads open in a panel over the Drive (the address keeps the view and folder). */
  const showFile = (id: string | null) => {
    const qs = new URLSearchParams(params?.toString() ?? '');
    if (id) qs.set('file', id);
    else qs.delete('file');
    router.push(qs.toString() ? `/drive?${qs.toString()}` : '/drive', { scroll: false });
  };
  const open = (f: DriveFile, newTab = false) => {
    if (newTab) window.open(f.open_url, '_blank', 'noopener');
    else if (f.type === 'upload') showFile(f.id);
    else router.push(f.open_url);
  };
  const upgrade = () => window.dispatchEvent(new CustomEvent('open-pricing-modal'));
  /** A folder appears at once with a free name; the rename box opens on it (Esc keeps the name). */
  const newFolder = () => {
    const parentId = view === 'files' ? folderId : null;
    const taken = new Set(tree.filter((f) => (f.parent_id ?? null) === parentId).map((f) => f.name.toLowerCase()));
    const base = t('untitled_folder');
    let name = base;
    for (let n = 2; taken.has(name.toLowerCase()); n += 1) name = `${base} ${n}`;
    createFolder.mutate({ name, parentId }, { onSuccess: (f) => setNaming({ folder: f }) });
  };
  const keyOf = (f: DriveFile) => `${f.type}:${f.id}`;
  const selectedFiles = useMemo(() => shown.filter((f) => selectedKeys.has(keyOf(f))), [shown, selectedKeys]);
  const toggleSelect = useCallback((f: DriveFile) => {
    const k = `${f.type}:${f.id}`;
    setSelectedKeys((prev) => {
      const next = new Set(prev);
      if (next.has(k)) next.delete(k);
      else next.add(k);
      return next;
    });
  }, []);
  const clearSelection = useCallback(() => setSelectedKeys(new Set()), []);
  const openQuickLook = useCallback(
    (f: DriveFile) => {
      const idx = shown.findIndex((item) => item.id === f.id && item.type === f.type);
      if (idx >= 0) setQuickLookIndex(idx);
    },
    [shown]
  );
  const askAiAbout = useCallback(
    (targets: DriveFile[]) => {
      if (!targets.length) return;
      router.push(`/chat?prompt=${encodeURIComponent(buildAskSelectedPrompt(targets))}`);
    },
    [router]
  );

  // RustyFiles-style keyboard shortcuts: Space opens Quick Look, Escape clears selection.
  useEffect(() => {
    if (quickLookIndex !== null || naming || moving || openFileId || templatesOpen) return;
    const onKey = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || (e.target as HTMLElement | null)?.isContentEditable) return;
      if (e.key === ' ' && shown.length > 0) {
        e.preventDefault();
        const target = selectedFiles[0] ?? shown[0];
        openQuickLook(target);
      } else if (e.key === 'Escape' && selectedKeys.size > 0) {
        clearSelection();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [quickLookIndex, naming, moving, openFileId, templatesOpen, shown, selectedFiles, selectedKeys.size, openQuickLook, clearSelection]);

  const moveWithUndo = (file: DriveFile, target: string | null) => {
    const prevFolder = known(file.folder_id) ? file.folder_id : null;
    if (prevFolder === target) return;
    move.mutate(
      { items: [file], folderId: target },
      {
        onSuccess: () =>
          toast.success(t('moved', { name: file.name, folder: target ? folderById.get(target)?.name ?? '' : t('my_files') }), {
            action: {
              label: t('undo'),
              onClick: () => move.mutate({ items: [file], folderId: prevFolder }),
            },
          }),
      }
    );
  };

  const fileActions: FileActions = {
    open,
    quickLook: openQuickLook,
    isSelected: (f) => selectedKeys.has(keyOf(f)),
    toggleSelect,
    copyLink: (f) =>
      void navigator.clipboard.writeText(`${window.location.origin}${f.open_url}`).then(
        () => toast.success(t('link_copied')),
        () => toast.error(t('link_copy_failed'))
      ),
    moveTo: (f) => setMoving({ file: f }),
    download: (f) => {
      const download = () => {
        const work = startWork(t('preparing', { name: f.name }));
        void downloadFile(f, projectId).then(
          () => work.done(),
          (e: unknown) => work.fail(t('download_failed', { reason: message(e) }), download)
        );
      };
      download();
    },
    sync: (f) => {
      if (syncLocked) return upgrade();
      const s = SYNCABLE[f.type];
      if (!s) return;
      const qs = new URLSearchParams({ new: 'export', type: s.type, format: s.format, name: f.name, ...(f.type === 'app' ? { app_id: f.id } : { file_id: f.id }) });
      router.push(`/drives?${qs.toString()}`);
    },
    syncLocked,
    syncable: (f) => !!SYNCABLE[f.type],
  };

  const dropOn = (e: DragEvent, target: string | null) => {
    let data: { kind: 'file' | 'folder'; id: string; type?: string };
    try {
      data = JSON.parse(e.dataTransfer.getData(DRAG_TYPE));
    } catch {
      return;
    }
    if (data.kind === 'folder') {
      if (data.id === target) return;
      moveFolder.mutate({ id: data.id, parentId: target });
      return;
    }
    const file = all.find((f) => f.id === data.id && f.type === data.type);
    if (!file || file.folder_id === target) return;
    moveWithUndo(file, target);
  };
  const folderActions: FolderActions = {
    open: (f) => go({ folder: f.id }),
    rename: (f) => setNaming({ folder: f }),
    moveTo: (f) => setMoving({ folder: f }),
    remove: (f) => {
      deleteFolder.mutate(f);
      if (folderId === f.id) go({ folder: f.parent_id });
    },
    drop: dropOn,
  };

  /** New things land in the folder being looked at. */
  const fileInto = async (type: FolderAsset, id: string) => {
    if (folderId && view === 'files') await folderService.file(type, id, folderId, projectId).catch(() => undefined);
  };
  const create = async (what: DriveKind) => {
    try {
      if (what === 'doc') {
        const item = await documentStore.create(blankDocument(), projectId);
        await fileInto('office_file', item.id);
        router.push(`/docs/${encodeURIComponent(item.id)}`);
      } else if (what === 'slides') {
        const item = await presentationStore.create(blankPresentation(), projectId);
        await fileInto('office_file', item.id);
        router.push(`/slides/${encodeURIComponent(item.id)}`);
      } else if (what === 'sheet') {
        const item = await workbookService.create({ title: t('untitled_sheet'), project_id: projectId });
        await fileInto('sheet', item.id);
        router.push(`/sheets/${encodeURIComponent(item.id)}`);
      } else if (what === 'notebook') {
        const item = await notebookService.create({ title: t('untitled_notebook'), project_id: projectId });
        await fileInto('notebook', item.id);
        router.push(`/notebooks/${encodeURIComponent(item.id)}`);
      } else if (what === 'recording') {
        openRecorder();
      } else {
        const where: Partial<Record<DriveKind, string>> = {
          query: '/query-editor',
          chart: '/chart-designer',
          dashboard: '/dashboards',
          app: '/apps',
          recipe: '/prepare',
          pipeline: '/pipelines/new',
          alert: '/alerts?new=1',
          model: '/models',
          decision: '/models?tab=decisions&new=1',
        };
        router.push(where[what] ?? '/drive');
      }
    } catch (e) {
      toast.error(t('create_failed', { reason: message(e) }));
    }
  };

  // "+ New" in the header opens Drive with ?new=<kind>: the same create, then the editor.
  const asked = params?.get('new') as DriveKind | null;
  const handledNew = useRef<string | null>(null);
  useEffect(() => {
    if (!asked || !(asked in KINDS) || handledNew.current === asked) return;
    handledNew.current = asked;
    router.replace('/drive');
    void create(asked);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once per ?new= request
  }, [asked]);

  const upload = async (list: FileList | File[]) => {
    const all = Array.from(list);
    // Office files open in their editors; everything else is triaged by Files (tables → datasets,
    // documents → searchable knowledge, forms → fields to review).
    const rest = all.filter((file) => !opensInEditor(file.name));
    for (const file of all.filter((x) => opensInEditor(x.name))) {
      const lower = file.name.toLowerCase();
      try {
        let made: { type: FolderAsset; id: string; url: string } | null = null;
        if (lower.endsWith('.docx')) {
          const doc = await importDocx(file);
          if (doc) {
            const item = await documentStore.create(doc, projectId);
            made = { type: 'office_file', id: item.id, url: `/docs/${item.id}` };
          }
        } else if (lower.endsWith('.pptx')) {
          const deck = await importPptx(file);
          if (deck) {
            const item = await presentationStore.create(deck, projectId);
            made = { type: 'office_file', id: item.id, url: `/slides/${item.id}` };
          }
        } else {
          const item = await workbookService.importXlsx(file, projectId);
          made = { type: 'sheet', id: item.id, url: `/sheets/${item.id}` };
        }
        if (made) {
          await fileInto(made.type, made.id);
          const url = made.url;
          toast.success(t('uploaded', { name: file.name }), { action: { label: t('open'), onClick: () => router.push(url) } });
        }
      } catch (e) {
        toast.error(t('upload_failed', { name: file.name, reason: message(e) }));
      }
    }
    if (rest.length) {
      const pending = toast.loading(t('uploading', { count: rest.length }));
      try {
        const { items } = await filesService.upload(rest, projectId, view === 'files' ? folderId : null);
        const ok = items.filter((i) => !i.error);
        items.filter((i) => i.error).forEach((i) => toast.error(t('upload_failed', { name: i.name, reason: i.error! })));
        if (ok.length) {
          const first = ok[0];
          toast.success(ok.length === 1 ? t('uploaded_reading', { name: first.name }) : t('uploaded_many', { count: ok.length }), {
            id: pending,
            action: { label: t('open'), onClick: () => showFile(first.id) },
          });
        } else toast.dismiss(pending);
      } catch (e) {
        toast.error(t('upload_failed', { name: rest.map((f) => f.name).join(', '), reason: message(e) }), { id: pending });
      }
    }
    refresh();
  };

  // ── rendering ────────────────────────────────────────────────────────────────────────────
  const loading = files.isPending && !files.data;
  const title = searching
    ? t('search_results')
    : view === 'home'
      ? t('home')
      : view === 'shared'
        ? t('shared')
        : view === 'bin'
          ? t('bin')
          : view === 'files'
          ? t('my_files')
          : CATEGORIES.find((c) => c.key === view)?.label ?? t('home');
  const recent = useMemo(() => [...all].sort((a, b) => touchedAt(b).localeCompare(touchedAt(a))).slice(0, 12), [all]);
  const rootFolders = tree.filter((f) => !known(f.parent_id)).sort((a, b) => a.name.localeCompare(b.name));

  const newMenu = (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button>
          <Plus /> {t('new')} <ChevronDown className="opacity-70" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-56">
        <DropdownMenuItem onSelect={() => newFolder()}>
          <FolderPlus /> {t('new_folder')}
        </DropdownMenuItem>
        {CATEGORIES.map((c) => {
          const kinds = c.kinds.filter((k) => available.has(k) || ['doc', 'sheet', 'slides', 'recording', 'notebook'].includes(k));
          if (!kinds.length) return null;
          return (
            <div key={c.key}>
              <DropdownMenuSeparator />
              <DropdownMenuLabel className="text-xs text-muted-foreground">{c.label}</DropdownMenuLabel>
              {kinds.map((k) => {
                const Icon = KINDS[k].icon;
                return (
                  <DropdownMenuItem key={k} onSelect={() => void create(k)}>
                    <Icon /> {KINDS[k].label}
                  </DropdownMenuItem>
                );
              })}
            </div>
          );
        })}
        <DropdownMenuSeparator />
        <DropdownMenuItem onSelect={() => router.push('/board')}>
          <PenTool /> {t('new_board')}
        </DropdownMenuItem>
        {isEnterpriseEdition() ? (
          <DropdownMenuItem onSelect={() => router.push('/capture')}>
            <Camera /> {t('scan_receipt')}
          </DropdownMenuItem>
        ) : null}
      </DropdownMenuContent>
    </DropdownMenu>
  );

  const fileList = (list: DriveFile[], withLocation = false) =>
    layout === 'grid' ? (
      <ul className="m-0 grid list-none grid-cols-[repeat(auto-fill,minmax(12rem,1fr))] gap-3 p-0">
        {list.map((f) => (
          <FileCard key={`${f.type}:${f.id}`} file={f} actions={fileActions} location={withLocation ? locationOf(f) : null} />
        ))}
      </ul>
    ) : (
      <FileTable
        files={list}
        folders={[]}
        counts={counts}
        fileActions={fileActions}
        folderActions={folderActions}
        sort={sort}
        onSort={setSort}
        locationOf={withLocation ? locationOf : undefined}
      />
    );

  const skeleton =
    layout === 'grid' ? (
      <div className="grid grid-cols-[repeat(auto-fill,minmax(12rem,1fr))] gap-3" aria-busy="true">
        {Array.from({ length: 8 }, (_, i) => (
          <Skeleton key={i} className="h-28" />
        ))}
      </div>
    ) : (
      <div className="flex flex-col gap-2" aria-busy="true">
        {Array.from({ length: 8 }, (_, i) => (
          <Skeleton key={i} className="h-10" />
        ))}
      </div>
    );

  const quickStart = (
    <ul className="m-0 grid list-none grid-cols-[repeat(auto-fill,minmax(9.5rem,1fr))] gap-3 p-0">
      {(['doc', 'sheet', 'slides', 'notebook', 'dashboard'] as DriveKind[]).map((k) => (
        <li key={k}>
          <button
            type="button"
            className="flex w-full cursor-pointer items-center gap-3 rounded-lg border bg-card p-3 text-left text-sm font-medium hover:border-primary/60 hover:bg-muted/40"
            onClick={() => void create(k)}
          >
            <KindTile type={k} />
            {KINDS[k].label}
          </button>
        </li>
      ))}
    </ul>
  );

  const body = () => {
    if (view === 'bin') return <DriveBin projectId={projectId} onRestored={refresh} />;
    if (loading) return skeleton;
    if (files.error && !files.data)
      return (
        <div role="alert" className="flex flex-col items-start gap-2 text-sm">
          {t('load_failed', { reason: message(files.error) })}
          <Button size="sm" variant="outline" onClick={() => void files.refetch()}>
            <RefreshCw /> {t('retry')}
          </Button>
        </div>
      );
    if (view === 'home' && !searching) {
      if (!all.length && !tree.length)
        return (
          <div className="flex flex-col gap-4 rounded-lg border border-dashed p-6">
            <div>
              <h2 className="m-0 text-base font-semibold">{t('empty_title')}</h2>
              <p className="m-0 text-sm text-muted-foreground">{t('empty_body')}</p>
            </div>
            {quickStart}
          </div>
        );
      return (
        <>
          {toReview.length ? (
            <Section title={t('to_review', { count: toReview.length })}>
              <ul className="m-0 grid list-none gap-2 p-0 sm:grid-cols-2">
                {toReview.slice(0, 6).map((x) => (
                  <li key={x.id}>
                    <button type="button" onClick={() => x.file && showFile(x.file.id)}
                      className="flex w-full items-center gap-3 rounded-lg border p-3 text-left hover:bg-muted/60">
                      <ScanText className="size-4 shrink-0 text-amber-600" aria-hidden="true" />
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-sm font-medium">{x.file?.name}</span>
                        <span className="block truncate text-xs text-muted-foreground">
                          {[x.template?.name, x.checks.some((c) => c.ok === false) ? t('check_failed') : null].filter(Boolean).join(' · ')}
                        </span>
                      </span>
                    </button>
                  </li>
                ))}
              </ul>
            </Section>
          ) : null}
          <Section title={t('start_new')}>{quickStart}</Section>
          {rootFolders.length ? (
            <Section
              title={t('folders')}
              action={
                <Button variant="link" size="sm" onClick={() => go({ view: 'files' })}>
                  {t('see_all')}
                </Button>
              }
            >
              <ul className="m-0 grid list-none grid-cols-[repeat(auto-fill,minmax(12rem,1fr))] gap-3 p-0">
                {rootFolders.slice(0, 8).map((f) => (
                  <FolderCard key={f.id} folder={f} count={counts[f.id] ?? 0} actions={folderActions} />
                ))}
              </ul>
            </Section>
          ) : null}
          <Section title={t('recent')}>{fileList(recent, true)}</Section>
        </>
      );
    }
    if (!shown.length && !subfolders.length)
      return (
        <p className="m-0 rounded-lg border border-dashed p-6 text-center text-sm text-muted-foreground">
          {searching
            ? t('no_match', { q: search.trim() })
            : view === 'files'
              ? t('empty_folder')
              : view === 'shared'
                ? t('empty_shared')
                : t('empty_category')}
        </p>
      );
    if (layout === 'list')
      return (
        <FileTable
          files={shown}
          folders={subfolders}
          counts={counts}
          fileActions={fileActions}
          folderActions={folderActions}
          sort={sort}
          onSort={setSort}
          locationOf={view === 'files' && !searching ? undefined : locationOf}
        />
      );
    return (
      <>
        {subfolders.length ? (
          <Section title={t('folders')}>
            <ul className="m-0 grid list-none grid-cols-[repeat(auto-fill,minmax(12rem,1fr))] gap-3 p-0">
              {subfolders.map((f) => (
                <FolderCard key={f.id} folder={f} count={counts[f.id] ?? 0} actions={folderActions} />
              ))}
            </ul>
          </Section>
        ) : null}
        {shown.length ? (
          <Section title={subfolders.length ? t('files') : ''}>{fileList(shown, view !== 'files' || searching)}</Section>
        ) : null}
      </>
    );
  };

  const crumbs = view === 'files' && !searching ? pathOf(folderId) : [];

  return (
    <div className="flex h-full min-h-0 bg-background text-foreground">
      <DriveRail
        view={view}
        folderId={folderId}
        folders={tree}
        available={available}
        syncLocked={syncLocked}
        onGo={go}
        onDrop={dropOn}
        onSync={() => (syncLocked ? upgrade() : router.push('/drives'))}
      />
      <section
        aria-label={title}
        className="relative min-w-0 flex-1 overflow-y-auto"
        onDragOver={(e) => {
          if (!e.dataTransfer.types.includes('Files')) return;
          e.preventDefault();
          setDropping(true);
        }}
        onDragLeave={(e) => e.currentTarget === e.target && setDropping(false)}
        onDrop={(e) => {
          if (!e.dataTransfer.files.length) return;
          e.preventDefault();
          setDropping(false);
          void upload(e.dataTransfer.files);
        }}
      >
        <div className="flex w-full flex-col gap-5 p-4 sm:p-6">
          <header className="flex flex-wrap items-center justify-between gap-3">
            <nav aria-label={t('location')} className="flex min-w-0 items-center gap-1">
              {crumbs.length ? (
                <>
                  <CrumbButton label={t('my_files')} onClick={() => go({ view: 'files' })} onDrop={(e) => dropOn(e, null)} />
                  {crumbs.map((c, i) => (
                    <span key={c.id} className="flex min-w-0 items-center gap-1">
                      <ChevronRight className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
                      {i === crumbs.length - 1 ? (
                        <h1 className="m-0 truncate text-xl font-semibold" aria-current="page">{c.name}</h1>
                      ) : (
                        <CrumbButton label={c.name} onClick={() => go({ folder: c.id })} onDrop={(e) => dropOn(e, c.id)} />
                      )}
                    </span>
                  ))}
                </>
              ) : (
                <h1 className="m-0 text-xl font-semibold">{title}</h1>
              )}
            </nav>
            <div className="flex items-center gap-2">
              <Button variant="outline" onClick={() => uploadRef.current?.click()}>
                <Upload /> {t('upload')}
              </Button>
              <input
                ref={uploadRef}
                type="file"
                multiple
                accept={UPLOADS}
                className="hidden"
                onChange={(e) => {
                  if (e.target.files?.length) void upload(e.target.files);
                  e.target.value = '';
                }}
              />
              {ee && view === 'uploads' && (
                <Button variant="outline" onClick={() => setTemplatesOpen(true)}>
                  <ScanText /> {t('reading_templates')}
                </Button>
              )}
              {newMenu}
            </div>
          </header>

          <MobileViews view={view} available={available} onGo={go} />

          <div className="flex flex-wrap items-center gap-2">
            <div className="relative min-w-56 flex-1 sm:max-w-sm">
              <Search className="absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
              <Input
                aria-label={t('search')}
                placeholder={t('search')}
                className="pl-8"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                onKeyDown={(e) => e.key === 'Escape' && setSearch('')}
              />
            </div>
            {view !== 'home' || searching ? (
              kindsHere.length > 1 ? (
                <div role="group" aria-label={t('filter_kind')} className="flex flex-wrap items-center gap-1">
                  {(['all', ...kindsHere] as const).map((k) => (
                    <button
                      key={k}
                      type="button"
                      aria-pressed={kind === k}
                      className={cn(
                        'h-7 cursor-pointer rounded-full border px-3 text-xs font-medium transition-colors',
                        kind === k ? 'border-primary bg-primary/10 text-foreground' : 'bg-background text-muted-foreground hover:bg-muted'
                      )}
                      onClick={() => setKind(k)}
                    >
                      {k === 'all' ? t('all') : KINDS[k].plural}
                    </button>
                  ))}
                </div>
              ) : null
            ) : null}
            <div className="ml-auto flex items-center gap-2">
              {files.isFetching && files.data ? <RefreshCw className="size-3.5 animate-spin text-muted-foreground" aria-label={t('refreshing')} /> : null}
              <Segmented<Layout>
                size="sm"
                label={t('layout')}
                value={layout}
                onChange={setLayout}
                options={[
                  { value: 'grid', label: <LayoutGrid className="size-4" aria-label={t('grid')} /> },
                  { value: 'list', label: <List className="size-4" aria-label={t('list')} /> },
                ]}
              />
            </div>
          </div>

          {dropping ? (
            <p role="status" className="m-0 rounded-lg border-2 border-dashed border-ring p-6 text-center text-sm text-muted-foreground">
              {t('drop_here')}
            </p>
          ) : null}

          {selectedFiles.length > 0 ? (
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-primary/30 bg-primary/5 px-3 py-2 text-sm">
              <span className="font-medium">{t('selected_count', { count: selectedFiles.length })}</span>
              <div className="flex flex-wrap items-center gap-2">
                <Button size="sm" onClick={() => askAiAbout(selectedFiles)}>
                  <Sparkles className="size-3.5" />
                  {t('ask_ai_selected')}
                </Button>
                {selectedFiles.length === 1 ? (
                  <Button size="sm" variant="outline" onClick={() => openQuickLook(selectedFiles[0])}>
                    <Eye className="size-3.5" />
                    {t('quick_look')}
                  </Button>
                ) : null}
                <Button size="sm" variant="ghost" onClick={clearSelection}>
                  <X className="size-3.5" />
                  {t('clear_selection')}
                </Button>
              </div>
            </div>
          ) : null}

          {body()}
        </div>
      </section>

      <NameDialog
        open={!!naming}
        title={naming?.folder ? t('rename_folder') : t('new_folder')}
        initial={naming?.folder?.name ?? t('untitled_folder')}
        submitLabel={naming?.folder ? t('rename') : t('create')}
        onClose={() => setNaming(null)}
        onSubmit={(name) =>
          naming?.folder
            ? renameFolder.mutate({ id: naming.folder.id, name })
            : createFolder.mutate({ name, parentId: view === 'files' ? folderId : null })
        }
      />
      <MoveDialog
        open={!!moving}
        name={moving?.file?.name ?? moving?.folder?.name ?? ''}
        folders={tree}
        current={moving?.file ? (known(moving.file.folder_id) ? moving.file.folder_id : null) : (moving?.folder?.parent_id ?? null)}
        exclude={moving?.folder?.id ?? null}
        onClose={() => setMoving(null)}
        onMove={(target) => {
          if (moving?.file) moveWithUndo(moving.file, target);
          else if (moving?.folder) moveFolder.mutate({ id: moving.folder.id, parentId: target });
        }}
      />
      <FilePanel fileId={openFileId} projectId={projectId} onClose={() => showFile(null)} />
      <TemplatesSheet open={templatesOpen} projectId={projectId} onClose={() => setTemplatesOpen(false)} />
      <QuickLookModal
        files={shown}
        index={quickLookIndex}
        locationOf={locationOf}
        onIndexChange={setQuickLookIndex}
        onClose={() => setQuickLookIndex(null)}
        onOpen={open}
        onDownload={fileActions.download}
        onAskAi={askAiAbout}
      />
    </div>
  );
}

function CrumbButton({ label, onClick, onDrop }: Readonly<{ label: string; onClick: () => void; onDrop: (e: DragEvent) => void }>) {
  const drop = useDropTarget(onDrop);
  return (
    <button
      type="button"
      className={cn(
        'cursor-pointer truncate rounded-md border-0 bg-transparent px-1.5 py-0.5 text-xl font-semibold text-muted-foreground hover:bg-muted hover:text-foreground',
        drop.over && 'bg-primary/10 text-foreground'
      )}
      onClick={onClick}
      {...drop.props}
    >
      {label}
    </button>
  );
}

function RailItem({
  active,
  icon,
  label,
  onClick,
  onDrop,
  depth = 0,
  trailing,
  toggle,
}: Readonly<{
  active: boolean;
  icon: ReactNode;
  label: string;
  onClick: () => void;
  onDrop?: (e: DragEvent) => void;
  depth?: number;
  trailing?: ReactNode;
  toggle?: ReactNode;
}>) {
  const drop = useDropTarget(onDrop ?? (() => undefined));
  return (
    <li className="flex items-center" style={{ paddingLeft: depth ? `${depth * 0.75}rem` : undefined }}>
      {toggle}
      <button
        type="button"
        aria-current={active ? 'page' : undefined}
        className={cn(
          'flex min-w-0 flex-1 cursor-pointer items-center gap-2 rounded-md border-0 bg-transparent px-2 py-1.5 text-left text-sm text-foreground hover:bg-muted [&_svg]:size-4 [&_svg]:shrink-0 [&_svg]:text-muted-foreground',
          active && 'bg-primary/10 font-medium [&_svg]:text-primary',
          drop.over && 'bg-primary/10 outline outline-1 outline-primary'
        )}
        onClick={onClick}
        {...(onDrop ? drop.props : {})}
      >
        {icon}
        <span className="truncate">{label}</span>
        {trailing ? <span className="ml-auto">{trailing}</span> : null}
      </button>
    </li>
  );
}

function DriveRail({
  view,
  folderId,
  folders,
  available,
  syncLocked,
  onGo,
  onDrop,
  onSync,
}: Readonly<{
  view: View;
  folderId: string | null;
  folders: Folder[];
  available: Set<DriveKind>;
  syncLocked: boolean;
  onGo: (next: { view?: View; folder?: string | null }) => void;
  onDrop: (e: DragEvent, folderId: string | null) => void;
  onSync: () => void;
}>) {
  const t = useTranslations('drive');
  const router = useRouter();
  const [open, setOpen] = useState<Set<string>>(() => new Set());
  const known = new Set(folders.map((f) => f.id));
  const childrenOf = (parent: string | null) =>
    folders.filter((f) => (parent ? f.parent_id === parent : !f.parent_id || !known.has(f.parent_id))).sort((a, b) => a.name.localeCompare(b.name));
  // The open folder's ancestors stay expanded.
  const ancestors = new Set<string>();
  {
    let cur = folders.find((f) => f.id === folderId);
    while (cur?.parent_id && !ancestors.has(cur.parent_id)) {
      ancestors.add(cur.parent_id);
      cur = folders.find((f) => f.id === cur?.parent_id);
    }
  }
  const tree = (parent: string | null, depth: number): ReactNode =>
    childrenOf(parent).map((f) => {
      const kids = childrenOf(f.id);
      const expanded = open.has(f.id) || ancestors.has(f.id);
      return (
        <div key={f.id}>
          <RailItem
            depth={depth}
            active={view === 'files' && folderId === f.id}
            icon={<FolderIcon />}
            label={f.name}
            onClick={() => onGo({ folder: f.id })}
            onDrop={(e) => onDrop(e, f.id)}
            toggle={
              kids.length ? (
                <button
                  type="button"
                  aria-label={expanded ? t('collapse', { name: f.name }) : t('expand', { name: f.name })}
                  aria-expanded={expanded}
                  className="flex size-5 shrink-0 cursor-pointer items-center justify-center rounded border-0 bg-transparent text-muted-foreground hover:bg-muted"
                  onClick={() =>
                    setOpen((s) => {
                      const n = new Set(s);
                      if (n.has(f.id)) n.delete(f.id);
                      else n.add(f.id);
                      return n;
                    })
                  }
                >
                  {expanded ? <ChevronDown className="size-3.5" /> : <ChevronRight className="size-3.5" />}
                </button>
              ) : (
                <span className="w-5 shrink-0" />
              )
            }
          />
          {kids.length && expanded ? <ul className="m-0 list-none p-0">{tree(f.id, depth + 1)}</ul> : null}
        </div>
      );
    });
  return (
    <aside aria-label={t('drive')} className="hidden w-60 shrink-0 flex-col gap-4 overflow-y-auto border-r bg-background p-3 md:flex">
      <ul className="m-0 flex list-none flex-col gap-0.5 p-0">
        <RailItem active={view === 'home'} icon={<Clock />} label={t('home')} onClick={() => onGo({ view: 'home' })} />
        <RailItem
          active={view === 'files' && !folderId}
          icon={<HardDrive />}
          label={t('my_files')}
          onClick={() => onGo({ view: 'files' })}
          onDrop={(e) => onDrop(e, null)}
        />
        {tree(null, 1)}
        <RailItem active={view === 'shared'} icon={<Users />} label={t('shared')} onClick={() => onGo({ view: 'shared' })} />
        <RailItem active={view === 'bin'} icon={<Trash2 />} label={t('bin')} onClick={() => onGo({ view: 'bin' })} />
      </ul>
      {/* The Office apps live here, not in the sidebar: one click from Drive, each opening on its own files. */}
      <div className="flex flex-col gap-0.5">
        <h2 className="m-0 px-2 pb-1 text-xs font-medium text-muted-foreground">{t('apps_heading')}</h2>
        <ul className="m-0 flex list-none flex-col gap-0.5 p-0">
          {OFFICE_APPS.map((a) => (
            <RailItem key={a.href} active={false} icon={<a.icon />} label={t(a.label)} onClick={() => router.push(a.href)} />
          ))}
        </ul>
      </div>
      <div className="flex flex-col gap-0.5">
        <h2 className="m-0 px-2 pb-1 text-xs font-medium text-muted-foreground">{t('by_kind')}</h2>
        <ul className="m-0 flex list-none flex-col gap-0.5 p-0">
          {CATEGORIES.filter((c) => c.kinds.some((k) => available.has(k))).map((c) => {
            const Icon = KINDS[c.kinds[0]].icon;
            return <RailItem key={c.key} active={view === c.key} icon={<Icon />} label={c.label} onClick={() => onGo({ view: c.key })} />;
          })}
        </ul>
      </div>
      <ul className="m-0 mt-auto flex list-none flex-col gap-0.5 border-t p-0 pt-3">
        <RailItem
          active={false}
          icon={<RefreshCw />}
          label={t('sync')}
          onClick={onSync}
          trailing={syncLocked ? <Gem className="size-3.5 text-primary" aria-label={t('pro_feature')} /> : null}
        />
      </ul>
    </aside>
  );
}

/** Docs, Sheets, Slides and Board: opened from Drive's rail. */
const OFFICE_APPS = [
  { href: '/docs', label: 'app_docs', icon: KINDS.doc.icon },
  { href: '/sheets', label: 'app_sheets', icon: KINDS.sheet.icon },
  { href: '/slides', label: 'app_slides', icon: KINDS.slides.icon },
  { href: '/board', label: 'app_board', icon: PenTool },
] as const;

/** Phones: the rail's places as one row of choices. */
function MobileViews({ view, available, onGo }: Readonly<{ view: View; available: Set<DriveKind>; onGo: (next: { view?: View }) => void }>) {
  const t = useTranslations('drive');
  const options: { key: View; label: string }[] = [
    { key: 'home', label: t('home') },
    { key: 'files', label: t('my_files') },
    { key: 'shared', label: t('shared') },
    ...CATEGORIES.filter((c) => c.kinds.some((k) => available.has(k))).map((c) => ({ key: c.key as View, label: c.label })),
  ];
  return (
    <div className="-mx-1 flex gap-1 overflow-x-auto px-1 md:hidden" role="tablist" aria-label={t('drive')}>
      {options.map((o) => (
        <button
          key={o.key}
          type="button"
          role="tab"
          aria-selected={view === o.key}
          className={cn(
            'h-8 shrink-0 cursor-pointer rounded-full border px-3 text-sm',
            view === o.key ? 'border-primary bg-primary/10 font-medium' : 'bg-background text-muted-foreground'
          )}
          onClick={() => onGo({ view: o.key })}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}
