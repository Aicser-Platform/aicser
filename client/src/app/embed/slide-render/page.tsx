'use client';

/**
 * Draws a presentation's slides for the server's visual review of decks the agent made. The server's headless
 * browser opens this page, calls window.__renderSlides(body) and screenshots each [data-slide] frame — so the
 * review sees exactly what people see in Slides (same component, theme, fonts and text wrapping). The page holds
 * no data of its own: it draws only what it is handed. window.__toPptx(body, title) returns the same deck as a .pptx
 * (base64), made by the editor's own PowerPoint export, so a deck the server builds downloads exactly as Slides shows it.
 */

import React, { Suspense, useEffect, useState } from 'react';
import { slideFooter } from '@/lib/slides/footer';
import { PresentationBodySchema, SLIDE_HEIGHT, SLIDE_WIDTH, themeOf, type PresentationBody } from '@/lib/slides/model';
import { SlideView } from '@/components/slides/SlideView';
import { DocumentPrint } from '@/components/docs/DocumentPrint';
import { DocumentBodySchema, pageDimensions, pageMarginsMm, type DocumentBody } from '@/lib/docs/model';

/** How the server prints a document: paper size in mm, margins, and the header / footer text. */
type DocPrintSetup = { widthMm: number; heightMm: number; margins: { top: number; right: number; bottom: number; left: number }; header: string; footer: string; pageNumbers: string };

declare global {
  interface Window {
    __renderSlides?: (body: unknown) => Promise<number>;
    __toPptx?: (body: unknown, title: string) => Promise<string | null>;
    __toDocx?: (body: unknown, title: string) => Promise<string | null>;
    __renderDoc?: (body: unknown) => Promise<DocPrintSetup | null>;
  }
}

function SlideRender() {
  const [body, setBody] = useState<PresentationBody | null>(null);
  const [done, setDone] = useState<((n: number) => void) | null>(null);
  const [doc, setDoc] = useState<{ body: DocumentBody; ready: () => void } | null>(null);

  useEffect(() => {
    window.__renderSlides = (raw) =>
      new Promise<number>((resolve) => {
        const parsed = PresentationBodySchema.safeParse(raw);
        if (!parsed.success) {
          resolve(0);
          return;
        }
        setBody(parsed.data);
        setDone(() => resolve);
      });
    const base64 = (bytes: Uint8Array) => {
      let bin = '';
      for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
      return btoa(bin);
    };
    window.__renderDoc = (raw) =>
      new Promise<DocPrintSetup | null>((resolve) => {
        const parsed = DocumentBodySchema.safeParse(raw);
        if (!parsed.success) {
          resolve(null);
          return;
        }
        const page = parsed.data.page;
        const { widthMm, heightMm } = pageDimensions(page);
        const setup: DocPrintSetup = {
          widthMm,
          heightMm,
          margins: pageMarginsMm(page),
          header: String((page as { header?: string }).header ?? ''),
          footer: String((page as { footer?: string }).footer ?? ''),
          pageNumbers: String((page as { pageNumbers?: string }).pageNumbers ?? 'none'),
        };
        setDoc({ body: parsed.data, ready: () => resolve(setup) });
      });
    window.__toPptx = async (raw, title) => {
      const parsed = PresentationBodySchema.safeParse(raw);
      if (!parsed.success) return null;
      const { presentationToPptx } = await import('@/lib/slides/toPptx');
      return base64(await presentationToPptx(String(title || 'Presentation'), parsed.data));
    };
    window.__toDocx = async (raw, title) => {
      const { DocumentBodySchema } = await import('@/lib/docs/model');
      const parsed = DocumentBodySchema.safeParse(raw);
      if (!parsed.success) return null;
      const { documentToDocx } = await import('@/lib/docs/toDocx');
      return base64(await documentToDocx(String(title || 'Document'), parsed.data.content, parsed.data.page));
    };
    return () => {
      window.__renderSlides = undefined;
      window.__toPptx = undefined;
      window.__toDocx = undefined;
      window.__renderDoc = undefined;
    };
  }, []);

  useEffect(() => {
    if (!body || !done) return;
    // Fonts and pictures settle before the screenshot.
    const ready = document.fonts?.ready ?? Promise.resolve();
    ready.then(() => window.setTimeout(() => done(body.slides.length), 150));
  }, [body, done]);

  if (doc) return <DocumentPrint body={doc.body} onReady={doc.ready} />;
  if (!body) return null;
  const theme = themeOf(body);
  return (
    <div style={{ background: '#ffffff', padding: 0 }}>
      {body.slides.map((slide, i) => (
        <div key={slide.id} data-slide={i + 1} style={{ width: SLIDE_WIDTH, height: SLIDE_HEIGHT, overflow: 'hidden' }}>
          <SlideView slide={slide} theme={theme} scale={1} footer={slideFooter(body.footer, slide, i)} />
        </div>
      ))}
    </div>
  );
}

export default function SlideRenderPage() {
  return (
    <Suspense fallback={null}>
      <SlideRender />
    </Suspense>
  );
}
