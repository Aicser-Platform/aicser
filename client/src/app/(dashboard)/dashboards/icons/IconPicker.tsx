'use client';

import React, { useMemo, useState } from 'react';
import { Eraser, Search, Upload } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { Button } from '@/components/aicser-ui/button';
import { Empty } from '@/components/aicser-ui/empty';
import { FileButton } from '@/components/aicser-ui/file-button';
import { Input } from '@/components/aicser-ui/input';
import { AicserUi } from '@/components/aicser-ui/scope';
import { Segmented } from '@/components/aicser-ui/segmented';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/aicser-ui/tabs';
import { notify as message } from '@/lib/ui/notify';
import type { WidgetIconRef } from './dashboardIconTypes';
import { normalizeWidgetIcon } from './dashboardIconTypes';
import {
  DASHBOARD_ICON_CATEGORIES,
  filterAntIcons,
  filterEmojiPresets,
} from './dashboardIconCatalog';
import { DashboardIcon } from './resolveDashboardIcon';
import { useBrandIconPack } from './useBrandIconPack';
import type { BrandIconPackItem } from './brandIconPack';
import type { WidgetIconCategory } from './dashboardIconTypes';
import './IconPicker.css';

const MAX_CUSTOM_BYTES = 512 * 1024; // 512KB for icon assets

export type IconPickerProps = {
  value?: unknown;
  legacyIconName?: unknown;
  onChange: (icon: WidgetIconRef | null) => void;
  /** Also clear legacy iconName when clearing */
  onClearLegacy?: () => void;
  size?: 'small' | 'middle';
  allowColor?: boolean;
};

