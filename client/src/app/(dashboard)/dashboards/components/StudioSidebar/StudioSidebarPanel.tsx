'use client';

import { useTranslations } from 'next-intl';
import React from 'react';
import { PanelLeftClose } from 'lucide-react';
import { Button } from '@/components/aicser-ui/button';
import { AicserUi } from '@/components/aicser-ui/scope';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/aicser-ui/tooltip';
import type { SidebarSection } from './StudioSidebarRail';
import './StudioSidebar.css';
import { UiText, useUiText } from '@/lib/i18n/uiText';

interface StudioSidebarPanelProps {
  activeSection: SidebarSection | null;
  children: React.ReactNode;
  isFullPage?: boolean;
  onCollapse?: () => void;
}

const SECTION_LABEL_KEYS: Record<SidebarSection, string> = {
  dashboards: 'rail_dashboards',
  pages: 'rail_pages',
  modeling: 'rail_modeling',
  ai: 'rail_ai',
};

export function StudioSidebarPanel({
  activeSection,
  children,
  isFullPage,
  onCollapse,
}: StudioSidebarPanelProps) {
  const uiText = useUiText();
  const t = useTranslations('dashboards_page');
  const isOpen = activeSection !== null;
  const cls = [
    'studio-sidebar-panel',
    !isOpen && 'collapsed',
    isOpen && isFullPage && 'full-page',
    isOpen && activeSection === 'ai' && 'studio-sidebar-panel--ai',
  ]
    .filter(Boolean)
    .join(' ');
  return (
    <AicserUi>
      <div className={cls}>
        {isOpen && (
          <>
            <div className="studio-panel-header">
              <span className="studio-panel-header-label">{t(SECTION_LABEL_KEYS[activeSection] as never)}</span>
              {onCollapse ? (
                <Tooltip>
                  <TooltipTrigger asChild>
                    <Button
                      variant="ghost"
                      size="icon-sm"
                      className="studio-panel-collapse-btn"
                      aria-label={uiText("Collapse panel")}
                      onClick={onCollapse}
                    >
                      <PanelLeftClose />
                    </Button>
                  </TooltipTrigger>
                  <TooltipContent side="bottom"><UiText s="Collapse panel" /></TooltipContent>
                </Tooltip>
              ) : null}
            </div>
            <div className={`studio-panel-body${activeSection === 'ai' ? ' studio-panel-body--ai' : ''}`}>{children}</div>
          </>
        )}
      </div>
    </AicserUi>
  );
}
