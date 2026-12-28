'use client';

/** What the Drive shows of an upload, as Google Drive's preview: pictures, PDF, text and code, CSV/TSV tables, Word,
 *  PowerPoint, sound and video, drawn from the file's bytes (checked against its name). Anything else is downloaded.
 *  Same kinds and limits as the desktop's viewer (aicser-desktop `components/files/FilePreviewDialog`). */

import { useQuery } from '@tanstack/react-query';
import type { JSONContent } from '@tiptap/core';
import { EditorContent, useEditor } from '@tiptap/react';
import { useTranslations } from 'next-intl';
import { useEffect, useMemo } from 'react';
import { Skeleton } from '@/components/aicser-ui/skeleton';
import { PresentationViewer } from '@/components/slides/PresentationViewer';
import { documentExtensions } from '@/lib/docs/extensions';
import { delimiterOf, extension, isPdf, imageType, parseDelimited, previewKind, readText, svgDataUrl } from '@/lib/files/preview';
import type { PresentationBody } from '@/lib/slides/model';
import { filesService } from '@/services/filesService';
import '@/styles/docs.css';

type Shown =
  | { kind: 'url'; as: 'image' | 'pdf' | 'video' | 'audio'; blob: Blob }
  | { kind: 'svg'; url: string }
  | { kind: 'text'; text: string; cut: boolean }
  | { kind: 'table'; rows: string[][]; cut: boolean }
  | { kind: 'docx'; content: JSONContent }
  | { kind: 'pptx'; body: PresentationBody }
  | { kind: 'none' };

const MEDIA: Record<string, string> = {
  mp4: 'video/mp4', m4v: 'video/mp4', mov: 'video/quicktime', webm: 'video/webm',
  mp3: 'audio/mpeg', wav: 'audio/wav', m4a: 'audio/mp4', aac: 'audio/aac', ogg: 'audio/ogg', flac: 'audio/flac',
};

/** Largest file read into the page to be shown (bigger ones are downloaded). */
const MAX_SHOWN = 60 * 1024 * 1024;

async function show(name: string, blob: Blob): Promise<Shown> {
  const kind = previewKind(name);
  const ext = extension(name);
  if (!kind || kind === 'workbook' || blob.size > MAX_SHOWN) return { kind: 'none' };
  if (kind === 'video' || kind === 'audio') return { kind: 'url', as: kind, blob: new Blob([blob], { type: MEDIA[ext] }) };
  const bytes = new Uint8Array(await blob.arrayBuffer());
  const zip = bytes[0] === 0x50 && bytes[1] === 0x4b;
  switch (kind) {
    case 'image': {
      const type = imageType(bytes);
      return type ? { kind: 'url', as: 'image', blob: new Blob([bytes], { type }) } : { kind: 'none' };
    }
    case 'svg': {
      const url = svgDataUrl(bytes);
      return url ? { kind: 'svg', url } : { kind: 'none' };
    }
    case 'pdf':
      return isPdf(bytes) ? { kind: 'url', as: 'pdf', blob: new Blob([bytes], { type: 'application/pdf' }) } : { kind: 'none' };
    case 'text': {
      const read = readText(bytes, ext);
      return read ? { kind: 'text', ...read } : { kind: 'none' };
    }
    case 'table': {
      const read = readText(bytes, ext);
      return read ? { kind: 'table', ...parseDelimited(read.text, delimiterOf(read.text, ext)) } : { kind: 'none' };
    }
    case 'docx': {
      if (!zip) return { kind: 'none' };
      const { docxToDocument } = await import('@/lib/docs/fromDocx');
      return { kind: 'docx', content: (await docxToDocument(bytes)).content };
    }
    case 'pptx': {
      if (!zip) return { kind: 'none' };
      const { pptxToPresentation } = await import('@/lib/slides/fromPptx');
      return { kind: 'pptx', body: (await pptxToPresentation(bytes)).body };
    }
    default:
      return { kind: 'none' };
  }
}

/** A blob as an object URL for as long as it is shown. */
function useObjectUrl(blob: Blob | null): string | null {
  const url = useMemo(() => (blob ? URL.createObjectURL(blob) : null), [blob]);
  useEffect(() => () => {
    if (url) URL.revokeObjectURL(url);
  }, [url]);
  return url;
}

