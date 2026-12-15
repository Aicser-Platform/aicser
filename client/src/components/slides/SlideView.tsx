'use client';

import { useEffect, useState } from 'react';
import type React from 'react';
import {
  PLACEHOLDER_HINTS,
  SLIDE_HEIGHT,
  SLIDE_WIDTH,
  type Slide,
  type SlideElement,
  type Theme,
} from '@/lib/slides/model';
import { SlideFooterLayer } from '@/components/slides/SlideFooterLayer';
import type { FooterContent } from '@/lib/slides/footer';
import { cellsOf } from '@/lib/slides/table';
import { textBoxStyle } from '@/lib/slides/textStyle';
import { connectorEnds } from '@/lib/slides/model';
import { connectorPoints, shapeDef } from '@/lib/slides/shapes';
import { latexHtml, splitLatex } from '@/lib/office/math';
import { fetchApiBlob } from '@/utils/api';
import 'katex/dist/katex.min.css';
import { UiText } from '@/lib/i18n/uiText';

function Footage({ fileId }: Readonly<{ fileId: string }>) {
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    let objectUrl = '';
    let cancelled = false;
    fetchApiBlob(`/api/files/${encodeURIComponent(fileId)}/download?inline=true`)
      .then(({ blob }) => {
        if (cancelled) return;
        objectUrl = URL.createObjectURL(blob);
        setUrl(objectUrl);
      })
      .catch(() => {
        if (!cancelled) setUrl(null);
      });
    return () => {
      cancelled = true;
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [fileId]);
  if (!url) {
    return <div className="flex size-full items-center justify-center bg-neutral-900 text-sm text-white"><UiText s="Video" /></div>;
  }
  return <video src={url} controls playsInline className="pointer-events-auto size-full bg-black object-contain" />;
}

// Drawing a slide (thumbnails, the editor canvas, presenting). Everything is laid out on the 960 × 540 canvas and
// scaled with a transform, so text wraps the same at every size.

const DASH: Record<SlideElement['dash'], string | undefined> = { solid: undefined, dash: '8 5', dot: '2 4' };

/** A gradient's start and end on a 0..1 box, from an angle in degrees (0 = left to right). */
function gradientVector(angle: number) {
  const a = (angle * Math.PI) / 180;
  const dx = Math.cos(a) / 2;
  const dy = Math.sin(a) / 2;
  return { x1: 0.5 - dx, y1: 0.5 - dy, x2: 0.5 + dx, y2: 0.5 + dy };
}

function Fill({ el, id }: Readonly<{ el: SlideElement; id: string }>) {
  if (!el.fill || !el.gradient) return null;
  return (
    <defs>
      <linearGradient id={id} {...gradientVector(el.gradientAngle)}>
        <stop offset="0" stopColor={el.fill} />
        <stop offset="1" stopColor={el.gradient} />
      </linearGradient>
    </defs>
  );
}

function ShapeGraphic({ el }: Readonly<{ el: SlideElement }>) {
  const { w, h } = el;
  const width = Math.max(w, 1);
  const height = Math.max(h, 1);
  const gradientId = `g-${el.id}`;
  const clipId = `clip-${el.id.replace(/[^a-zA-Z0-9_-]/g, '')}`;
  const isLine = el.shape === 'line';
  const path = shapeDef(el.shape).path(width, height);
  const fill = isLine || el.src ? 'none' : el.fill ? (el.gradient ? `url(#${gradientId})` : el.fill) : 'none';
  const stroke = isLine ? (el.stroke ?? '#000000') : (el.stroke ?? 'none');
  const sw = isLine || el.stroke ? Math.max(el.strokeWidth, 1) : 0;
  const fit = el.pictureFit ?? 'cover';
  const preserve = fit === 'contain' ? 'xMidYMid meet' : fit === 'fill' ? 'none' : 'xMidYMid slice';
  return (
    <svg
      className="absolute inset-0 overflow-visible"
      width={width}
      height={height}
      viewBox={`0 0 ${width} ${height}`}
      aria-hidden="true"
    >
      <Fill el={el} id={gradientId} />
      {el.src && !isLine ? (
        <>
          <defs>
            <clipPath id={clipId}>
              <path d={path} />
            </clipPath>
          </defs>
          <image href={el.src} width={width} height={height} preserveAspectRatio={preserve} clipPath={`url(#${clipId})`} />
        </>
      ) : null}
      <path
        d={path}
        fill={fill}
        stroke={stroke}
        strokeWidth={sw}
        strokeDasharray={DASH[el.dash]}
        strokeLinejoin="round"
        vectorEffect="non-scaling-stroke"
      />
    </svg>
  );
}

function MathLine({ text }: Readonly<{ text: string }>) {
  const parts = splitLatex(text);
  if (parts.length === 1 && !parts[0]?.math) return <>{text}</>;
  return (
    <>
      {parts.map((part, i) =>
        part.math ? (
          <span key={i} dangerouslySetInnerHTML={{ __html: latexHtml(part.latex, part.display) }} />
        ) : (
          <span key={i}>{part.text}</span>
        )
      )}
    </>
  );
}

