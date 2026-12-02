'use client';

import { EditorContent, ReactNodeViewRenderer, useEditor } from '@tiptap/react';
import { useLayoutEffect, useState } from 'react';
import { PageSheets } from '@/components/docs/PageSheets';
import { ZoomControl } from '@/components/office/ZoomControl';
import { MathView } from '@/components/docs/MathView';
import { SigningPlacesProvider, type SigningPlaces } from '@/components/docs/signingPlaces';
import { SmartFieldView } from '@/components/docs/SmartFieldView';
import { documentExtensions } from '@/lib/docs/extensions';
import { pageDimensions, pageMarginsMm, type DocumentBody } from '@/lib/docs/model';
import { Pagination, setPageGeometry } from '@/lib/docs/pagination';
import { useFitZoom } from '@/lib/office/useFitZoom';

const PX_PER_MM = 96 / 25.4;
const PAGE_GAP = 24;

/** A document read-only, on the same pages as the editor (view links). */
export function DocumentReader({ body, places }: Readonly<{ body: DocumentBody; places?: SigningPlaces }>) {
  const [pages, setPages] = useState(1);
  const editor = useEditor({
    extensions: [...documentExtensions({ placeholder: false, mathView: ReactNodeViewRenderer(MathView), fieldView: ReactNodeViewRenderer(SmartFieldView) }), Pagination],
    content: body.content,
    injectCSS: false,
    editable: false,
    immediatelyRender: false,
    shouldRerenderOnTransaction: false,
    editorProps: { attributes: { class: 'doc-content', 'aria-label': 'Document', 'aria-readonly': 'true' } },
  });
  const { widthMm, heightMm } = pageDimensions(body.page);
  const { deskRef, zoom, setZoom } = useFitZoom(widthMm * PX_PER_MM);
  const pageHeight = heightMm * PX_PER_MM;
  const mm = pageMarginsMm(body.page);
  const box = {
    top: mm.top * PX_PER_MM,
    right: mm.right * PX_PER_MM,
    bottom: mm.bottom * PX_PER_MM,
    left: mm.left * PX_PER_MM,
  };
  const stride = pageHeight + PAGE_GAP;
  useLayoutEffect(() => {
    if (editor) setPageGeometry(editor, { stride, contentHeight: pageHeight - box.top - box.bottom }, setPages);
  }, [editor, stride, pageHeight, box.top, box.bottom]);

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div ref={deskRef} className="doc-desk min-h-0 flex-1 overflow-auto bg-muted/60 py-4 sm:py-8">
        <div style={{ zoom }} className="mx-auto w-fit">
          <div className="relative" style={{ width: `${widthMm}mm`, height: pages * stride - PAGE_GAP }}>
            <PageSheets page={body.page} pages={pages} stride={stride} pageHeight={pageHeight} box={box} />
            <div
              className="doc-page relative h-full text-black"
              style={{ paddingTop: box.top, paddingRight: box.right, paddingBottom: box.bottom, paddingLeft: box.left }}
            >
              {places ? <SigningPlacesProvider value={places}><EditorContent editor={editor} className="h-full" /></SigningPlacesProvider> : <EditorContent editor={editor} className="h-full" />}
            </div>
          </div>
        </div>
      </div>
      <footer className="flex items-center gap-4 border-t bg-background px-4 py-1 text-xs text-muted-foreground">
        <span>
          {pages} {pages === 1 ? 'page' : 'pages'}
        </span>
        <span className="ml-auto" />
        <ZoomControl zoom={zoom} onZoom={setZoom} />
      </footer>
    </div>
  );
}
