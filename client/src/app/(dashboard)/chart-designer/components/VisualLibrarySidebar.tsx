'use client';

import React, { useDeferredValue, useMemo, useState } from 'react';
import { Search } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { Input } from '@/components/aicser-ui/input';
import { AicserUi } from '@/components/aicser-ui/scope';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/aicser-ui/tooltip';
import { CHART_WIDGET_TEMPLATES } from '../../dashboards/widgetTemplates';
import { localizeWidgetTemplate } from '../../dashboards/utils/localizeWidgetTemplate';
import './VisualLibrarySidebar.css';

interface VisualLibrarySidebarProps {
  onSelect: (template: unknown) => void;
  selectedType?: string;
}

/** Chart designer visual library — same switchable catalog as Build / Add Block. */
export const VisualLibrarySidebar: React.FC<VisualLibrarySidebarProps> = ({
  onSelect,
  selectedType,
}) => {
  const t = useTranslations('chart_designer');
  const [search, setSearch] = useState('');
  const needle = useDeferredValue(search.trim().toLowerCase());
  const widgetTemplates = useMemo(
    () => CHART_WIDGET_TEMPLATES.map((item) => localizeWidgetTemplate(item, t as never)),
    [t],
  );
  const filteredTemplates = useMemo(
    () =>
      needle
        ? widgetTemplates.filter((tpl) =>
            `${tpl.name} ${tpl.description ?? ''} ${tpl.type}`.toLowerCase().includes(needle),
          )
        : widgetTemplates,
    [widgetTemplates, needle],
  );

  return (
    <AicserUi>
      <aside className="visual-library-sidebar">
        <div className="sidebar-header">
          <span className="header-title">{t('category_visuals')}</span>
        </div>
        <div className="px-2 pb-2">
          <div className="relative">
            <Search className="pointer-events-none absolute top-1/2 left-2 size-3.5 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
            <Input
              aria-label={t('category_visuals')}
              placeholder={t('category_visuals')}
              className="h-7 pl-7 text-xs"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              onKeyDown={(e) => { if (e.key === 'Escape') setSearch(''); }}
            />
          </div>
        </div>
        <div className="library-grid-container">
          <div className="library-grid">
            {filteredTemplates.map((template) => (
              <div
                key={template.id}
                className={`library-item-card ${selectedType === template.type ? 'active' : ''}`}
                onClick={() => onSelect(template)}
              >
                <Tooltip>
                  <TooltipTrigger asChild>
                    <div className="library-item-icon">{template.icon}</div>
                  </TooltipTrigger>
                  <TooltipContent>{template.description}</TooltipContent>
                </Tooltip>
                <span className="library-item-name block truncate">
                  {template.name}
                </span>
              </div>
            ))}
          </div>
        </div>
      </aside>
    </AicserUi>
  );
};

export default VisualLibrarySidebar;
