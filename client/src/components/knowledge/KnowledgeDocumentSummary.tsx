'use client';

import React from 'react';
import { Book, CircleCheck, File, X } from 'lucide-react';
import Link from 'next/link';
import { useTranslations } from 'next-intl';
import { Badge } from '@/components/aicser-ui/badge';
import { Empty } from '@/components/aicser-ui/empty';
import { AicserUi } from '@/components/aicser-ui/scope';
import { Spinner } from '@/components/aicser-ui/spinner';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/aicser-ui/tooltip';
import type { KnowledgeDocument } from '@/api/knowledge';

export interface KnowledgeDocumentSummaryProps {
  documents: KnowledgeDocument[];
  loading?: boolean;
  /** Link to full document management (e.g. /data?tab=documents&data_source_id=…) */
  manageHref?: string;
  emptyDescription?: string;
}

export const KnowledgeDocumentSummary: React.FC<KnowledgeDocumentSummaryProps> = ({
  documents,
  loading = false,
  manageHref,
  emptyDescription,
}) => {
  const t = useTranslations('knowledge');

  if (loading) {
    return (
      <AicserUi>
        <div className="p-4 text-center">
          <Spinner className="mx-auto" />
          <div className="mt-1.5 text-xs text-muted-foreground">{t('loading_documents')}</div>
        </div>
      </AicserUi>
    );
  }

  if (!documents.length) {
    return (
      <AicserUi>
        <div className="py-3">
          <Empty description={emptyDescription ?? t('no_documents')} />
          {manageHref ? (
            <div className="mt-2 text-center">
              <Link href={manageHref}>{t('manage_documents')}</Link>
            </div>
          ) : null}
        </div>
      </AicserUi>
    );
  }

  const readyDocs = documents.filter((d) => d.status === 'ready');
  const totalChunks = readyDocs.reduce((sum, d) => sum + (d.chunk_count || 0), 0);

  return (
    <AicserUi>
      <div className="py-1">
        <div className="mb-2 flex items-center gap-1.5 px-0.5">
          <Book className="size-3.5 opacity-60" />
          <span className="text-xs font-medium">{t('summary_title')}</span>
          <Badge variant="outline" className="border-transparent bg-cyan-500/15 text-[10px] text-cyan-800 dark:text-cyan-300">
            {t('kb_docs_chunks', { docCount: readyDocs.length, chunkCount: totalChunks })}
          </Badge>
          {manageHref ? (
            <Link href={manageHref} className="ml-auto text-[11px]">
              {t('manage_documents')}
            </Link>
          ) : null}
        </div>
        <div className="flex flex-col gap-1">
          {documents.map((doc) => (
            <div
              key={doc.id}
              className="flex items-center gap-1.5 rounded-md bg-muted/40 px-2 py-1.5 text-xs"
            >
              <File className="size-3 opacity-50" />
              <span className="min-w-0 flex-1 truncate" title={doc.filename}>
                {doc.filename}
              </span>
              {doc.status === 'ready' ? (
                <CircleCheck className="size-3 text-green-600" />
              ) : doc.status === 'failed' ? (
                <Tooltip>
                  <TooltipTrigger asChild>
                    <span><X className="size-3 text-destructive" /></span>
                  </TooltipTrigger>
                  <TooltipContent>{doc.error_message || t('ingestion_failed')}</TooltipContent>
                </Tooltip>
              ) : (
                <Spinner />
              )}
              {doc.chunk_count > 0 ? (
                <span className="text-[10px] text-muted-foreground">
                  {t('kb_chunks_only', { chunkCount: doc.chunk_count })}
                </span>
              ) : null}
            </div>
          ))}
        </div>
      </div>
    </AicserUi>
  );
};
