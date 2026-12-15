import { ImagePlus } from 'lucide-react';
import { useEffect, useRef, type CSSProperties } from 'react';
import { FOOTER_BOXES, FOOTER_FONT_PT, type FooterContent } from '@/lib/slides/footer';
import { PX_PER_PT, type Theme } from '@/lib/slides/model';
import { UiText } from '@/lib/i18n/uiText';

/**
 * The footer row drawn over a slide (canvas px; the slide's own scale applies).
 * In the editor the words are typed in place; presenting and thumbnails only draw them.
 */
export function SlideFooterLayer({
  content,
  theme,
  editable = false,
  editing = false,
  onStartEdit,
  onStopEdit,
  onText,
  onPickImage,
  dateOn = false,
  numbersOn = false,
  onToggleDate,
  onToggleNumbers,
}: Readonly<{
  content: FooterContent;
  theme: Theme;
  editable?: boolean;
  editing?: boolean;
  onStartEdit?: () => void;
  onStopEdit?: () => void;
  onText?: (text: string) => void;
  onPickImage?: () => void;
  dateOn?: boolean;
  numbersOn?: boolean;
  onToggleDate?: () => void;
  onToggleNumbers?: () => void;
}>) {
  const inputRef = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (editing) inputRef.current?.focus();
  }, [editing]);
  const text = FOOTER_BOXES.text;
  return (
    <div
      aria-hidden={editable ? undefined : true}
      data-testid="slide-footer"
      className="pointer-events-none absolute inset-0"
    >
      {content.image ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img
          src={content.image}
          alt=""
          draggable={false}
          className="pointer-events-none absolute object-contain"
          style={{ left: 8, top: 504, width: 36, height: 24 }}
        />
      ) : null}
      {(['date', 'number'] as const).map((key) => {
        const value = content[key];
        if (!value) return null;
        const box = FOOTER_BOXES[key];
        return (
          <div
            key={key}
            className="pointer-events-none absolute flex items-center truncate whitespace-pre select-none"
            style={boxStyle(box, theme)}
          >
            {value}
          </div>
        );
      })}
      {(content.text || editing) && (
        <div
          className="absolute flex items-center"
          style={{ ...boxStyle(text, theme), pointerEvents: editable ? 'auto' : 'none', userSelect: editing ? 'text' : 'none' }}
        >
          {editing && onText ? (
            <input
              ref={inputRef}
              aria-label="Footer"
              className="h-full w-full bg-transparent text-center outline-none"
              style={{ font: 'inherit', color: 'inherit' }}
              maxLength={200}
              placeholder="Footer"
              value={content.text ?? ''}
              onChange={(e) => onText(e.target.value)}
              onKeyDown={(e) => {
                e.stopPropagation();
                if (e.key === 'Escape') (e.target as HTMLInputElement).blur();
              }}
              onBlur={() => onStopEdit?.()}
            />
          ) : (
            <button
              type="button"
              className="h-full w-full truncate bg-transparent"
              style={{ font: 'inherit', color: 'inherit', opacity: content.text ? 1 : 0.45, cursor: editable ? 'text' : 'default' }}
              onPointerDown={(e) => e.stopPropagation()}
              onClick={() => editable && onStartEdit?.()}
            >
              {content.text}
            </button>
          )}
          {editing ? (
            <span className="absolute -top-7 left-0 flex items-center gap-1">
              {onToggleDate ? (
                <button type="button" aria-pressed={dateOn} className="rounded bg-white/90 px-1.5 text-[11px] text-neutral-800" onPointerDown={(e) => e.stopPropagation()} onMouseDown={(e) => e.preventDefault()} onClick={onToggleDate}>
                  <UiText s="Date" />
                </button>
              ) : null}
              {onToggleNumbers ? (
                <button type="button" aria-pressed={numbersOn} aria-label="Slide number" className="rounded bg-white/90 px-1.5 text-[11px] text-neutral-800" onPointerDown={(e) => e.stopPropagation()} onMouseDown={(e) => e.preventDefault()} onClick={onToggleNumbers}>
                  #
                </button>
              ) : null}
              {onPickImage ? (
                <button type="button" aria-label="Footer picture" className="flex size-6 items-center justify-center rounded bg-white/90 text-neutral-700" onPointerDown={(e) => e.stopPropagation()} onMouseDown={(e) => e.preventDefault()} onClick={onPickImage}>
                  <ImagePlus className="size-3.5" />
                </button>
              ) : null}
            </span>
          ) : null}
        </div>
      )}
    </div>
  );
}

function boxStyle(
  box: { x: number; y: number; w: number; h: number; align: string },
  theme: Theme
): CSSProperties {
  return {
    left: box.x,
    top: box.y,
    width: box.w,
    height: box.h,
    justifyContent: box.align === 'left' ? 'flex-start' : box.align === 'right' ? 'flex-end' : 'center',
    fontFamily: theme.bodyFont,
    fontSize: FOOTER_FONT_PT * PX_PER_PT,
    color: theme.text,
    opacity: 0.7,
  };
}
