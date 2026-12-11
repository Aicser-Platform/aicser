'use client';

import { Suspense, useCallback } from 'react';
import { useTranslations } from 'next-intl';
import { useRouter, useSearchParams } from 'next/navigation';
import { OfficeFilesPage } from '@/components/office/OfficeFilesPage';
import { blankDocument, documentStore } from '@/lib/docs/model';
import { DOC_TEMPLATES } from '@/lib/docs/templates';
import { importDocx } from '@/lib/office/imports';
import { ReportWithAicser } from '@/components/docs/ReportWithAicser';

function DocsList() {
  const router = useRouter();
  const t = useTranslations('office_files');
  // `?deleted=<id>`: a document was just deleted from inside it, so the list offers Undo.
  const params = useSearchParams();
  const deleted = params?.get('deleted');
  // `?review=1`: opened from an approval notice.
  const review = params?.get('review') === '1';
  const clearDeleted = useCallback(() => router.replace('/docs'), [router]);
  return (
    <OfficeFilesPage
      store={documentStore}
      noun={t('noun_document')}
      title={t('title_docs')}
      subtitle={t('subtitle_docs')}
      fileType="doc"
      blank={blankDocument}
      templates={DOC_TEMPLATES}
      headerActions={<ReportWithAicser />}
      importFile={{ label: t('open_docx'), extension: 'docx', run: importDocx }}
      open={(id) => router.push(`/docs/${encodeURIComponent(id)}`)}
      details={(item) => (typeof item.meta.words === 'number' ? t('words_count', { count: item.meta.words }) : null)}
      deleted={deleted}
      clearDeleted={clearDeleted}
      review={review}
    />
  );
}

export default function DocsPage() {
  return (
    <Suspense fallback={null}>
      <DocsList />
    </Suspense>
  );
}