/** A connector: drawn across the whole slide, following the elements it is attached to. */
export function ConnectorView({ el, elements }: Readonly<{ el: SlideElement; elements: SlideElement[] }>) {
  const { from, fromSide, to, toSide } = connectorEnds(el, elements);
  const points = connectorPoints(from, fromSide, to, toSide, el.routing);
  const color = el.stroke ?? '#1f2937';
  const width = Math.max(el.strokeWidth, 1);
  const marker = `m-${el.id}`;
  return (
    <svg
      className="pointer-events-none absolute top-0 left-0 overflow-visible"
      width={SLIDE_WIDTH}
      height={SLIDE_HEIGHT}
      style={{ opacity: el.opacity, filter: el.shadow ? 'drop-shadow(2px 3px 3px rgba(0,0,0,.35))' : undefined }}
      aria-hidden="true"
    >
      <defs>
        <marker id={`${marker}-end`} viewBox="0 0 10 10" refX="9" refY="5" markerWidth="5" markerHeight="5" orient="auto-start-reverse">
          <path d="M0,0 L10,5 L0,10 Z" fill={color} />
        </marker>
      </defs>
      <polyline
        points={points.map((p) => `${p.x},${p.y}`).join(' ')}
        fill="none"
        stroke={color}
        strokeWidth={width}
        strokeDasharray={DASH[el.dash]}
        strokeLinejoin="round"
        markerEnd={el.arrowEnd ? `url(#${marker}-end)` : undefined}
        markerStart={el.arrowStart ? `url(#${marker}-end)` : undefined}
      />
    </svg>
  );
}

/** Text lines (bullets drawn with a hanging indent); an empty placeholder shows its hint when `hints` is on. */
export function ElementText({ el, theme, hints }: Readonly<{ el: SlideElement; theme: Theme; hints: boolean }>) {
  const empty = !el.text;
  if (empty && !(hints && el.placeholder)) return null;
  const lines = empty && el.placeholder ? [PLACEHOLDER_HINTS[el.placeholder]] : el.text.split('\n');
  const justify = { top: 'flex-start', middle: 'center', bottom: 'flex-end' }[el.style.valign];
  return (
    <div
      className="absolute inset-0 flex flex-col overflow-hidden break-words whitespace-pre-wrap"
      style={{ ...textBoxStyle(el, theme), justifyContent: justify, opacity: empty ? 0.5 : 1 }}
    >
      {lines.map((line, i) => {
        const marker = el.style.numbered ? `${i + 1}.` : el.style.bullets ? '•' : null;
        const highlight = el.style.highlight ? { background: el.style.highlight } : undefined;
        return marker ? (
          // Index keys: lines have no identity of their own, and the list is redrawn as a whole.
          <div key={i} className="flex gap-[0.45em]" style={highlight}>
            <span aria-hidden="true">{marker}</span>
            <span className="min-w-0 flex-1">
              <MathLine text={line || '​'} />
            </span>
          </div>
        ) : (
          <div key={i} style={highlight}>
            <MathLine text={line || '​'} />
          </div>
        );
      })}
    </div>
  );
}

/** A table, filling its box: a header in the theme's accent, lines between rows. */
function TableGraphic({ el, theme }: Readonly<{ el: SlideElement; theme: Theme }>) {
  const cells = cellsOf(el);
  const line = el.stroke ?? `${theme.text}55`;
  const base = textBoxStyle(el, theme);
  return (
    <table className="absolute inset-0 size-full border-collapse" style={{ tableLayout: 'fixed', fontFamily: base.fontFamily, fontSize: base.fontSize, color: base.color, lineHeight: 1.2 }}>
      <tbody>
        {cells.map((row, r) => (
          <tr key={r}>
            {row.map((c, i) => (
              <td
                key={i}
                style={{
                  border: `1px solid ${line}`,
                  padding: '3px 8px',
                  textAlign: el.style.align,
                  verticalAlign: 'middle',
                  overflow: 'hidden',
                  overflowWrap: 'anywhere',
                  ...(r === 0 && el.header !== false ? { background: el.fill ?? theme.accent, color: '#ffffff', fontWeight: 700 } : { fontWeight: base.fontWeight }),
                }}
              >
                {c}
              </td>
            ))}
          </tr>
        ))}
      </tbody>
    </table>
  );
}

