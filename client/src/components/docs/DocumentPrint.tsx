'use client';

import { EditorContent, ReactNodeViewRenderer, useEditor } from '@tiptap/react';
import { useEffect } from 'react';
import { MathView } from '@/components/docs/MathView';
import { SmartFieldView } from '@/components/docs/SmartFieldView';
import { documentExtensions } from '@/lib/docs/extensions';
import { pageDimensions, pageMarginsMm, type DocumentBody } from '@/lib/docs/model';

/** A document laid out for printing by the server's headless browser (which paginates it): the text column at the
 * page's width, no editor chrome. Calls onReady once the content and its pictures are drawn. */
export function DocumentPrint({ body, onReady }: Readonly<{ body: DocumentBody; onReady: () => void }>) {
  const editor = useEditor({
    extensions: documentExtensions({ placeholder: false, mathView: ReactNodeViewRenderer(MathView), fieldView: ReactNodeViewRenderer(SmartFieldView) }),
    content: body.content,
    injectCSS: false,
    editable: false,
    immediatelyRender: false,
    editorProps: { attributes: { class: 'doc-content', 'aria-readonly': 'true' } },
  });
  useEffect(() => {
    if (!editor) return;
    const images = Array.from(document.querySelectorAll<HTMLImageElement>('.doc-print img'));
    Promise.all(images.map((img) => (img.complete ? Promise.resolve() : img.decode().catch(() => undefined))))
      .then(() => document.fonts?.ready)
      .then(() => window.setTimeout(onReady, 150));
  }, [editor, onReady]);
  const { widthMm } = pageDimensions(body.page);
  const mm = pageMarginsMm(body.page);
  return (
    <div className="doc-print doc-page bg-white text-black" style={{ width: `${widthMm - mm.left - mm.right}mm` }}>
      <EditorContent editor={editor} />
    </div>
  );
}
