'use client';

import React, { useState } from 'react';
import { FileText, LayoutGrid, Network, Wand2 } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { AicserUi } from '@/components/aicser-ui/scope';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/aicser-ui/tooltip';
import './StudioSidebar.css';

export type SidebarSection = 'dashboards' | 'pages' | 'modeling' | 'ai';

interface StudioSidebarRailProps {
  activeSection: SidebarSection | null;
  onSectionChange: (section: SidebarSection | null) => void;
}

function RailTip({
  label,
  active,
  onActivate,
  children,
}: {
  label: string;
  active: boolean;
  onActivate: () => void;
  children: React.ReactNode;
}) {
  // Hover tip must not fight the click that opens the panel (same pattern as the model picker).
  const [tipOpen, setTipOpen] = useState(false);
  return (
    <Tooltip
      delayDuration={400}
      open={tipOpen && !active}
      onOpenChange={(next) => {
        if (active) {
          setTipOpen(false);
          return;
        }
        setTipOpen(next);
      }}
    >
      <TooltipTrigger asChild>
        <button
          className={`studio-rail-btn${active ? ' active' : ''}`}
          onClick={() => {
            setTipOpen(false);
            onActivate();
          }}
          aria-label={label}
          aria-pressed={active}
        >
          {children}
        </button>
      </TooltipTrigger>
      <TooltipContent side="right">{label}</TooltipContent>
    </Tooltip>
  );
}

export function StudioSidebarRail({ activeSection, onSectionChange }: StudioSidebarRailProps) {
  const t = useTranslations('dashboards_page');
  const sections: { key: SidebarSection; icon: React.ReactNode; label: string }[] = [
    { key: 'dashboards', icon: <LayoutGrid className="size-4" />, label: t('rail_dashboards') },
    { key: 'pages', icon: <FileText className="size-4" />, label: t('rail_pages') },
    { key: 'modeling', icon: <Network className="size-4" />, label: t('rail_modeling') },
    { key: 'ai', icon: <Wand2 className="size-4" />, label: t('rail_ai') },
  ];

  return (
    <AicserUi>
      <div className="studio-sidebar-rail">
        {sections.map(({ key, icon, label }) => (
          <RailTip
            key={key}
            label={label}
            active={activeSection === key}
            onActivate={() => onSectionChange(activeSection === key ? null : key)}
          >
            {icon}
          </RailTip>
        ))}
      </div>
    </AicserUi>
  );
}