export function UploadPreview({ file, projectId }: Readonly<{ file: { id: string; name: string; ext: string }; projectId: string | null }>) {
  const t = useTranslations('files');
  const name = file.name.includes('.') ? file.name : `${file.name}.${file.ext}`;
  const known = previewKind(name) !== null && previewKind(name) !== 'workbook';
  const shown = useQuery({
    queryKey: ['upload-preview', file.id, projectId],
    enabled: known,
    retry: false,
    gcTime: 0,
    queryFn: async () => show(name, (await filesService.original(file.id, projectId, true)).blob),
  });
  const data = shown.data;
  const url = useObjectUrl(data?.kind === 'url' ? data.blob : null);

  if (!known || data?.kind === 'none' || shown.error) {
    return (
      <div className="flex min-h-48 items-center justify-center bg-muted/40 p-6 text-sm text-muted-foreground">
        {t('no_preview', { ext: file.ext.toUpperCase() })}
      </div>
    );
  }
  if (!data || (data.kind === 'url' && !url)) return <Skeleton className="m-6 h-96" />;
  const box = 'h-[70vh] w-full overflow-auto bg-muted/40';
  switch (data.kind) {
    case 'url':
      if (data.as === 'pdf') return <iframe title={file.name} src={url ?? undefined} className="h-[70vh] w-full bg-muted/40" />;
      if (data.as === 'video')
        return (
          <video controls preload="metadata" aria-label={file.name} src={url ?? undefined} className="max-h-[70vh] w-full bg-black">
            <track kind="captions" />
          </video>
        );
      if (data.as === 'audio')
        return (
          <div className="flex min-h-32 items-center justify-center bg-muted/40 p-6">
            <audio controls preload="metadata" aria-label={file.name} src={url ?? undefined} className="w-full">
              <track kind="captions" />
            </audio>
          </div>
        );
      // eslint-disable-next-line @next/next/no-img-element -- a blob from the Drive, not a static asset
      return <img src={url ?? undefined} alt={file.name} className="max-h-[70vh] w-full bg-muted/40 object-contain" />;
    case 'svg':
      // An SVG as a picture: an <img> never runs its scripts or loads what it links.
      // eslint-disable-next-line @next/next/no-img-element -- a data: picture made here
      return <img src={data.url} alt={file.name} className="max-h-[70vh] w-full bg-muted/40 object-contain" />;
    case 'text':
      return (
        <div className={box}>
          <pre className="m-0 p-4 font-mono text-xs leading-relaxed break-words whitespace-pre-wrap">{data.text}</pre>
          {data.cut && <p className="px-4 pb-4 text-xs text-muted-foreground">{t('preview.text_cut')}</p>}
        </div>
      );
    case 'table':
      return <TableView rows={data.rows} cut={data.cut} className={box} />;
    case 'docx':
      return (
        <div className={box}>
          <DocumentView content={data.content} />
        </div>
      );
    case 'pptx':
      return (
        <div className="flex h-[70vh] flex-col">
          <PresentationViewer body={data.body} />
        </div>
      );
  }
}

function TableView({ rows, cut, className }: Readonly<{ rows: string[][]; cut: boolean; className: string }>) {
  const t = useTranslations('files');
  const [head = [], ...body] = rows;
  const width = Math.max(0, ...rows.map((r) => r.length));
  const cells = (r: string[]) => Array.from({ length: width }, (_, i) => r[i] ?? '');
  if (!rows.length) return <p className="p-6 text-sm text-muted-foreground">{t('preview.empty_table')}</p>;
  return (
    <div className={className}>
      <table className="w-max min-w-full border-collapse bg-background text-xs">
        <thead className="sticky top-0 bg-muted">
          <tr>
            {cells(head).map((c, i) => (
              <th key={i} className="border border-border px-2 py-1 text-left font-semibold whitespace-nowrap">{c}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {body.map((r, n) => (
            <tr key={n}>
              {cells(r).map((c, i) => (
                <td key={i} className="max-w-96 truncate border border-border px-2 py-1 align-top">{c}</td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
      {cut && <p className="p-3 text-xs text-muted-foreground">{t('preview.rows_cut')}</p>}
    </div>
  );
}

/** A Word document read with the Docs editor's schema (headings, lists, tables, pictures), not editable. */
function DocumentView({ content }: Readonly<{ content: JSONContent }>) {
  const editor = useEditor({
    extensions: documentExtensions({ placeholder: false }),
    content,
    editable: false,
    immediatelyRender: false,
    editorProps: { attributes: { class: 'doc-content' } },
  });
  return (
    <div className="flex justify-center p-6">
      <div className="w-full max-w-3xl rounded-md bg-background p-10 shadow-sm">
        <EditorContent editor={editor} />
      </div>
    </div>
  );
}
