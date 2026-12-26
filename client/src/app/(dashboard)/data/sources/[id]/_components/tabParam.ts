import { SEMANTIC_SECTIONS, type SemanticSection } from '@/lib/semantic/readiness';

export type DetailTabKey =
  | 'overview'
  | 'schema'
  | 'prepare'
  | 'semantic'
  | 'access'
  | 'permissions'
  | 'row-filters'
  | 'column-rules';

/** Sub-areas inside the Access tab (stable for deep links). */
export type AccessSubTab = 'sharing' | 'row-filters' | 'column-rules';

/** Sections of the semantic model editor (stable for deep links). */
export type SemanticLayerSection = SemanticSection;

const TAB_KEYS: DetailTabKey[] = [
  'overview',
  'schema',
  'prepare',
  'semantic',
  'access',
  'permissions',
  'row-filters',
  'column-rules',
];

const ACCESS_SUB_KEYS: AccessSubTab[] = ['sharing', 'row-filters', 'column-rules'];

/** The one semantic model editor for a data source. */
export function semanticLayerStudioHref(
  dataSourceId: string,
  section?: SemanticLayerSection,
): string {
  const params = new URLSearchParams();
  if (section) params.set('section', section);
  const q = params.toString();
  return `/semantic-layer/sources/${encodeURIComponent(dataSourceId)}${q ? `?${q}` : ''}`;
}

export function dataSourceAccessTabHref(dataSourceId: string, sub: AccessSubTab = 'sharing'): string {
  const params = new URLSearchParams({ tab: 'access', access: sub });
  return `/data/sources/${dataSourceId}?${params.toString()}`;
}

export function parseTabParam(raw: string | null): DetailTabKey {
  if (raw === 'permissions' || raw === 'row-filters' || raw === 'column-rules') {
    return 'access';
  }
  return TAB_KEYS.includes(raw as DetailTabKey) ? (raw as DetailTabKey) : 'overview';
}

export function parseAccessSubParam(tabRaw: string | null, accessRaw: string | null): AccessSubTab {
  if (accessRaw && ACCESS_SUB_KEYS.includes(accessRaw as AccessSubTab)) {
    return accessRaw as AccessSubTab;
  }
  if (tabRaw === 'permissions') return 'sharing';
  if (tabRaw === 'row-filters') return 'row-filters';
  if (tabRaw === 'column-rules') return 'column-rules';
  return 'sharing';
}

/** Returns null when the URL omits `section`; older section names map to where they live now. */
export function parseSemanticSectionParam(raw: string | null): SemanticLayerSection | null {
  if (!raw) return null;
  if (raw === 'entity_graph') return 'joins';
  // Time settings moved into Dimensions (time is a dimension type).
  if (raw === 'time') return 'dimensions';
  if (raw === 'preview') return 'try';
  return SEMANTIC_SECTIONS.includes(raw as SemanticLayerSection) ? (raw as SemanticLayerSection) : 'metrics';
}
