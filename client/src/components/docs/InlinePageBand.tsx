'use client';

import { AlignCenter, AlignLeft, AlignRight, ImagePlus, X } from 'lucide-react';
import { useEffect, useRef } from 'react';
import { Button } from '@/components/aicser-ui/button';
import { Checkbox } from '@/components/aicser-ui/checkbox';
import { NativeSelect, NativeSelectOption } from '@/components/aicser-ui/native-select';
import type { PageSetup } from '@/lib/docs/model';
import type { PageElementField, SlotAlign } from '@/lib/docs/pageElements';
import { pickImages } from '@/lib/office/files';
import { UiText, useUiText } from '@/lib/i18n/uiText';

const BAND_FONTS = ['Calibri', 'Cambria', 'Georgia', 'Garamond', 'Arial'];
const BAND_SIZES = [8, 9, 10, 11, 12, 14];

const ALIGNS: { value: SlotAlign; label: string; icon: typeof AlignLeft }[] = [
  { value: 'left', label: 'Align left', icon: AlignLeft },
  { value: 'center', label: 'Center', icon: AlignCenter },
  { value: 'right', label: 'Align right', icon: AlignRight },
];

/**
 * The header or footer, edited where it sits (double-click the margin). The bar under it sets alignment,
 * the page number, a picture and whether the first page is different.
 */
