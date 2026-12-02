'use client';

import React, { useEffect, useMemo, useState } from 'react';
import { useTranslations } from 'next-intl';
import { Combobox } from '@/components/aicser-ui/combobox';
import { NativeSelect, NativeSelectOption } from '@/components/aicser-ui/native-select';
import { AicserUi } from '@/components/aicser-ui/scope';
import { Spinner } from '@/components/aicser-ui/spinner';
import { PpLabel } from './PpLabel';
import { CONTINENTS, loadCountryLevels, loadWorld, type AdminLevel, type GeoCollection } from '../widgets/mapBoundaries';

/**
 * Map area and detail level (Power BI shape map / Tableau): Auto fits the area to the data;
 * otherwise the world, a continent, or any country, at its states/provinces, districts,
 * communes or smaller — only the levels published for that country are offered.
 */
export function MapAreaFields({
  area,
  level,
  onChange,
}: {
  area?: string;
  level?: AdminLevel;
  onChange: (patch: { mapArea?: string; mapLevel?: AdminLevel }) => void;
}) {
  const t = useTranslations('chart_options');
  const [world, setWorld] = useState<GeoCollection | null>(null);
  const [levels, setLevels] = useState<AdminLevel[] | null>(null);
  const country = area?.startsWith('country:') ? area.slice('country:'.length) : null;

  useEffect(() => {
    loadWorld().then(setWorld).catch(() => setWorld(null));
  }, []);
  useEffect(() => {
    setLevels(null);
    if (!country) return;
    loadCountryLevels(country)
      .then((r) => setLevels(r.levels))
      .catch(() => setLevels([]));
  }, [country]);

  const countries = useMemo(
    () =>
      (world?.features || [])
        .map((f) => f.properties)
        .filter((p) => p.iso3 && p.continent !== 'Antarctica')
        .sort((a, b) => a.name.localeCompare(b.name))
        .map((p) => ({ value: `country:${p.iso3}`, label: p.name, keywords: `${p.name} ${p.iso3} ${p.iso2 ?? ''} ${(p.altNames || []).join(' ')}` })),
    [world],
  );

  const areaOptions = useMemo(
    () => [
      { value: 'auto', label: t('map_area_auto') },
      { value: 'world', label: t('map_area_world') },
      ...CONTINENTS.map((c) => ({
        value: `continent:${c}`,
        label: t(`continent_${c.replace(' ', '_').toLowerCase()}`),
        group: t('map_area_continents'),
        keywords: c,
      })),
      ...countries.map((c) => ({ ...c, group: t('map_area_countries') })),
    ],
    [countries, t],
  );

  const levelOptions = levels && levels.length ? levels : (['ADM1'] as AdminLevel[]);

  return (
    <AicserUi>
      <div className="pp-map-area">
        <div>
          <PpLabel tip={t('map_area_tip')}>{t('map_area')}</PpLabel>
          <Combobox
            size="sm"
            value={area || 'auto'}
            options={areaOptions}
            placeholder={t('map_area')}
            searchPlaceholder={t('map_area')}
            onChange={(v) => onChange({ mapArea: v === 'auto' ? undefined : v, mapLevel: undefined })}
          />
        </div>
        {country ? (
          <div>
            <PpLabel tip={t('map_level_tip')}>{t('map_level')}</PpLabel>
            <div className="flex items-center gap-2">
              <NativeSelect
                size="sm"
                className="w-full"
                aria-label={t('map_level')}
                disabled={levels === null}
                value={level || 'ADM1'}
                onChange={(e) => onChange({ mapLevel: e.target.value as AdminLevel })}
              >
                {levelOptions.map((lv) => (
                  <NativeSelectOption key={lv} value={lv}>
                    {t(`map_level_${lv.toLowerCase()}`)}
                  </NativeSelectOption>
                ))}
              </NativeSelect>
              {levels === null ? <Spinner /> : null}
            </div>
            {levels && levels.length === 0 ? <p className="mt-1 text-xs text-muted-foreground">{t('map_level_none')}</p> : null}
          </div>
        ) : null}
      </div>
    </AicserUi>
  );
}
