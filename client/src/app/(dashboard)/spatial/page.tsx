'use client';

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import dynamic from 'next/dynamic';
import Link from 'next/link';
import { useTranslations } from 'next-intl';
import { Car, Crosshair, Flame, Globe, LayoutGrid, MapPin, Radar, Save } from 'lucide-react';
import { Alert } from '@/components/aicser-ui/alert';
import { Button } from '@/components/aicser-ui/button';
import { Card, CardContent } from '@/components/aicser-ui/card';
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@/components/aicser-ui/dialog';
import { Field, FieldDescription, FieldLabel } from '@/components/aicser-ui/field';
import { Input } from '@/components/aicser-ui/input';
import { NativeSelect, NativeSelectOption } from '@/components/aicser-ui/native-select';
import { NumberInput } from '@/components/aicser-ui/number-input';
import { AicserUi } from '@/components/aicser-ui/scope';
import { Segmented } from '@/components/aicser-ui/segmented';
import { Slider } from '@/components/aicser-ui/slider';
import { Spinner } from '@/components/aicser-ui/spinner';
import { Stat } from '@/components/aicser-ui/description-list';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/aicser-ui/table';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/aicser-ui/tooltip';
import { DashboardPageHeader, DashboardPageShell } from '@/components/layout/DashboardPageShell';
import { useThemeMode } from '@/components/Providers/ThemeModeContext';
import { useProjectStore } from '@/stores/useProjectStore';
import {
  spatialService, type SpatialAnalysis, type SpatialCapabilities, type SpatialRequest, type SpatialResult, type SpatialTravel,
} from '@/services/spatialService';
import { PointSetPicker, isComplete, type PointSetDraft } from './components/PointSetPicker';
import './spatial.css';
import { notify } from '@/lib/ui/notify';
import { UiText } from '@/lib/i18n/uiText';
import { plainError } from '@/lib/ui/plainError';

const BasemapMap = dynamic(() => import('@/components/maps/BasemapMap'), { ssr: false });

const QUESTIONS: Array<{ key: SpatialAnalysis; icon: React.ReactNode }> = [
  { key: 'nearest', icon: <Crosshair /> },
  { key: 'coverage', icon: <Radar /> },
  { key: 'density', icon: <LayoutGrid /> },
  { key: 'hotspots', icon: <Flame /> },
  { key: 'regions', icon: <Globe /> },
];

const HEX_SIZES = [
  { value: 0, key: 'hex_auto' },
  { value: 9, key: 'hex_street' },
  { value: 8, key: 'hex_neighbourhood' },
  { value: 7, key: 'hex_town' },
  { value: 6, key: 'hex_district' },
  { value: 5, key: 'hex_region' },
];

const LEVELS = ['ADM1', 'ADM2', 'ADM3'];

function pct(v: unknown): string {
  return typeof v === 'number' ? `${Math.round(v * 1000) / 10}%` : '—';
}

function num(v: unknown, digits = 1): string {
  return typeof v === 'number' ? v.toLocaleString(undefined, { maximumFractionDigits: digits }) : '—';
}

