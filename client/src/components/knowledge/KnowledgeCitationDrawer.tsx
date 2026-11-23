'use client';

import React, { useEffect, useMemo } from 'react';
import { BookOpen, FileText } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { Badge } from '@/components/aicser-ui/badge';
import { Empty } from '@/components/aicser-ui/empty';
import { AicserUi } from '@/components/aicser-ui/scope';
import { Sheet, SheetContent, SheetHeader, SheetTitle } from '@/components/aicser-ui/sheet';
import { Spinner } from '@/components/aicser-ui/spinner';
import { useKnowledgeDocument } from '@/hooks/useKnowledge';

export interface KnowledgeCitationDrawerProps {
  open: boolean;
  onClose: () => void;
  documentId?: string | null;
  chunkId?: string | null;
  source?: string;
  excerpt?: string;
  pages?: string;
  sections?: string[];
  relevanceScore?: number;
}

export function KnowledgeCitationDrawer({
  open,
  onClose,
  documentId,
  chunkId,
  source,
  excerpt,
  pages,
  sections,
  relevanceScore,
}: KnowledgeCitationDrawerProps) {
  const t = useTranslations('knowledge');
  const { document, isLoading } = useKnowledgeDocument(open && documentId ? documentId : null);

  const title = document?.filename || source || t('unknown_document');

  const sectionLabel = useMemo(() => {
    if (!sections?.length) return null;
    return sections.slice(0, 2).join(' · ');
  }, [sections]);

  useEffect(() => {
    if (!open) return;
  }, [open, documentId, chunkId]);

  return (
    <Sheet open={open} onOpenChange={(next) => { if (!next) onClose(); }}>
      <SheetContent className="data-[side=right]:sm:max-w-md" side="right">
        <SheetHeader>
          <SheetTitle>
            <span className="inline-flex items-center gap-2">
              <BookOpen className="size-4" />
              {t('citation_drawer_title')}
            </span>
          </SheetTitle>
        </SheetHeader>
        <AicserUi>
          <div className="flex flex-1 flex-col gap-4 overflow-auto px-4 pb-4">
            {isLoading ? (
              <div className="flex justify-center py-8">
                <Spinner />
              </div>
            ) : !documentId ? (
              <Empty description={t('citation_no_document')} />
            ) : (
              <div className="flex flex-col gap-4">
                <div>
                  <div className="mb-2 flex items-center gap-2">
                    <FileText className="size-4 text-muted-foreground" />
                    <span className="text-base font-medium">{title}</span>
                  </div>
                  <div className="flex flex-wrap gap-1">
                    {document?.status === 'ready' ? (
                      <Badge variant="secondary">{t('col_status')}: ready</Badge>
                    ) : document?.status ? (
                      <Badge variant="outline">{document.status}</Badge>
                    ) : null}
                    {pages ? <Badge variant="outline">{t('citation_pages', { pages })}</Badge> : null}
                    {sectionLabel ? <Badge>{sectionLabel}</Badge> : null}
                    {relevanceScore != null && relevanceScore >= 0.3 ? (
                      <Badge variant="secondary">{Math.round(relevanceScore * 100)}% match</Badge>
                    ) : null}
                    {chunkId ? (
                      <Badge variant="outline" className="font-mono text-xs">
                        chunk {chunkId.slice(0, 8)}…
                      </Badge>
                    ) : null}
                  </div>
                </div>

                {excerpt ? (
                  <div className="rounded-lg border-l-4 bg-muted px-3 py-3">
                    <span className="mb-1 block text-xs text-muted-foreground">{t('citation_passage')}</span>
                    <p className="m-0 whitespace-pre-wrap text-sm">&ldquo;{excerpt}&rdquo;</p>
                  </div>
                ) : (
                  <Empty description={t('citation_no_excerpt')} />
                )}

                {document && document.chunk_count > 0 ? (
                  <p className="m-0 text-xs text-muted-foreground">
                    {t('kb_chunks_only', { chunkCount: document.chunk_count })}
                  </p>
                ) : null}
              </div>
            )}
          </div>
        </AicserUi>
      </SheetContent>
    </Sheet>
  );
}

export default KnowledgeCitationDrawer;
