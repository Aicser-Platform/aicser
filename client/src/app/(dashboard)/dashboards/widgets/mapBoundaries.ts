/**
 * Map boundaries for the map widget, from the server (which fetches them once from Natural Earth
 * and geoBoundaries and caches them). Each set is fetched once per page and registered with
 * ECharts under a stable key; filtered views (a continent, a province's districts) register
 * their own key built from the same features.
 */
import { echarts } from '@/components/charts/echartsHost';
import { fetchApi } from '@/utils/api';
import type { GeoFeatureProps } from '../utils/geoMatch';

export type GeoFeature = { type: 'Feature'; properties: GeoFeatureProps; geometry: unknown };
export type GeoCollection = {
  type: 'FeatureCollection';
  features: GeoFeature[];
  source?: string;
  license?: string;
};

export type AdminLevel = 'ADM1' | 'ADM2' | 'ADM3' | 'ADM4' | 'ADM5';

const cache = new Map<string, Promise<GeoCollection>>();
const registered = new Set<string>();

function load(key: string, endpoint: string): Promise<GeoCollection> {
  let p = cache.get(key);
  if (!p) {
    p = fetchApi<GeoCollection>(endpoint);
    p.catch(() => cache.delete(key)); // let a later render retry
    cache.set(key, p);
  }
  return p;
}

export const loadWorld = () => load('world', 'geo/world');

export const loadCountryLevels = (iso3: string) =>
  fetchApi<{ country: string; levels: AdminLevel[] }>(`geo/countries/${encodeURIComponent(iso3)}/levels`);

export const loadAdmin = (iso3: string, level: AdminLevel) =>
  load(`${iso3}_${level}`, `geo/countries/${encodeURIComponent(iso3)}/${level}`);

function finitePair(point: unknown): [number, number] | null {
  if (!Array.isArray(point) || point.length < 2) return null;
  const x = Number(point[0]);
  const y = Number(point[1]);
  return Number.isFinite(x) && Number.isFinite(y) ? [x, y] : null;
}

function cleanRing(ring: unknown): [number, number][] | null {
  if (!Array.isArray(ring)) return null;
  const pts = ring.map(finitePair).filter((p): p is [number, number] => p != null);
  return pts.length >= 4 ? pts : null;
}

/** Drop null/NaN vertices. ECharts throws "Cannot read properties of null (reading '0')" on them. */
export function sanitizeFeature(feature: GeoFeature): GeoFeature | null {
  const g = feature.geometry as { type?: string; coordinates?: unknown } | null;
  if (!g?.type || g.coordinates == null) return null;
  if (g.type === 'Polygon') {
    const rings = (Array.isArray(g.coordinates) ? g.coordinates : []).map(cleanRing).filter((r): r is [number, number][] => r != null);
    if (!rings.length) return null;
    return { ...feature, geometry: { type: 'Polygon', coordinates: rings } };
  }
  if (g.type === 'MultiPolygon') {
    const polys = (Array.isArray(g.coordinates) ? g.coordinates : [])
      .map((poly) => (Array.isArray(poly) ? poly.map(cleanRing).filter((r): r is [number, number][] => r != null) : []))
      .filter((poly) => poly.length > 0);
    if (!polys.length) return null;
    return { ...feature, geometry: { type: 'MultiPolygon', coordinates: polys } };
  }
  return feature;
}

/** Register (once) a map made of these features under `key`; returns the key. */
export function registerMap(key: string, collection: GeoCollection, features = collection.features): string {
  if (!registered.has(key)) {
    const clean = features.map(sanitizeFeature).filter((f): f is GeoFeature => f != null);
    echarts.registerMap(key, { type: 'FeatureCollection', features: clean } as never);
    registered.add(key);
  }
  return key;
}

export const CONTINENTS = ['Africa', 'Asia', 'Europe', 'North America', 'South America', 'Oceania'] as const;
