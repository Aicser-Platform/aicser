'use client';

import { shownDeck } from '@/lib/office/mergeFields';
import { Play } from 'lucide-react';
import { useState } from 'react';
import { Button } from '@/components/aicser-ui/button';
import { slideFooter } from '@/lib/slides/footer';
import { SLIDE_WIDTH, slideTitle, themeOf, type PresentationBody } from '@/lib/slides/model';
import { PresentMode } from './PresentMode';
import { SlideView } from './SlideView';
import { UiText, useUiText } from '@/lib/i18n/uiText';

/** A presentation read-only (view links): every slide in order, with its notes, and Present. */
export function PresentationViewer({ body: deck }: Readonly<{ body: PresentationBody }>) {
  const uiText = useUiText();
  const body = shownDeck(deck);
  const theme = themeOf(body);
  const [presenting, setPresenting] = useState<number | null>(null);
  const width = 720;
  return (
    <div className="min-h-0 flex-1 overflow-y-auto bg-muted/60">
      <div className="mx-auto flex max-w-3xl flex-col gap-6 p-6">
        <div className="flex justify-end">
          <Button onClick={() => setPresenting(0)} disabled={!body.slides.length}>
            <Play /> <UiText s="Present" />
          </Button>
        </div>
        <ol className="m-0 flex list-none flex-col gap-6 p-0" aria-label={uiText("Slides")}>
          {body.slides.map((slide, i) => (
            <li key={slide.id} className="flex flex-col gap-2">
              <button
                type="button"
                aria-label={`Present from slide ${i + 1}${slideTitle(slide) ? `: ${slideTitle(slide)}` : ''}`}
                className="w-fit cursor-pointer overflow-hidden rounded-md border-0 bg-transparent p-0 shadow-md"
                onClick={() => setPresenting(i)}
              >
                <SlideView
                  slide={slide}
                  theme={theme}
                  scale={width / SLIDE_WIDTH}
                  footer={slideFooter(body.footer, slide, i)}
                  className="pointer-events-none"
                />
              </button>
              <span className="text-xs text-muted-foreground">
                {i + 1} / {body.slides.length}
              </span>
            </li>
          ))}
        </ol>
      </div>
      {presenting !== null && (
        <PresentMode
          slides={body.slides}
          theme={theme}
          footer={body.footer}
          start={presenting}
          onExit={() => setPresenting(null)}
        />
      )}
    </div>
  );
}
