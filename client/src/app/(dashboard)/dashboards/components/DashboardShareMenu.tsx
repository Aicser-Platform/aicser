'use client';

import React, { useState } from 'react';
import {
  Clock,
  Code,
  Download,
  Eye,
  FileImage,
  FileText,
  Link2,
  List,
  Lock,
  Printer,
  Send,
  Share2,
} from 'lucide-react';
import { useTranslations } from 'next-intl';
import { Button } from '@/components/aicser-ui/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
} from '@/components/aicser-ui/dropdown-menu';
import { AicserUi } from '@/components/aicser-ui/scope';
import { Spinner } from '@/components/aicser-ui/spinner';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/aicser-ui/tooltip';
import { notify as message } from '@/lib/ui/notify';
import { chartService } from '../services/chartService';
import type { RuntimeFilter } from '../stores/useDashboardStore';
import { EmbedDialog } from '@/components/embed/EmbedDialog';
import { ShareDialog } from '@/components/share/ShareDialog';
import { menuItemWithDescription } from '@/components/Feed/MenuItemWithDescription';
import { friendlyError } from '@/utils/friendlyError';

type Props = {
  dashboardId: string | null;
  dashboardName?: string;
  onPreview?: () => void;
  onExport?: (format: string) => void;
  /** Industry-style print: dashboard only + title/branding */
  onPrint?: () => void;
  buildShareUrl: () => string;
  activePageId?: string | null;
  runtimeFilters?: RuntimeFilter[];
  /** Edit-mode distribute actions merged into this menu */
  isEditMode?: boolean;
  isEnterprise?: boolean;
  /** Operate add-on: scheduled dashboard email. Hidden when the plan lacks it. */
  canSchedule?: boolean;
  onPublish?: () => void;
  onScheduleDelivery?: () => void;
  onManageSchedules?: () => void;
  isPublic?: boolean;
  onPublicAccessChange?: (isPublic: boolean) => void;
  exportBusy?: boolean;
};

export function DashboardShareMenu({
  dashboardId,
  dashboardName,
  onPreview,
  onExport,
  onPrint,
  buildShareUrl,
  activePageId,
  runtimeFilters = [],
  isEditMode = false,
  isEnterprise = false,
  canSchedule = false,
  onPublish,
  onScheduleDelivery,
  onManageSchedules,
  isPublic = false,
  onPublicAccessChange,
  exportBusy = false,
}: Props) {
  const t = useTranslations('dashboards');
  const tt = useTranslations('dashboard_tabs');
  const tShare = useTranslations('share_links');
  const [embedOpen, setEmbedOpen] = useState(false);
  const [shareOpen, setShareOpen] = useState(false);

  const showEmbed = () => {
    if (dashboardId) setEmbedOpen(true);
  };

  const runPrint = () => {
    if (onPrint) {
      onPrint();
      return;
    }
    document.body.classList.add('dashboard-print-mode');
    window.print();
    const cleanup = () => {
      document.body.classList.remove('dashboard-print-mode');
      window.removeEventListener('afterprint', cleanup);
    };
    window.addEventListener('afterprint', cleanup);
  };

  const togglePublic = () => {
    if (!dashboardId) return;
    void (async () => {
      try {
        const next = !isPublic;
        const res = await chartService.publishDashboardAccess(dashboardId, next);
        if (next && res?.is_public === false) {
          message.info(t('public_sent_for_approval'));
          return;
        }
        onPublicAccessChange?.(next);
        message.success(next ? t('made_public') : t('made_private'));
      } catch (err) {
        message.error(friendlyError(err, t('public_access_failed')));
      }
    })();
  };

  return (
    <AicserUi>
      <DropdownMenu>
        <Tooltip>
          <TooltipTrigger asChild>
            <DropdownMenuTrigger asChild>
              <Button data-guide="publish-insight" disabled={!dashboardId || exportBusy}>
                {exportBusy ? <Spinner /> : <Share2 />}
                {t('share')}
              </Button>
            </DropdownMenuTrigger>
          </TooltipTrigger>
          <TooltipContent>{t('share_tooltip')}</TooltipContent>
        </Tooltip>
        <DropdownMenuContent align="end">
          <DropdownMenuItem disabled={!dashboardId} onSelect={() => setShareOpen(true)}>
            <Link2 /> {tShare('open')}
          </DropdownMenuItem>
          {onPreview ? (
            <DropdownMenuItem onSelect={onPreview}>
              <Eye /> {t('preview_shared')}
            </DropdownMenuItem>
          ) : null}
          <DropdownMenuItem onSelect={showEmbed}>
            <Code /> {t('share_embed_snippet')}
          </DropdownMenuItem>
          {isEditMode && dashboardId && isPublic ? (
            <DropdownMenuItem onSelect={togglePublic}>
              <Lock /> {t('make_private')}
            </DropdownMenuItem>
          ) : null}
          <DropdownMenuSeparator />
          <DropdownMenuSub>
            <DropdownMenuSubTrigger disabled={exportBusy}>
              <Download /> {t('export_menu')}
            </DropdownMenuSubTrigger>
            <DropdownMenuSubContent>
              <DropdownMenuItem disabled={exportBusy} onSelect={() => onExport?.('png')}>
                <FileImage /> {menuItemWithDescription(t('export_png'), t('export_png_desc'))}
              </DropdownMenuItem>
              <DropdownMenuItem disabled={exportBusy} onSelect={() => onExport?.('pdf')}>
                <FileText /> {menuItemWithDescription(t('export_pdf'), t('export_pdf_desc'))}
              </DropdownMenuItem>
              <DropdownMenuItem disabled={exportBusy} onSelect={() => onExport?.('pdf_report')}>
                <FileText /> {menuItemWithDescription(t('export_pdf_report'), t('export_pdf_report_desc'))}
              </DropdownMenuItem>
              <DropdownMenuItem disabled={exportBusy} onSelect={runPrint}>
                <Printer /> {menuItemWithDescription(t('export_print'), t('export_print_desc'))}
              </DropdownMenuItem>
            </DropdownMenuSubContent>
          </DropdownMenuSub>
          {onPublish ? (
            <>
              <DropdownMenuSeparator />
              <DropdownMenuItem onSelect={onPublish}>
                <Send /> {menuItemWithDescription(tt('publish'), tt('publish_desc'))}
              </DropdownMenuItem>
            </>
          ) : null}
          {isEditMode && isEnterprise && canSchedule && onScheduleDelivery && onManageSchedules ? (
            <>
              <DropdownMenuSeparator />
              <DropdownMenuItem onSelect={onScheduleDelivery}>
                <Clock /> {tt('schedule_delivery')}
              </DropdownMenuItem>
              <DropdownMenuItem onSelect={onManageSchedules}>
                <List /> {tt('manage_schedules')}
              </DropdownMenuItem>
            </>
          ) : null}
        </DropdownMenuContent>
      </DropdownMenu>
      <ShareDialog
        open={shareOpen}
        onClose={() => setShareOpen(false)}
        kind="dashboard"
        resourceId={dashboardId}
        title={dashboardName || ''}
        onAdvancedEmbed={() => {
          setShareOpen(false);
          showEmbed();
        }}
      />
      <EmbedDialog
        open={embedOpen}
        onClose={() => setEmbedOpen(false)}
        scope="dashboard"
        resourceId={dashboardId}
        name={dashboardName}
        pageId={activePageId}
        filters={runtimeFilters}
        iframeHeight={420}
      />
    </AicserUi>
  );
}

export default DashboardShareMenu;