function pickerHex(value?: string): string {
  const trimmed = String(value ?? '').trim();
  if (/^#[0-9a-fA-F]{6}$/.test(trimmed)) return trimmed;
  if (/^#[0-9a-fA-F]{3}$/.test(trimmed)) {
    const [r, g, b] = [trimmed[1], trimmed[2], trimmed[3]];
    return `#${r}${r}${g}${g}${b}${b}`;
  }
  return '#000000';
}

export function IconPicker({
  value,
  legacyIconName,
  onChange,
  onClearLegacy,
  size = 'small',
  allowColor = true,
}: IconPickerProps) {
  const t = useTranslations('dashboards');
  const brandItems = useBrandIconPack();
  const current = normalizeWidgetIcon(value, legacyIconName);
  // The library (~80 icons) stays folded until asked for, so it doesn't bury the rest of Format.
  const [libraryOpen, setLibraryOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [category, setCategory] = useState<WidgetIconCategory | 'all'>('all');
  const [tab, setTab] = useState<string>(current?.set === 'brand' ? 'brand' : current?.set || 'antd');

  const antIcons = useMemo(() => filterAntIcons(query, category), [query, category]);
  const emojis = useMemo(() => filterEmojiPresets(query), [query]);
  const brands = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return brandItems;
    return brandItems.filter((b) => `${b.key} ${b.label}`.toLowerCase().includes(q));
  }, [brandItems, query]);

  const select = (next: WidgetIconRef) => {
    onChange({
      ...next,
      color: next.color || current?.color,
    });
  };

  const clear = () => {
    onChange(null);
    onClearLegacy?.();
  };

  const handleCustomFile = (file: File) => {
    if (!file.type.startsWith('image/') && file.type !== 'image/svg+xml') {
      message.error(t('icon_custom_invalid'));
      return;
    }
    if (file.size > MAX_CUSTOM_BYTES) {
      message.error(t('icon_custom_too_large'));
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      const result = typeof reader.result === 'string' ? reader.result : '';
      if (result) select({ set: 'custom', name: result });
    };
    reader.onerror = () => message.error(t('icon_custom_failed'));
    reader.readAsDataURL(file);
  };

  const preview = (
    <div className="icon-picker-preview">
      <div className="icon-picker-preview-glyph" aria-hidden>
        <DashboardIcon icon={current} brandItems={brandItems} size={22} />
      </div>
      <div className="icon-picker-preview-meta">
        <div className="icon-picker-preview-title">
          {current
            ? current.set === 'antd'
              ? current.name
              : current.set === 'emoji'
                ? t('icon_emoji_selected')
                : current.set === 'custom'
                  ? t('icon_custom_selected')
                  : t('icon_brand_selected')
            : t('icon_none')}
        </div>
        {allowColor && current && (current.set === 'antd' || current.set === 'brand') ? (
          <span className="inline-flex items-center gap-1">
            <input
              type="color"
              aria-label={t('icon_tab_library')}
              value={pickerHex(current.color)}
              onChange={(e) => onChange({ ...current, color: e.target.value })}
              className="h-7 w-8 cursor-pointer rounded-md border border-input bg-transparent p-0.5"
            />
            {current.color ? (
              <Button type="button" variant="ghost" size="icon-xs" aria-label={t('icon_clear')} onClick={() => onChange({ ...current, color: undefined })}>
                <Eraser />
              </Button>
            ) : null}
          </span>
        ) : null}
      </div>
      <Button size="sm" onClick={() => setLibraryOpen((open) => !open)} aria-expanded={libraryOpen}>
        {libraryOpen ? t('icon_library_hide') : current ? t('icon_library_change') : t('icon_library_choose')}
      </Button>
      <Button
        variant="ghost"
        size="icon-sm"
        disabled={!current}
        onClick={clear}
        aria-label={t('icon_clear')}
      >
        <Eraser />
      </Button>
    </div>
  );

  if (!libraryOpen) {
    return (
      <AicserUi>
        <div className={`icon-picker icon-picker--${size}`}>{preview}</div>
      </AicserUi>
    );
  }

  return (
    <AicserUi>
      <div className={`icon-picker icon-picker--${size}`}>
        {preview}
        <div className="relative">
          <Search className="pointer-events-none absolute top-1/2 left-2 size-3.5 -translate-y-1/2 text-muted-foreground" />
          <Input
            autoFocus
            placeholder={t('icon_search_placeholder')}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            className="icon-picker-search pl-7"
          />
        </div>
        <Tabs value={tab} onValueChange={setTab}>
          <TabsList>
            <TabsTrigger value="antd">{t('icon_tab_library')}</TabsTrigger>
            <TabsTrigger value="emoji">{t('icon_tab_emoji')}</TabsTrigger>
            <TabsTrigger value="custom">{t('icon_tab_custom')}</TabsTrigger>
            <TabsTrigger value="brand">{t('icon_tab_brand')}</TabsTrigger>
          </TabsList>
          <TabsContent value="antd">
            <div className="icon-picker-pane">
              <Segmented
                label={t('icon_tab_library')}
                size="sm"
                value={category}
                onChange={(v) => setCategory(v as WidgetIconCategory | 'all')}
                options={DASHBOARD_ICON_CATEGORIES.map((c) => ({
                  value: c.id,
                  label: t(c.labelKey),
                }))}
                className="icon-picker-categories"
              />
              <div className="icon-picker-grid">
                {antIcons.map((entry) => {
                  const active = current?.set === 'antd' && current.name === entry.id;
                  return (
                    <button
                      key={entry.id}
                      type="button"
                      className={`icon-picker-cell${active ? ' is-active' : ''}`}
                      title={entry.label}
                      onClick={() => select({ set: 'antd', name: entry.id })}
                    >
                      <DashboardIcon icon={{ set: 'antd', name: entry.id }} size={18} />
                    </button>
                  );
                })}
                {!antIcons.length ? <Empty title={t('icon_empty')} className="py-4" /> : null}
              </div>
            </div>
          </TabsContent>
          <TabsContent value="emoji">
            <div className="icon-picker-pane">
              <div className="icon-picker-grid icon-picker-grid--emoji">
                {emojis.map((entry) => {
                  const active = current?.set === 'emoji' && current.name === entry.emoji;
                  return (
                    <button
                      key={entry.emoji}
                      type="button"
                      className={`icon-picker-cell${active ? ' is-active' : ''}`}
                      title={entry.label}
                      onClick={() => select({ set: 'emoji', name: entry.emoji })}
                    >
                      <span style={{ fontSize: 18, lineHeight: 1 }}>{entry.emoji}</span>
                    </button>
                  );
                })}
                {!emojis.length ? <Empty title={t('icon_empty')} className="py-4" /> : null}
              </div>
              <Input
                placeholder={t('icon_emoji_custom_placeholder')}
                onKeyDown={(e) => {
                  if (e.key !== 'Enter') return;
                  const raw = (e.target as HTMLInputElement).value.trim();
                  if (raw) select({ set: 'emoji', name: raw });
                }}
              />
            </div>
          </TabsContent>
          <TabsContent value="custom">
            <div className="icon-picker-pane">
              <div
                className="icon-picker-dragger"
                onDragOver={(e) => e.preventDefault()}
                onDrop={(e) => {
                  e.preventDefault();
                  const file = e.dataTransfer.files?.[0];
                  if (file) handleCustomFile(file);
                }}
              >
                <FileButton accept="image/*,.svg" variant="outline" onFiles={(files) => files[0] && handleCustomFile(files[0])}>
                  <Upload /> {t('icon_custom_drop')}
                </FileButton>
                <p className="icon-picker-hint">{t('icon_custom_limit')}</p>
              </div>
              <Input
                placeholder={t('icon_custom_url_placeholder')}
                onKeyDown={(e) => {
                  if (e.key !== 'Enter') return;
                  const raw = (e.target as HTMLInputElement).value.trim();
                  if (!raw) return;
                  if (!/^https?:\/\//i.test(raw) && !/^data:image\//i.test(raw)) {
                    message.error(t('icon_custom_url_invalid'));
                    return;
                  }
                  select({ set: 'custom', name: raw });
                }}
              />
            </div>
          </TabsContent>
          <TabsContent value="brand">
            <div className="icon-picker-pane">
              {!brands.length ? (
                <Empty title={t('icon_brand_empty')} className="py-4" />
              ) : (
                <div className="icon-picker-brand-list">
                  {brands.map((item: BrandIconPackItem) => {
                    const active = current?.set === 'brand' && current.name === item.key;
                    return (
                      <button
                        key={item.key}
                        type="button"
                        className={`icon-picker-brand-row${active ? ' is-active' : ''}`}
                        onClick={() =>
                          select({
                            set: 'brand',
                            name: item.key,
                            color: item.color,
                          })
                        }
                      >
                        <span className="icon-picker-brand-glyph">
                          <DashboardIcon
                            icon={{ set: 'brand', name: item.key, color: item.color }}
                            brandItems={brandItems}
                            size={18}
                          />
                        </span>
                        <span className="icon-picker-brand-label">{item.label}</span>
                      </button>
                    );
                  })}
                </div>
              )}
            </div>
          </TabsContent>
        </Tabs>
      </div>
    </AicserUi>
  );
}

export default IconPicker;