export default function SpatialPage() {
  const t = useTranslations('spatial');
  const message = notify;
  const { isDarkMode } = useThemeMode();
  const rawProjectId = useProjectStore((s) => s.currentProjectId);
  const projectId = rawProjectId != null ? String(rawProjectId) : null;

  const [analysis, setAnalysis] = useState<SpatialAnalysis>('nearest');
  const [points, setPoints] = useState<PointSetDraft>({});
  const [sites, setSites] = useState<PointSetDraft>({});
  const [travel, setTravel] = useState<SpatialTravel>('straight');
  const [radiusKm, setRadiusKm] = useState(3);
  const [minutes, setMinutes] = useState(15);
  const [hotspotKm, setHotspotKm] = useState(1);
  const [minPoints, setMinPoints] = useState(10);
  const [resolution, setResolution] = useState(0);
  const [level, setLevel] = useState('ADM1');
  const [caps, setCaps] = useState<SpatialCapabilities | null>(null);
  const [running, setRunning] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<SpatialResult | null>(null);
  const [saveOpen, setSaveOpen] = useState(false);
  const [saveName, setSaveName] = useState('');
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState<{ id: string; name: string } | null>(null);
  const [groupPage, setGroupPage] = useState(1);

  useEffect(() => {
    spatialService.capabilities().then(setCaps).catch(() => setCaps(null));
  }, []);

  const needsSites = analysis === 'nearest' || analysis === 'coverage';
  const usesTravel = needsSites;
  const routingReady = Boolean(caps?.routing.available);
  const effectiveTravel: SpatialTravel = usesTravel && routingReady ? travel : 'straight';
  const ready = isComplete(points) && (!needsSites || isComplete(sites));

  const onPoints = useCallback((p: PointSetDraft) => setPoints(p), []);
  const onSites = useCallback((p: PointSetDraft) => setSites(p), []);

  const run = async () => {
    if (!isComplete(points)) return;
    const body: SpatialRequest = {
      analysis,
      points,
      sites: needsSites && isComplete(sites) ? sites : null,
      travel: effectiveTravel,
      project_id: projectId,
    };
    if (analysis === 'coverage') {
      if (effectiveTravel === 'straight') body.radius_km = radiusKm;
      else body.minutes = minutes;
    }
    if (analysis === 'hotspots') {
      body.radius_km = hotspotKm;
      body.min_points = minPoints;
    }
    if (analysis === 'density' && resolution) body.resolution = resolution;
    if (analysis === 'regions') body.level = level;
    setRunning(true);
    setError(null);
    setSaved(null);
    try {
      setResult(await spatialService.analyze(body));
    } catch (err) {
      setError(plainError(err, t('failed')));
    } finally {
      setRunning(false);
    }
  };

  const save = async () => {
    if (!result) return;
    setSaving(true);
    try {
      const res = await spatialService.save(result.result_id, saveName.trim() || t(`q_${analysis}`), projectId);
      if (res.data_source?.id) setSaved({ id: res.data_source.id, name: res.data_source.name });
      setSaveOpen(false);
      message.success(t('saved'));
    } catch (err) {
      message.error(plainError(err, t('save_failed')));
    } finally {
      setSaving(false);
    }
  };

  const unit = (u: unknown) => (u === 'minutes' ? t('unit_minutes') : t('unit_km'));

  const headline = useMemo(() => {
    if (!result) return null;
    const s = result.summary as Record<string, never>;
    switch (result.analysis) {
      case 'nearest':
        return t('headline_nearest', { median: num(s.median), p90: num(s.p90), unit: unit(s.unit), places: num(s.places, 0) });
      case 'coverage':
        return t('headline_coverage', { share: pct(s.covered_share), limit: num(s.limit), unit: unit(s.unit), outside: num(s.uncovered, 0) });
      case 'density':
        return t('headline_density', { share: pct(s.top_tenth_share), size: num(s.hexagon_km, 2) });
      case 'hotspots':
        return t('headline_hotspots', { count: Number(s.hotspots) || 0, share: pct(s.in_hotspots_share) });
      case 'regions': {
        const top = result.groups[0] as { area?: string; places?: number } | undefined;
        return t('headline_regions', { areas: num(s.areas_with_places, 0), total: num(s.areas, 0), top: top?.area ?? '—', count: num(top?.places, 0) });
      }
      default:
        return null;
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [result, t]);

  const stats = useMemo(() => {
    if (!result) return [];
    const s = result.summary as Record<string, unknown>;
    const u = unit(s.unit);
    switch (result.analysis) {
      case 'nearest':
        return [
          { title: t('stat_places'), value: num(s.places, 0) },
          { title: t('stat_median', { unit: u }), value: num(s.median) },
          { title: t('stat_average', { unit: u }), value: num(s.average) },
          { title: t('stat_unreachable'), value: num(s.unreachable, 0) },
        ];
      case 'coverage':
        return [
          { title: t('stat_covered'), value: pct(s.covered_share) },
          { title: t('stat_outside'), value: num(s.uncovered, 0) },
          { title: t('stat_sites'), value: num(s.sites, 0) },
          ...(s.covered_total != null ? [{ title: t('stat_covered_total'), value: num(s.covered_total, 0) }] : []),
        ];
      case 'density':
        return [
          { title: t('stat_places'), value: num(s.places, 0) },
          { title: t('stat_hexagons'), value: num(s.hexagons, 0) },
          { title: t('stat_hex_size'), value: `${num(s.hexagon_km, 2)} ${t('unit_km')}` },
        ];
      case 'hotspots':
        return [
          { title: t('stat_hotspots'), value: num(s.hotspots, 0) },
          { title: t('stat_in_hotspots'), value: pct(s.in_hotspots_share) },
          { title: t('stat_places'), value: num(s.places, 0) },
        ];
      case 'regions':
        return [
          { title: t('stat_areas_used'), value: `${num(s.areas_with_places, 0)} / ${num(s.areas, 0)}` },
          { title: t('stat_outside_areas'), value: num(s.outside, 0) },
          { title: t('stat_country'), value: String(s.country ?? '—') },
        ];
      default:
        return [];
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [result, t]);

  const groupColumns = useMemo(() => {
    const first = result?.groups[0];
    if (!first) return [];
    return Object.keys(first)
      .filter((k) => first[k] !== null && first[k] !== undefined)
      .map((k) => ({
        title: t.has(`col_${k}`) ? t(`col_${k}`) : k,
        dataIndex: k,
        key: k,
        render: (v: unknown) => (k.includes('share') ? pct(v) : typeof v === 'number' ? num(v, 2) : String(v ?? '—')),
        sorter: (a: Record<string, unknown>, b: Record<string, unknown>) =>
          typeof a[k] === 'number' ? (a[k] as number) - (b[k] as number) : String(a[k]).localeCompare(String(b[k])),
      }));
  }, [result, t]);

  const describe = useCallback(
    (p: Record<string, unknown>, kind: 'point' | 'site' | 'area') => {
      const lines = [String(p.label ?? '')];
      if (kind === 'area' && p.places != null) lines.push(t('popup_places', { count: Number(p.places) }));
      else if (kind === 'area' && p.value != null) lines.push(t('popup_places', { count: Number(p.value) }));
      if (kind === 'point' && typeof p.value === 'number') lines.push(`${num(p.value)} ${unit(result?.summary.unit)}`);
      if (kind === 'point' && typeof p.covered === 'boolean') lines.push(p.covered ? t('popup_covered') : t('popup_not_covered'));
      return lines.filter(Boolean).join('\n') || null;
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [result, t],
  );

  const travelOptions = [
    { value: 'straight', label: t('travel_straight') },
    { value: 'drive', label: t('travel_drive'), disabled: !routingReady },
    { value: 'walk', label: t('travel_walk'), disabled: !routingReady },
    { value: 'bike', label: t('travel_bike'), disabled: !routingReady },
  ];

  return (
    <DashboardPageShell maxWidth={1440}>
      <DashboardPageHeader icon={<MapPin />} title={t('title')} description={t('subtitle')} />
      <AicserUi>
      <div className="spatial-page" style={{ display: 'flex', flexWrap: 'wrap', gap: 16 }}>
        <div style={{ flex: '1 1 320px', maxWidth: 420 }}>
          <Card className="spatial-panel">
            <CardContent>
              <span className="spatial-step font-medium">{t('step_question')}</span>
              <div className="spatial-questions ant-radio-group" role="radiogroup" aria-label={t('step_question')}>
                {QUESTIONS.map((q) => (
                  <button
                    key={q.key}
                    type="button"
                    role="radio"
                    aria-checked={analysis === q.key}
                    className={`spatial-question ant-radio-button-wrapper${analysis === q.key ? ' ant-radio-button-wrapper-checked' : ''}`}
                    onClick={() => { setAnalysis(q.key); setResult(null); }}
                  >
                    <span>
                      <span className="spatial-question__icon" aria-hidden>{q.icon}</span>
                      <span>
                        <span className="spatial-question__title">{t(`q_${q.key}`)}</span>
                        <span className="spatial-question__desc">{t(`q_${q.key}_desc`)}</span>
                      </span>
                    </span>
                  </button>
                ))}
              </div>

              <span className="spatial-step font-medium">{needsSites ? t('step_places_customers') : t('step_places')}</span>
              <PointSetPicker value={points} onChange={onPoints} valueLabel={t('value_column')} />

              {needsSites ? (
                <>
                  <span className="spatial-step font-medium">{t('step_sites')}</span>
                  <PointSetPicker value={sites} onChange={onSites} valueLabel={null} />
                </>
              ) : null}

              <span className="spatial-step font-medium">{t('step_options')}</span>
              {usesTravel ? (
                <Field className="ant-form-item">
                  <FieldLabel>{t('travel_label')}</FieldLabel>
                  <Segmented label={t('travel_label')} value={effectiveTravel} options={travelOptions} onChange={(v) => setTravel(v as SpatialTravel)} />
                  {!routingReady ? <FieldDescription>{t('routing_unavailable')}</FieldDescription> : null}
                </Field>
              ) : null}
              {analysis === 'coverage' && effectiveTravel === 'straight' ? (
                <Field className="ant-form-item">
                  <FieldLabel>{t('radius_label', { km: radiusKm })}</FieldLabel>
                  <Slider min={0.5} max={50} step={0.5} value={[radiusKm]} thumbLabel={t('radius_label', { km: radiusKm })} onValueChange={(v) => setRadiusKm(v[0] ?? radiusKm)} />
                </Field>
              ) : null}
              {analysis === 'coverage' && effectiveTravel !== 'straight' ? (
                <Field className="ant-form-item">
                  <FieldLabel>{t('minutes_label', { minutes })}</FieldLabel>
                  <Slider min={5} max={60} step={5} value={[minutes]} thumbLabel={t('minutes_label', { minutes })} onValueChange={(v) => setMinutes(v[0] ?? minutes)} />
                </Field>
              ) : null}
              {analysis === 'hotspots' ? (
                <div className="flex flex-wrap gap-3">
                  <Field className="ant-form-item">
                    <FieldLabel>{t('hotspot_radius')}</FieldLabel>
                    <NumberInput min={0.05} max={50} step={0.1} value={hotspotKm} suffix={t('unit_km')} onChange={(v) => setHotspotKm(v || 1)} />
                  </Field>
                  <Field className="ant-form-item">
                    <FieldLabel>{t('hotspot_min')}</FieldLabel>
                    <NumberInput min={2} max={1000} value={minPoints} onChange={(v) => setMinPoints(v || 10)} />
                  </Field>
                </div>
              ) : null}
              {analysis === 'density' ? (
                <Field className="ant-form-item">
                  <FieldLabel>{t('hex_size')}</FieldLabel>
                  <NativeSelect className="w-full" value={String(resolution)} onChange={(e) => setResolution(Number(e.target.value))}>
                    {HEX_SIZES.map((h) => (
                      <NativeSelectOption key={h.value} value={String(h.value)}>{t(h.key)}</NativeSelectOption>
                    ))}
                  </NativeSelect>
                </Field>
              ) : null}
              {analysis === 'regions' ? (
                <Field className="ant-form-item">
                  <FieldLabel>{t('level_label')}</FieldLabel>
                  <NativeSelect className="w-full" value={level} onChange={(e) => setLevel(e.target.value)}>
                    {LEVELS.map((l) => (
                      <NativeSelectOption key={l} value={l}>{t(`level_${l}`)}</NativeSelectOption>
                    ))}
                  </NativeSelect>
                  <FieldDescription>{t('country_auto')}</FieldDescription>
                </Field>
              ) : null}

              <Tooltip>
                <TooltipTrigger asChild>
                  <span className="inline-flex w-full">
                    <Button className="w-full" size="lg" disabled={running || !ready} onClick={() => void run()}>
                      {running ? <Spinner /> : (effectiveTravel === 'straight' ? <Crosshair /> : <Car />)}
                      {running ? (effectiveTravel === 'straight' ? t('running') : t('running_travel')) : t('run')}
                    </Button>
                  </span>
                </TooltipTrigger>
                {!ready ? <TooltipContent>{t('run_needs')}</TooltipContent> : null}
              </Tooltip>
            </CardContent>
          </Card>
        </div>

        <div style={{ flex: '2 1 480px', minWidth: 0 }}>
          {error ? <div className="mb-3"><Alert variant="destructive" title={error} /></div> : null}
          {!result ? (
            <Card className="spatial-empty">
              <CardContent>
                <BasemapMap ariaLabel={t('map_label')} failedText={t('map_failed')} dark={isDarkMode} height={420} />
                <p className="m-0 mt-3 text-sm text-muted-foreground">{t('empty_hint')}</p>
              </CardContent>
            </Card>
          ) : (
            <div className="flex flex-col gap-3">
              <Card>
                <CardContent>
                  <div className="flex flex-col gap-2">
                    <span className="spatial-headline">{headline}</span>
                    <div className="grid grid-cols-2 gap-4">
                      {stats.map((s) => (
                        <Stat key={s.title} label={s.title} value={s.value} />
                      ))}
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                      <Button variant="outline" onClick={() => { setSaveName(t(`q_${result.analysis}`)); setSaveOpen(true); setGroupPage(1); }}>
                        <Save />
                        {t('save')}
                      </Button>
                      {saved ? (
                        <Link href={`/data/sources/${saved.id}`}>{t('open_saved', { name: saved.name })}</Link>
                      ) : null}
                    </div>
                  </div>
                </CardContent>
              </Card>
              <BasemapMap
                ariaLabel={t('map_label')}
                failedText={t('map_failed')}
                dark={isDarkMode}
                points={result.map.points}
                sites={result.map.sites}
                areas={result.map.areas}
                pointColor={result.analysis === 'coverage' ? 'covered' : result.analysis === 'density' || result.analysis === 'regions' ? 'single' : 'group'}
                describe={describe}
              />
              {result.notes.length || result.attribution || result.boundary_license ? (
                <p className="m-0 text-xs text-muted-foreground">
                  {result.notes.map((n) => (n.key === 'dropped_rows' ? t('note_dropped', { count: n.count ?? 0 }) : null)).filter(Boolean).join(' ')}
                  {result.attribution ? ` ${result.attribution}.` : ''}
                  {result.boundary_license ? ` ${t('boundaries_license', { license: result.boundary_license })}` : ''}
                </p>
              ) : null}
              <Card>
                <CardContent>
                  <h3 className="mb-2 text-sm font-medium">{t(`groups_${result.analysis}`)}</h3>
                  {(() => {
                    const pageSize = 10;
                    const pages = Math.max(1, Math.ceil(result.groups.length / pageSize));
                    const page = Math.min(groupPage, pages);
                    const rows = result.groups.slice((page - 1) * pageSize, page * pageSize);
                    return (
                      <>
                        <Table>
                          <TableHeader>
                            <TableRow>
                              {groupColumns.map((column) => <TableHead key={column.key}>{column.title}</TableHead>)}
                            </TableRow>
                          </TableHeader>
                          <TableBody>
                            {rows.map((row) => (
                              <TableRow key={JSON.stringify(row)}>
                                {groupColumns.map((column) => (
                                  <TableCell key={column.key}>{column.render(row[column.dataIndex])}</TableCell>
                                ))}
                              </TableRow>
                            ))}
                          </TableBody>
                        </Table>
                        {result.groups.length > pageSize ? (
                          <div className="mt-2 flex items-center justify-end gap-2">
                            <Button variant="outline" size="sm" disabled={page <= 1} onClick={() => setGroupPage(page - 1)}>‹</Button>
                            <span className="text-xs text-muted-foreground">{page} / {pages}</span>
                            <Button variant="outline" size="sm" disabled={page >= pages} onClick={() => setGroupPage(page + 1)}>›</Button>
                          </div>
                        ) : null}
                      </>
                    );
                  })()}
                  <p className="m-0 mt-2 text-xs text-muted-foreground">{t('rows_note', { count: result.row_count })}</p>
                </CardContent>
              </Card>
            </div>
          )}
        </div>
      </div>
      </AicserUi>
      <Dialog open={saveOpen} onOpenChange={(next) => { if (!next) setSaveOpen(false); }}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{t('save_title')}</DialogTitle>
          </DialogHeader>
          <p className="m-0 text-sm text-muted-foreground">{t('save_desc', { count: result?.row_count ?? 0 })}</p>
          <Input value={saveName} maxLength={120} onChange={(e) => setSaveName(e.target.value)} aria-label={t('save_name')} />
          <DialogFooter>
            <Button variant="outline" onClick={() => setSaveOpen(false)}><UiText s="Cancel" /></Button>
            <Button disabled={saving} onClick={() => void save()}>
              {saving ? <Spinner /> : null}
              {t('save')}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </DashboardPageShell>
  );
}
