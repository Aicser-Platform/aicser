'use client';

import { Suspense, useCallback } from 'react';
import { useTranslations } from 'next-intl';
import { useRouter, useSearchParams } from 'next/navigation';
import { OfficeFilesPage } from '@/components/office/OfficeFilesPage';
import { importPptx } from '@/lib/office/imports';
import { blankPresentation, presentationStore } from '@/lib/slides/model';
import { SLIDE_TEMPLATES } from '@/lib/slides/templates';

function SlidesList() {
  const router = useRouter();
  const t = useTranslations('office_files');
  // `?deleted=<id>`: a presentation was just deleted from inside it, so the list offers Undo.
  const params = useSearchParams();
  const deleted = params?.get('deleted');
  // `?review=1`: opened from an approval notice.
  const review = params?.get('review') === '1';
  const clearDeleted = useCallback(() => router.replace('/slides'), [router]);
  return (
    <OfficeFilesPage
      store={presentationStore}
      noun={t('noun_presentation')}
      title={t('title_slides')}
      subtitle={t('subtitle_slides')}
      fileType="slides"
      blank={blankPresentation}
      templates={SLIDE_TEMPLATES}
      importFile={{ label: t('open_pptx'), extension: 'pptx', run: importPptx }}
      open={(id) => router.push(`/slides/${encodeURIComponent(id)}`)}
      details={(item) =>
        typeof item.meta.slides === 'number' ? t('slides_count', { count: item.meta.slides }) : null
      }
      deleted={deleted}
      clearDeleted={clearDeleted}
      review={review}
    />
  );
}

export default function SlidesPage() {
  return (
    <Suspense fallback={null}>
      <SlidesList />
    </Suspense>
  );
}
