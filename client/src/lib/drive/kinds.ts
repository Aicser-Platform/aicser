import {
  Bell,
  LibraryBig,
  FileUp,
  Blocks,
  BookOpen,
  ChartColumn,
  Code2,
  FileText,
  FlaskConical,
  LayoutDashboard,
  type LucideIcon,
  Presentation,
  Route,
  Sheet,
  Video,
  Wrench,
  Zap,
} from 'lucide-react';

/** Icons match the sidebar's (components/app-shell/navIcons.ts). */
/** Every kind of file the Drive shows (server: src/modules/workspace/sources.py). */
export type DriveKind =
  | 'doc'
  | 'slides'
  | 'sheet'
  | 'recording'
  | 'notebook'
  | 'query'
  | 'chart'
  | 'dashboard'
  | 'app'
  | 'recipe'
  | 'pipeline'
  | 'alert'
  | 'model'
  | 'decision'
  | 'upload'
  | 'knowledge';

export type DriveCategory = 'office' | 'uploads' | 'analyze' | 'data' | 'automate' | 'predict';

/** A standard file a kind downloads as. */
export type DriveFormat = { key: string; label: string; ext: string };

export interface KindInfo {
  label: string;
  plural: string;
  icon: LucideIcon;
  /** Icon tile: the type's colour on a light tint (Office keeps its own tokens). */
  tile: string;
  category: DriveCategory;
  formats: DriveFormat[];
}

const f = (key: string, label: string, ext = key): DriveFormat => ({ key, label, ext });

export const KINDS: Record<DriveKind, KindInfo> = {
  doc: { label: 'Document', plural: 'Docs', icon: FileText, tile: 'bg-file-doc/10 text-file-doc', category: 'office',
    formats: [f('docx', 'Word (.docx)')] },
  sheet: { label: 'Spreadsheet', plural: 'Sheets', icon: Sheet, tile: 'bg-file-sheet/10 text-file-sheet', category: 'office',
    formats: [f('xlsx', 'Excel (.xlsx)')] },
  slides: { label: 'Presentation', plural: 'Slides', icon: Presentation, tile: 'bg-file-slides/10 text-file-slides',
    category: 'office', formats: [f('pptx', 'PowerPoint (.pptx)')] },
  recording: { label: 'Recording', plural: 'Recordings', icon: Video, category: 'office',
    tile: 'bg-red-500/10 text-red-600 dark:text-red-400', formats: [f('original', 'Video', '')] },
  notebook: { label: 'Notebook', plural: 'Notebooks', icon: BookOpen, category: 'analyze',
    tile: 'bg-violet-500/10 text-violet-600 dark:text-violet-400', formats: [f('ipynb', 'Jupyter (.ipynb)')] },
  query: { label: 'SQL query', plural: 'SQL queries', icon: Code2, category: 'analyze',
    tile: 'bg-sky-500/10 text-sky-700 dark:text-sky-400', formats: [f('sql', 'SQL (.sql)')] },
  chart: { label: 'Chart', plural: 'Charts', icon: ChartColumn, category: 'analyze',
    tile: 'bg-indigo-500/10 text-indigo-600 dark:text-indigo-400', formats: [f('json', 'Chart definition (.json)')] },
  dashboard: { label: 'Dashboard', plural: 'Dashboards', icon: LayoutDashboard, category: 'analyze',
    tile: 'bg-teal-500/10 text-teal-700 dark:text-teal-400', formats: [f('json', 'Dashboard definition (.json)')] },
  app: { label: 'App', plural: 'Apps', icon: Blocks, category: 'data',
    tile: 'bg-amber-500/10 text-amber-700 dark:text-amber-400', formats: [f('zip', 'App and its data (.zip)')] },
  recipe: { label: 'Prep recipe', plural: 'Prep recipes', icon: Wrench, category: 'data',
    tile: 'bg-lime-500/10 text-lime-700 dark:text-lime-400', formats: [f('json', 'Recipe (.json)')] },
  pipeline: { label: 'Pipeline', plural: 'Pipelines', icon: Route, category: 'data',
    tile: 'bg-cyan-500/10 text-cyan-700 dark:text-cyan-400', formats: [f('yaml', 'Pipeline (.yaml)')] },
  alert: { label: 'Alert', plural: 'Alerts', icon: Bell, category: 'automate',
    tile: 'bg-rose-500/10 text-rose-600 dark:text-rose-400', formats: [f('json', 'Alert rule (.json)')] },
  model: { label: 'Model', plural: 'Models', icon: FlaskConical, category: 'predict',
    tile: 'bg-fuchsia-500/10 text-fuchsia-600 dark:text-fuchsia-400', formats: [f('json', 'Model card (.json)')] },
  decision: { label: 'Decision', plural: 'Decisions', icon: Zap, category: 'predict',
    tile: 'bg-slate-500/10 text-slate-700 dark:text-slate-300', formats: [f('json', 'Decision (.json)')] },
  upload: { label: 'Uploaded file', plural: 'Uploads', icon: FileUp, category: 'uploads',
    tile: 'bg-orange-500/10 text-orange-700 dark:text-orange-400', formats: [f('original', 'Original file', '')] },
  knowledge: { label: 'Knowledge document', plural: 'Knowledge', icon: LibraryBig, category: 'uploads',
    tile: 'bg-emerald-500/10 text-emerald-700 dark:text-emerald-400', formats: [f('original', 'Original file', '')] },
};

export const CATEGORIES: { key: DriveCategory; label: string; kinds: DriveKind[] }[] = [
  { key: 'office', label: 'Office', kinds: ['doc', 'sheet', 'slides', 'recording'] },
  { key: 'uploads', label: 'Uploads', kinds: ['upload', 'knowledge'] },
  { key: 'analyze', label: 'Analyze', kinds: ['dashboard', 'chart', 'query', 'notebook'] },
  { key: 'data', label: 'Data', kinds: ['app', 'recipe', 'pipeline'] },
  { key: 'automate', label: 'Automate', kinds: ['alert'] },
  { key: 'predict', label: 'Predict', kinds: ['model', 'decision'] },
];

export const isKind = (v: string): v is DriveKind => v in KINDS;