export function ElementView({
  el,
  theme,
  hints = false,
  hideText = false,
  elements = [],
  extraStyle,
  live = false,
}: Readonly<{
  el: SlideElement;
  theme: Theme;
  hints?: boolean;
  hideText?: boolean;
  /** The slide's elements (connectors follow the ones they are attached to). */
  elements?: SlideElement[];
  /** Presenting: entrance animations. */
  extraStyle?: React.CSSProperties;
  /** Play a video. Thumbnails stay a still frame so they don't download the file. */
  live?: boolean;
}>) {
  if (el.kind === 'video') {
    return (
      <div className="absolute overflow-hidden" style={{ left: el.x, top: el.y, width: el.w, height: el.h, ...extraStyle }}>
        {live && el.fileId ? <Footage fileId={el.fileId} /> : (
          <div className="flex size-full items-center justify-center bg-neutral-900 text-sm text-white"><UiText s="Video" /></div>
        )}
      </div>
    );
  }
  if (el.kind === 'connector') {
    return (
      <div className="absolute inset-0" style={extraStyle}>
        <ConnectorView el={el} elements={elements} />
      </div>
    );
  }
  const text = shapeDef(el.shape).text;
  return (
    <div
      className="absolute"
      data-href={el.href || undefined}
      style={{
        left: el.x,
        top: el.y,
        width: el.w,
        height: el.h,
        cursor: el.href ? 'pointer' : undefined,
        transform: el.rotation ? `rotate(${el.rotation}deg)` : undefined,
        opacity: el.opacity,
        filter: el.shadow ? 'drop-shadow(2px 4px 4px rgba(0,0,0,.35))' : undefined,
        ...extraStyle,
      }}
    >
      {el.kind === 'image' && el.src ? (
        // Inline data: pictures drawn at slide scale; next/image adds nothing here.
        // eslint-disable-next-line @next/next/no-img-element
        <img
          src={el.src}
          alt=""
          draggable={false}
          className="pointer-events-none size-full select-none"
          style={{
            objectFit: el.pictureFit === 'contain' ? 'contain' : el.pictureFit === 'cover' ? 'cover' : 'fill',
            borderRadius: el.pictureFit && el.pictureFit !== 'fill' ? 8 : 0,
            border: el.stroke ? `${Math.max(el.strokeWidth, 1)}px solid ${el.stroke}` : undefined,
            boxSizing: 'border-box',
          }}
        />
      ) : null}
      {el.kind === 'table' && <TableGraphic el={el} theme={theme} />}
      {el.kind === 'shape' && <ShapeGraphic el={el} />}
      {el.kind === 'text' && (el.fill || el.stroke) && (
        <div
          className="absolute inset-0"
          style={{
            background: el.fill ?? undefined,
            border: el.stroke ? `${Math.max(el.strokeWidth, 1)}px solid ${el.stroke}` : undefined,
          }}
        />
      )}
      {el.kind !== 'image' && el.kind !== 'table' && !hideText && (
        el.kind === 'shape' && text ? (
          // The shape's text area (inside a star, a diamond, a callout's bubble).
          <div className="absolute" style={{ left: `${text.x * 100}%`, top: `${text.y * 100}%`, width: `${text.w * 100}%`, height: `${text.h * 100}%` }}>
            <ElementText el={el} theme={theme} hints={hints} />
          </div>
        ) : (
          <ElementText el={el} theme={theme} hints={hints} />
        )
      )}
    </div>
  );
}

/** A whole slide at `scale` (1 = 960 × 540 px). */
export function SlideView({
  slide,
  theme,
  scale,
  hints = false,
  className,
  footer = null,
  buildStyle,
  live = false,
}: Readonly<{
  slide: Slide;
  theme: Theme;
  scale: number;
  hints?: boolean;
  className?: string;
  /** The date / footer / slide number row (lib/slides/footer `slideFooter`). */
  footer?: FooterContent | null;
  /** Presenting: how each element looks at the current animation step. */
  buildStyle?: (el: SlideElement) => React.CSSProperties | undefined;
  /** Play videos on this slide. Thumbnails leave this off. */
  live?: boolean;
}>) {
  return (
    <div
      className={className}
      style={{ width: SLIDE_WIDTH * scale, height: SLIDE_HEIGHT * scale, overflow: 'hidden', position: 'relative' }}
    >
      <div
        className="absolute top-0 left-0 origin-top-left"
        style={{
          width: SLIDE_WIDTH,
          height: SLIDE_HEIGHT,
          transform: `scale(${scale})`,
          background: slide.background ?? theme.background,
        }}
      >
        {footer && <SlideFooterLayer content={footer} theme={theme} />}
        {theme.logo ? (
          // The organization's logo, top right on every slide (a "Your brand" theme).
          // eslint-disable-next-line @next/next/no-img-element
          <img
            src={theme.logo}
            alt=""
            aria-hidden="true"
            style={{ position: 'absolute', top: 20, right: 24, height: 36, maxWidth: 160, objectFit: 'contain', pointerEvents: 'none' }}
          />
        ) : null}
        {slide.elements.map((el) => (
          <ElementView key={el.id} el={el} theme={theme} hints={hints} elements={slide.elements} extraStyle={buildStyle?.(el)} live={live} />
        ))}
      </div>
    </div>
  );
}