export function InlinePageBand({
  field,
  pageIndex,
  page,
  box,
  stride,
  pageHeight,
  onChange,
  onClose,
}: Readonly<{
  field: PageElementField;
  pageIndex: number;
  page: PageSetup;
  box: { top: number; right: number; bottom: number; left: number };
  stride: number;
  pageHeight: number;
  onChange: (page: PageSetup) => void;
  onClose: () => void;
}>) {
  const uiText = useUiText();
  const inputRef = useRef<HTMLTextAreaElement>(null);
  useEffect(() => {
    inputRef.current?.focus();
  }, [field, pageIndex]);

  const text = field === 'header' ? (page.header ?? '') : (page.footer ?? '');
  const align = (field === 'header' ? page.headerAlign : page.footerAlign) ?? 'left';
  const image = field === 'header' ? page.headerImage : page.footerImage;
  const dated = field === 'header' ? page.headerDate === true : page.footerDate === true;
  const font = (field === 'header' ? page.headerFont : page.footerFont) ?? '';
  const size = (field === 'header' ? page.headerSize : page.footerSize) ?? 10;
  const height = field === 'header' ? box.top : box.bottom;
  const top = pageIndex * stride + (field === 'header' ? 0 : pageHeight - height);
  const numbersHere = page.pageNumbers === field;
  const set = (patch: Partial<PageSetup>) => onChange({ ...page, ...patch });

  const addImage = async () => {
    const [picked] = await pickImages(1);
    if (!picked) return;
    if (field === 'header') set({ headerImage: picked.dataUrl });
    else set({ footerImage: picked.dataUrl });
  };

  return (
    <div
      className="absolute z-20"
      style={{ left: box.left, right: box.right, top, height: Math.max(height, 28) }}
      onMouseDown={(e) => e.stopPropagation()}
      onDoubleClick={(e) => e.stopPropagation()}
    >
      <textarea
        ref={inputRef}
        aria-label={field === 'header' ? 'Header' : 'Footer'}
        className="h-full w-full resize-none bg-white text-neutral-700 outline-none"
        style={{ textAlign: align, fontFamily: font || undefined, fontSize: `${size}pt`, lineHeight: 1.2 }}
        rows={2}
        maxLength={300}
        placeholder={field === 'header' ? 'Header' : 'Footer'}
        value={text}
        onChange={(e) => (field === 'header' ? set({ header: e.target.value }) : set({ footer: e.target.value }))}
        onKeyDown={(e) => {
          if (e.key === 'Escape') {
            e.preventDefault();
            onClose();
          }
        }}
      />
      <div
        className="absolute left-0 z-20 flex max-w-[calc(100vw-4rem)] flex-wrap items-center gap-0.5 rounded-md bg-background p-0.5 text-foreground shadow-md ring-1 ring-foreground/10"
        style={field === 'header' ? { top: '100%', marginTop: 4 } : { bottom: '100%', marginBottom: 4 }}
      >
        {ALIGNS.map(({ value, label, icon: Icon }) => (
          <Button
            key={value}
            size="icon-sm"
            variant={align === value ? 'secondary' : 'ghost'}
            aria-label={label}
            aria-pressed={align === value}
            onClick={() => (field === 'header' ? set({ headerAlign: value }) : set({ footerAlign: value }))}
          >
            <Icon />
          </Button>
        ))}
        <Button
          size="sm"
          variant={numbersHere && (page.pageNumberStyle ?? 'number') !== 'pageOf' ? 'secondary' : 'ghost'}
          aria-pressed={numbersHere && (page.pageNumberStyle ?? 'number') !== 'pageOf'}
          onClick={() =>
            set(
              numbersHere && (page.pageNumberStyle ?? 'number') !== 'pageOf'
                ? { pageNumbers: 'none' }
                : { pageNumbers: field, pageNumberStyle: 'number' }
            )
          }
        >
          1
        </Button>
        <Button
          size="sm"
          variant={numbersHere && page.pageNumberStyle === 'pageOf' ? 'secondary' : 'ghost'}
          aria-pressed={numbersHere && page.pageNumberStyle === 'pageOf'}
          onClick={() =>
            set(
              numbersHere && page.pageNumberStyle === 'pageOf'
                ? { pageNumbers: 'none' }
                : { pageNumbers: field, pageNumberStyle: 'pageOf' }
            )
          }
        >
          1 of N
        </Button>
        <label className="flex items-center gap-1 px-1 text-xs">
          <Checkbox
            checked={dated}
            onCheckedChange={(checked) => (field === 'header' ? set({ headerDate: checked === true }) : set({ footerDate: checked === true }))}
          />
          <UiText s="Date" />
        </label>
        <NativeSelect
          aria-label={uiText("Font")}
          className="w-24"
          size="sm"
          value={font}
          onChange={(e) => (field === 'header' ? set({ headerFont: e.target.value || undefined }) : set({ footerFont: e.target.value || undefined }))}
        >
          <NativeSelectOption value=""><UiText s="Theme" /></NativeSelectOption>
          {BAND_FONTS.map((name) => (
            <NativeSelectOption key={name} value={name}>
              {name}
            </NativeSelectOption>
          ))}
        </NativeSelect>
        <NativeSelect
          aria-label={uiText("Font size")}
          className="w-16"
          size="sm"
          value={String(size)}
          onChange={(e) => {
            const next = Number(e.target.value);
            if (field === 'header') set({ headerSize: next });
            else set({ footerSize: next });
          }}
        >
          {BAND_SIZES.map((pt) => (
            <NativeSelectOption key={pt} value={String(pt)}>
              {pt}
            </NativeSelectOption>
          ))}
        </NativeSelect>
        <Button size="icon-sm" variant="ghost" aria-label={uiText("Picture")} title={uiText("Picture")} onClick={() => void addImage()}>
          <ImagePlus />
        </Button>
        {image ? (
          <Button
            size="icon-sm"
            variant="ghost"
            aria-label={uiText("Remove picture")}
            onClick={() => (field === 'header' ? set({ headerImage: undefined }) : set({ footerImage: undefined }))}
          >
            <X />
          </Button>
        ) : null}
        <label className="flex items-center gap-1 px-1 text-xs">
          <Checkbox
            checked={page.differentFirstPage === true}
            onCheckedChange={(checked) => set({ differentFirstPage: checked === true })}
          />
          <UiText s="Different first page" />
        </label>
        <Button size="icon-sm" variant="ghost" aria-label={uiText("Close")} onClick={onClose}>
          <X />
        </Button>
      </div>
    </div>
  );
}
