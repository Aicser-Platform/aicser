'use client';

/**
 * Building blocks shared by every buyer screen (/tg/s/[code], /store/[code] and the marketplace /tg/m), so they all
 * look like one product.
 *
 * Scale — use these and nothing in between:
 * - Type: 11px captions and badges, 13px secondary text and chips, 15px body and buttons, 18px screen and section
 *   titles, 22px large prices and confirmation titles.
 * - Space: 4 / 8 / 12 / 16 / 24 (Tailwind 1, 2, 3, 4, 6). Screens have 16px side padding and 12px grid gaps.
 * - Corners: pills (search, chips, buttons, steppers) are fully round; image boxes, inputs and small tiles 12px;
 *   cards and category tiles 16px; sheets and the hero 24px.
 * - Surfaces: every card is CARD (white card, hairline ring, small shadow). Brand tint is TINT; accent text is
 *   ACCENT_TEXT, a shade of the brand colour that keeps contrast on white, on TINT and in dark mode.
 */
import React, { useState } from 'react';
import {
  ChevronLeft,
  ChevronRight,
  Heart,
  LayoutGrid,
  Minus,
  Package,
  PlayCircle,
  Plus,
  Search,
  ShoppingCart,
  Trash2,
  X,
} from 'lucide-react';
import { useTranslations } from 'next-intl';
import { Input } from '@/components/aicser-ui/input';
import { cn } from '@/lib/ui/utils';
import { CategoryIcon } from './categoryIcons';
import { OptionHint } from './OptionPicker';
import { formatMoney, fromPrice, initials, nameInitial, optionGroups, type StorefrontProduct } from './storefrontLib';

/** Accent for text and icons (brand "ink": --sf-ink on light surfaces, --sf-ink-dark on dark ones; teal by default). */
export const ACCENT_TEXT = 'text-[rgb(var(--sf-ink,15_118_110))] dark:text-[rgb(var(--sf-ink-dark,45_212_191))]';
/** Light brand tint behind placeholders, tiles, the hero and quiet accent buttons. */
export const TINT = 'bg-primary/10 dark:bg-primary/15';
/** The one card surface. */
export const CARD = 'rounded-2xl bg-card shadow-sm ring-1 ring-border/50';
/** Content column: header, screens, bottom nav and cart bar all share it. */
export const SHELL = 'mx-auto w-full max-w-5xl lg:max-w-6xl';
/** Product grid: 2 columns on phones, 3 from 640px, 4 from 900px. */
export const GRID = 'grid grid-cols-2 gap-3 sm:grid-cols-3 min-[900px]:grid-cols-4 lg:gap-5';
/** Buttons. */
export const PRIMARY_BTN =
  'inline-flex min-h-12 items-center justify-center gap-2 rounded-full bg-primary px-6 text-[15px] font-semibold text-primary-foreground shadow-sm transition-transform hover:bg-primary-hover active:scale-[0.98] disabled:bg-muted disabled:text-muted-foreground disabled:shadow-none';
export const SECONDARY_BTN =
  'inline-flex min-h-12 items-center justify-center gap-2 rounded-full bg-card px-6 text-[15px] font-semibold text-foreground shadow-sm ring-1 ring-border/50 transition-colors hover:bg-muted';
export const ICON_BTN =
  'flex size-10 shrink-0 items-center justify-center rounded-full bg-card text-foreground shadow-sm ring-1 ring-border/50 transition-colors hover:bg-muted';
/** A choice chip (filters, slots, saved addresses). */
export const chipClass = (on: boolean) =>
  cn(
    'inline-flex min-h-9 max-w-full shrink-0 items-center gap-2 truncate rounded-full px-4 text-[13px] font-medium transition-colors',
    on ? 'bg-primary text-primary-foreground' : 'bg-card text-foreground shadow-sm ring-1 ring-border/50 hover:bg-muted',
  );
/** A skeleton block: visible on the page background and on cards, in light and dark. */
const BONE = 'animate-pulse rounded-full bg-foreground/[0.07]';

export type MoneyFormatter = {
  /** An amount in the shop's book currency, shown in the currency the buyer picked. */
  show: (amount: number, explicitAlt?: number | null, explicitAltCcy?: string | null) => string;
  /** "≈ 6,150៛" under a price while the buyer views the book currency, or null. */
  approx: (amount: number, explicitAlt?: number | null, explicitAltCcy?: string | null) => string | null;
};

/** A formatter for one fixed currency (the marketplace, where every item carries its own). */
export function currencyMoney(currency: string): MoneyFormatter {
  return {
    show: (amount) => formatMoney(amount, currency),
    approx: (_amount, alt, altCcy) =>
      alt != null && alt > 0 && altCcy && altCcy.toUpperCase() !== currency.toUpperCase() ? `≈ ${formatMoney(alt, altCcy)}` : null,
  };
}

/** A letter that scales with its box (an SVG, so one component serves a 40px thumbnail and a full-width photo box). */
function Glyph({ text, className }: { text: string; className?: string }) {
  return (
    <svg viewBox="0 0 100 100" className={cn('size-full', className)} aria-hidden focusable="false">
      <text
        x="50"
        y="50"
        dy="0.35em"
        textAnchor="middle"
        fontSize={text.length > 1 ? 30 : 40}
        fontWeight={700}
        fill="currentColor"
        style={{ fontFamily: 'inherit' }}
      >
        {text}
      </text>
    </svg>
  );
}

/**
 * The product image box, used everywhere a product is shown. Photo or not, it is the same tinted box: without a
 * photo (or when the photo fails to load) it shows the product's initial, or a neutral package icon.
 */
export function ProductImage({
  src,
  name,
  className,
  dimmed,
  eager,
}: {
  src?: string | null;
  name: string;
  className?: string;
  dimmed?: boolean;
  eager?: boolean;
}) {
  const [failed, setFailed] = useState<string | null>(null);
  const showPhoto = Boolean(src) && failed !== src;
  const letter = nameInitial(name);
  return (
    <div className={cn('relative overflow-hidden', TINT, className)}>
      {showPhoto ? (
        // eslint-disable-next-line @next/next/no-img-element, jsx-a11y/no-noninteractive-element-interactions -- product photo from the public storefront API; onError only swaps in the placeholder
        <img
          src={src!}
          alt={name}
          loading={eager ? 'eager' : 'lazy'}
          onError={() => setFailed(src ?? null)}
          className={cn('h-full w-full object-cover', dimmed && 'opacity-60 grayscale')}
        />
      ) : (
        <div
          role="img"
          aria-label={name}
          className={cn('flex h-full w-full items-center justify-center', ACCENT_TEXT, dimmed ? 'opacity-30' : 'opacity-60')}
        >
          {letter ? <Glyph text={letter} /> : <Package className="size-1/3" strokeWidth={1.5} />}
        </div>
      )}
    </div>
  );
}

/** Store avatar: the merchant logo, or initials on the brand colour. */
export function ShopAvatar({ name, logoUrl, icon, className }: { name: string; logoUrl?: string | null; icon?: React.ReactNode; className?: string }) {
  if (logoUrl) {
    return (
      // eslint-disable-next-line @next/next/no-img-element -- merchant logo from the public storefront API
      <img src={logoUrl} alt="" width={44} height={44} className={cn('size-11 shrink-0 rounded-xl bg-white object-contain ring-1 ring-border/50', className)} />
    );
  }
  return (
    <span
      className={cn('flex size-11 shrink-0 items-center justify-center rounded-xl bg-primary text-[15px] font-bold text-primary-foreground', className)}
      aria-hidden
    >
      {icon ?? initials(name)}
    </span>
  );
}

/** Quantity stepper. `sm` is 36px high (cards, cart rows), `lg` 48px (next to a 48px button). */
export function QtyStepper({
  value,
  onDecrease,
  onIncrease,
  size = 'sm',
  trashAtOne = true,
  increaseDisabled,
}: {
  value: number;
  onDecrease: () => void;
  onIncrease: () => void;
  size?: 'sm' | 'lg';
  trashAtOne?: boolean;
  increaseDisabled?: boolean;
}) {
  const t = useTranslations('storefront');
  const lg = size === 'lg';
  const btn = cn(
    'flex shrink-0 items-center justify-center rounded-full transition-colors hover:bg-primary/15 active:scale-95 disabled:opacity-40',
    lg ? 'size-12' : 'size-9',
  );
  const icon = lg ? 'size-5' : 'size-4';
  const trash = value <= 1 && trashAtOne;
  return (
    <div
      className={cn('inline-flex shrink-0 items-center rounded-full', TINT, ACCENT_TEXT, lg ? 'h-12' : 'h-9')}
      role="group"
      aria-label={t('quantity')}
    >
      <button type="button" onClick={onDecrease} aria-label={trash ? t('remove_item') : t('decrease')} className={btn}>
        {trash ? <Trash2 className={icon} /> : <Minus className={icon} />}
      </button>
      <span
        className={cn('min-w-5 text-center font-bold tabular-nums text-foreground', lg ? 'text-[15px]' : 'text-[13px]')}
        aria-live="polite"
      >
        {value}
      </span>
      <button type="button" onClick={onIncrease} disabled={increaseDisabled} aria-label={t('increase')} className={btn}>
        <Plus className={icon} />
      </button>
    </div>
  );
}

/**
 * The card's cart action, always in the same corner and always 36px high: a round "+" that becomes a stepper once the
 * product is in the cart. Products with options open the detail sheet instead (and show how many are in the cart).
 */
export function AddToCartControl({
  name,
  qty,
  hasVariants,
  soldOut,
  onAdd,
  onChoose,
  onIncrease,
  onDecrease,
  increaseDisabled,
}: {
  name: string;
  qty: number;
  hasVariants?: boolean;
  soldOut?: boolean;
  onAdd: () => void;
  onChoose?: () => void;
  onIncrease: () => void;
  onDecrease: () => void;
  increaseDisabled?: boolean;
}) {
  const t = useTranslations('storefront');
  if (!hasVariants && qty > 0) {
    return <QtyStepper value={qty} onDecrease={onDecrease} onIncrease={onIncrease} increaseDisabled={increaseDisabled} />;
  }
  const count = qty > 0 ? (
    <span className="absolute -right-1 -top-1 flex h-4 min-w-4 items-center justify-center rounded-full bg-foreground px-1 text-[11px] font-bold leading-none text-background tabular-nums">
      {qty}
    </span>
  ) : null;
  if (hasVariants && onChoose && !soldOut) {
    return (
      <button
        type="button"
        onClick={onChoose}
        aria-label={t('choose_options', { name })}
        className="relative flex h-9 shrink-0 items-center rounded-full bg-primary px-3.5 text-[13px] font-semibold text-primary-foreground shadow-sm transition-transform hover:bg-primary-hover active:scale-95"
      >
        {t('choose')}
        {count}
      </button>
    );
  }
  return (
    <button
      type="button"
      disabled={soldOut}
      onClick={onAdd}
      aria-label={t('add_to_cart', { name })}
      className="relative flex size-9 shrink-0 items-center justify-center rounded-full bg-primary text-primary-foreground shadow-sm transition-transform hover:bg-primary-hover active:scale-90 disabled:bg-muted disabled:text-muted-foreground disabled:shadow-none"
    >
      <Plus className="size-5" strokeWidth={2.5} />
      {count}
    </button>
  );
}

export function FavoriteButton({
  active,
  onToggle,
  name,
  className,
}: {
  active: boolean;
  onToggle: () => void;
  name: string;
  className?: string;
}) {
  const t = useTranslations('storefront');
  return (
    <button
      type="button"
      onClick={onToggle}
      aria-pressed={active}
      aria-label={active ? t('unsave_product', { name }) : t('save_product', { name })}
      className={cn(
        'flex size-8 items-center justify-center rounded-full bg-card/90 shadow-sm backdrop-blur transition-transform active:scale-90',
        className,
      )}
    >
      <Heart className={cn('size-4', active ? 'fill-rose-500 text-rose-500' : 'text-foreground')} />
    </button>
  );
}

/** Price in the shop currency, the second currency smaller underneath ("$1.50" / "≈ 6,150៛"). */
export function PriceLines({
  money,
  amount,
  alt,
  altCcy,
  unit,
  large,
  from,
}: {
  money: MoneyFormatter;
  amount: number;
  alt?: number | null;
  altCcy?: string | null;
  unit?: string | null;
  large?: boolean;
  /** Options cost different amounts: this is the lowest. */
  from?: boolean;
}) {
  const t = useTranslations('storefront');
  const approx = money.approx(amount, alt, altCcy);
  return (
    <div className="min-w-0">
      {from && !large ? <p className="m-0 text-[11px] leading-4 text-muted-foreground">{t('from_label')}</p> : null}
      <p className={cn('m-0 truncate font-bold tabular-nums text-foreground', large ? 'text-[22px] leading-7' : 'text-[15px] leading-5')}>
        {from && large ? <span className="mr-1.5 text-[13px] font-normal text-muted-foreground">{t('from_label')}</span> : null}
        {money.show(amount, alt, altCcy)}
        {unit && unit !== 'each' ? (
          <span className={cn('ml-1 font-normal text-muted-foreground', large ? 'text-[13px]' : 'text-[11px]')}>/ {unit}</span>
        ) : null}
      </p>
      {approx ? (
        <p className={cn('m-0 truncate tabular-nums text-muted-foreground', large ? 'text-[13px] leading-[18px]' : 'text-[11px] leading-4')}>{approx}</p>
      ) : null}
    </div>
  );
}

/** Small overlay badge on an image (sold out, few left, video). */
function ImageBadge({ children, tone = 'neutral' }: { children: React.ReactNode; tone?: 'neutral' | 'dark' | 'warn' }) {
  return (
    <span
      className={cn(
        'inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-semibold leading-4',
        tone === 'dark'
          ? 'bg-foreground/85 text-background'
          : tone === 'warn'
            ? 'bg-amber-100 text-amber-900 dark:bg-amber-500/25 dark:text-amber-100'
            : 'bg-card/90 text-foreground',
      )}
    >
      {children}
    </span>
  );
}

export function ProductCard({
  product,
  money,
  inCartQty,
  favorite,
  meta,
  onOpen,
  onAdd,
  onIncrease,
  onDecrease,
  onToggleFavorite,
}: {
  product: StorefrontProduct;
  money: MoneyFormatter;
  inCartQty: number;
  favorite?: boolean;
  /** Extra line under the name (the marketplace shows the vendor). */
  meta?: React.ReactNode;
  onOpen: () => void;
  onAdd: () => void;
  onIncrease: () => void;
  onDecrease: () => void;
  onToggleFavorite?: () => void;
}) {
  const t = useTranslations('storefront');
  const soldOut = product.in_stock === false;
  const hasVariants = (product.variants?.length ?? 0) > 0;
  const from = fromPrice(product);
  return (
    <article className={cn('relative flex min-w-0 flex-col p-2', CARD)}>
      <button type="button" onClick={onOpen} className="flex flex-col text-left" aria-label={product.name}>
        <ProductImage src={product.photo_url} name={product.name} dimmed={soldOut} className="aspect-square w-full rounded-xl" />
        <span className="flex flex-col gap-1 px-1 pt-2">
          {product.category ? (
            <span className="truncate text-[11px] font-medium leading-4 text-muted-foreground">{product.category}</span>
          ) : null}
          <span className="line-clamp-2 text-[13px] font-medium leading-[18px] text-foreground lg:text-[15px] lg:leading-5">{product.name}</span>
          <OptionHint groups={optionGroups(product.variants)} />
        </span>
      </button>
      <div className="pointer-events-none absolute inset-x-4 top-4 flex items-start justify-between gap-1">
        <span className="flex flex-col items-start gap-1">
          {soldOut ? (
            <ImageBadge tone="dark">{t('sold_out')}</ImageBadge>
          ) : product.left !== null && product.left <= 5 ? (
            <ImageBadge tone="warn">{t('only_left', { count: product.left })}</ImageBadge>
          ) : null}
          {product.video_url ? (
            <ImageBadge>
              <PlayCircle className={cn('size-3', ACCENT_TEXT)} />
              {t('video')}
            </ImageBadge>
          ) : null}
        </span>
        {onToggleFavorite ? (
          <FavoriteButton active={Boolean(favorite)} onToggle={onToggleFavorite} name={product.name} className="pointer-events-auto" />
        ) : null}
      </div>
      {meta ? <div className="min-w-0 px-1 pt-1">{meta}</div> : null}
      <div className="mt-auto flex items-end justify-between gap-2 px-1 pb-1 pt-2">
        <PriceLines money={money} amount={from.price} from={from.varies} alt={from.price === product.price ? product.alt_price : null} altCcy={from.price === product.price ? product.alt_currency : null} />
        <AddToCartControl
          name={product.name}
          qty={inCartQty}
          hasVariants={hasVariants}
          soldOut={soldOut}
          onAdd={onAdd}
          onChoose={onOpen}
          onIncrease={onIncrease}
          onDecrease={onDecrease}
          increaseDisabled={product.left !== null && inCartQty >= product.left}
        />
      </div>
    </article>
  );
}

function CardSkeleton() {
  return (
    <div className={cn('flex flex-col p-2', CARD)}>
      <div className="aspect-square w-full animate-pulse rounded-xl bg-foreground/[0.07]" />
      <div className="flex flex-col gap-2 px-1 pt-3">
        <div className={cn(BONE, 'h-2.5 w-1/3')} />
        <div className={cn(BONE, 'h-3 w-3/4')} />
      </div>
      <div className="flex items-end justify-between px-1 pb-1 pt-4">
        <div className={cn(BONE, 'h-4 w-1/3')} />
        <div className={cn(BONE, 'size-9')} />
      </div>
    </div>
  );
}

export function ProductGridSkeleton({ count = 4 }: { count?: number }) {
  return (
    <div className={GRID} aria-hidden>
      {Array.from({ length: count }).map((_, i) => (
        <CardSkeleton key={i} />
      ))}
    </div>
  );
}

/**
 * One tile per category, all alike: the category's first product photo when there is one, else brand tint with the
 * category's initial ("All" gets the grid icon).
 */
function CategoryTile({ label, active, all, image }: { label: string; active: boolean; all?: boolean; image?: string | null }) {
  const letter = nameInitial(label);
  const [failed, setFailed] = useState<string | null>(null);
  if (image && failed !== image && !all) {
    return (
      <span
        className={cn('relative flex size-14 overflow-hidden rounded-2xl transition-shadow', TINT, active && 'ring-2 ring-primary ring-offset-2 ring-offset-background')}
        aria-hidden
      >
        {/* eslint-disable-next-line @next/next/no-img-element, jsx-a11y/no-noninteractive-element-interactions -- product photo from the public storefront API; onError swaps in the letter tile */}
        <img src={image} alt="" loading="lazy" onError={() => setFailed(image)} className="h-full w-full object-cover" />
      </span>
    );
  }
  return (
    <span
      className={cn(
        'flex size-14 items-center justify-center rounded-2xl transition-colors',
        active ? 'bg-primary text-primary-foreground shadow-sm' : cn(TINT, ACCENT_TEXT),
      )}
      aria-hidden
    >
      {all ? <LayoutGrid className="size-6" /> : <CategoryIcon name={label} className="size-6" fallback={letter ? <Glyph text={letter} className="size-10" /> : <Package className="size-6" />} />}
    </span>
  );
}

/** Horizontal category picker: "All" first, then every category, same tile for each. */
export function CategoryRail({
  categories,
  value,
  onChange,
  allLabel,
  label,
  images,
}: {
  categories: string[];
  value: string;
  onChange: (category: string) => void;
  allLabel: string;
  label: string;
  /** A photo per category (the marketplace sends the first product photo in each). */
  images?: Record<string, string>;
}) {
  return (
    <div className="-mx-4 flex gap-2 overflow-x-auto px-4 pb-1 [scrollbar-width:none]" role="group" aria-label={label}>
      {['', ...categories].map((cat) => {
        const active = value === cat;
        const text = cat || allLabel;
        return (
          <button
            key={cat || '__all'}
            type="button"
            aria-pressed={active}
            onClick={() => onChange(cat)}
            className="flex w-[72px] shrink-0 flex-col items-center gap-1 rounded-2xl py-1"
          >
            <CategoryTile label={text} active={active} all={!cat} image={cat ? images?.[cat] : null} />
            <span
              className={cn(
                'line-clamp-1 w-full text-center text-[11px] leading-4',
                active ? 'font-semibold text-foreground' : 'text-muted-foreground',
              )}
            >
              {text}
            </span>
          </button>
        );
      })}
    </div>
  );
}

/** A bigger category card (Categories screen): the same tint and initial as the rail tile. */
export function CategoryCard({ label, active, all, image, onClick }: { label: string; active: boolean; all?: boolean; image?: string | null; onClick: () => void }) {
  const letter = nameInitial(label);
  const [failed, setFailed] = useState<string | null>(null);
  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={active}
      className={cn('flex flex-col p-2 text-left', CARD, active && 'ring-2 ring-primary')}
    >
      <span className={cn('flex aspect-[4/3] w-full items-center justify-center overflow-hidden rounded-xl', TINT, ACCENT_TEXT)} aria-hidden>
        {image && image !== failed ? (
          // eslint-disable-next-line @next/next/no-img-element, jsx-a11y/no-noninteractive-element-interactions -- picture from the public storefront API; onError swaps in the icon
          <img src={image} alt="" loading="lazy" onError={() => setFailed(image)} className="h-full w-full object-cover" />
        ) : all ? <LayoutGrid className="size-10" /> : <CategoryIcon name={label} className="size-10" fallback={letter ? <Glyph text={letter} className="size-20 opacity-70" /> : <Package className="size-10" />} />}
      </span>
      <span className="px-1 pb-1 pt-2 text-[15px] font-semibold leading-5">{label}</span>
    </button>
  );
}

/** Top of a browse screen: avatar, name (+ verified mark), subtitle and actions. */
export function StoreHeader({
  avatar,
  title,
  badge,
  subtitle,
  actions,
}: {
  avatar: React.ReactNode;
  title: string;
  badge?: React.ReactNode;
  subtitle?: React.ReactNode;
  actions?: React.ReactNode;
}) {
  return (
    <div className="flex min-h-11 items-center gap-3">
      {avatar}
      <div className="min-w-0 flex-1">
        <h1 className="m-0 flex items-center gap-1 text-lg font-bold leading-6">
          <span className="truncate">{title}</span>
          {badge}
        </h1>
        {subtitle ? <p className="m-0 truncate text-[13px] leading-[18px] text-muted-foreground">{subtitle}</p> : null}
      </div>
      {actions}
    </div>
  );
}

/** Search pill with a clear button, and an optional control on its right (filters, sort). */
export function SearchField({
  value,
  onChange,
  placeholder,
  inputRef,
  onFocus,
  onBlur,
  onSubmit,
  trailing,
}: {
  value: string;
  onChange: (value: string) => void;
  placeholder: string;
  inputRef?: React.Ref<HTMLInputElement>;
  onFocus?: () => void;
  onBlur?: () => void;
  onSubmit?: () => void;
  trailing?: React.ReactNode;
}) {
  const t = useTranslations('storefront');
  return (
    <form
      role="search"
      className="flex items-center gap-2"
      onSubmit={(e) => {
        e.preventDefault();
        onSubmit?.();
      }}
    >
      <div className="relative min-w-0 flex-1">
        <Search className="pointer-events-none absolute left-4 top-1/2 size-[18px] -translate-y-1/2 text-muted-foreground" />
        <Input
          ref={inputRef}
          type="search"
          enterKeyHint="search"
          value={value}
          onChange={(e) => onChange(e.target.value)}
          onFocus={onFocus}
          onBlur={onBlur}
          placeholder={placeholder}
          aria-label={placeholder}
          className="h-12 w-full rounded-full border-0 bg-card pl-12 pr-12 text-[15px] shadow-sm ring-1 ring-border/50"
        />
        {value ? (
          <button
            type="button"
            onClick={() => onChange('')}
            className="absolute right-2 top-1/2 flex size-8 -translate-y-1/2 items-center justify-center rounded-full text-muted-foreground hover:bg-muted"
            aria-label={t('clear_search')}
          >
            <X className="size-4" />
          </button>
        ) : null}
      </div>
      {trailing}
    </form>
  );
}

export function ScreenHeader({ title, onBack, right }: { title: string; onBack?: () => void; right?: React.ReactNode }) {
  const t = useTranslations('storefront');
  return (
    <div className="flex min-h-11 items-center gap-3">
      {onBack ? (
        <button type="button" onClick={onBack} aria-label={t('back')} className={ICON_BTN}>
          <ChevronLeft className="size-5" />
        </button>
      ) : null}
      <h2 className="m-0 min-w-0 flex-1 truncate text-lg font-bold leading-6">{title}</h2>
      {right}
    </div>
  );
}

export function SectionTitle({ title, action }: { title: string; action?: React.ReactNode }) {
  return (
    <div className="flex min-h-6 items-center justify-between gap-2">
      <h3 className="m-0 text-lg font-bold leading-6">{title}</h3>
      {action}
    </div>
  );
}

export function EmptyState({ icon, text, action }: { icon: React.ReactNode; text: string; action?: React.ReactNode }) {
  return (
    <div className="flex flex-1 flex-col items-center justify-center gap-3 px-6 py-12 text-center">
      <span className={cn('flex size-16 items-center justify-center rounded-full', TINT, ACCENT_TEXT)}>{icon}</span>
      <p className="m-0 max-w-xs text-[15px] leading-5 text-muted-foreground">{text}</p>
      {action}
    </div>
  );
}

export type StoreTab = 'home' | 'categories' | 'saved' | 'cart' | 'orders';

export type NavItem<T extends string> = { id: T; label: string; icon: React.ReactNode; badge?: number };

/** Tab bar, 64px high plus the safe area, in the same column as the content. */
export function BottomNav<T extends string>({ items, active, onSelect, hideOnDesktop }: {
  items: NavItem<T>[]; active: T; onSelect: (id: T) => void;
  /** The page has a TopNav for wide windows. */
  hideOnDesktop?: boolean;
}) {
  const t = useTranslations('storefront');
  return (
    <nav
      aria-label={t('nav_label')}
      className={cn(
        SHELL,
        'fixed inset-x-0 bottom-0 z-30 border-t bg-card/95 pb-[env(safe-area-inset-bottom)] backdrop-blur',
        hideOnDesktop ? 'lg:hidden' : 'min-[1024px]:rounded-t-2xl min-[1024px]:border-x',
      )}
    >
      {/* On a wide window the tabs stay together in the middle instead of spreading across the whole column. */}
      <ul className="m-0 mx-auto flex h-16 max-w-xl list-none p-0">
        {items.map((it) => {
          const on = active === it.id;
          return (
            <li key={it.id} className="min-w-0 flex-1">
              <button
                type="button"
                onClick={() => onSelect(it.id)}
                aria-current={on ? 'page' : undefined}
                className={cn(
                  'relative flex h-full w-full flex-col items-center justify-center gap-1 px-1 text-[11px] leading-4 transition-colors',
                  on ? cn('font-semibold', ACCENT_TEXT) : 'text-muted-foreground hover:text-foreground',
                )}
              >
                {on ? <span className="absolute top-0 h-[3px] w-8 rounded-b-full bg-primary" aria-hidden /> : null}
                <span className="relative">
                  {it.icon}
                  {it.badge ? (
                    <span className="absolute -right-3 -top-2 flex h-[18px] min-w-[18px] items-center justify-center rounded-full bg-primary px-1 text-[11px] font-bold leading-none text-primary-foreground tabular-nums ring-2 ring-card">
                      {it.badge > 99 ? '99+' : it.badge}
                    </span>
                  ) : null}
                </span>
                <span className="max-w-full truncate">{it.label}</span>
              </button>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}

/** The same sections across the top of a wide window: the shop on the left, sections and cart on the right. */
export function TopNav<T extends string>({ brand, items, active, onSelect }: { brand: React.ReactNode; items: NavItem<T>[]; active: T; onSelect: (id: T) => void }) {
  const t = useTranslations('storefront');
  return (
    <div className="sticky top-0 z-30 hidden border-b bg-card/95 backdrop-blur lg:block">
      <div className={cn(SHELL, 'flex h-[72px] items-center justify-between gap-6 px-4')}>
        {brand}
        <nav aria-label={t('nav_label')}>
          <ul className="m-0 flex list-none items-center gap-1 p-0">
            {items.map((it) => {
              const on = active === it.id;
              return (
                <li key={it.id}>
                  <button
                    type="button"
                    onClick={() => onSelect(it.id)}
                    aria-current={on ? 'page' : undefined}
                    className={cn(
                      'flex h-10 items-center gap-2 rounded-full px-4 text-[15px] transition-colors [&_svg]:size-5',
                      on ? cn('font-semibold', TINT, ACCENT_TEXT) : 'text-foreground hover:bg-muted',
                    )}
                  >
                    {it.icon}
                    {it.label}
                    {it.badge ? (
                      <span className="flex h-5 min-w-5 items-center justify-center rounded-full bg-primary px-1 text-[11px] font-bold leading-none text-primary-foreground tabular-nums">
                        {it.badge > 99 ? '99+' : it.badge}
                      </span>
                    ) : null}
                  </button>
                </li>
              );
            })}
          </ul>
        </nav>
      </div>
    </div>
  );
}

/** Floating "View cart" bar above the tab bar (web only: Telegram shows its own main button). */
export function CartBar({ label, total, onClick, aboveNav = true, topNavOnDesktop }: { label: string; total: string; onClick: () => void; aboveNav?: boolean; topNavOnDesktop?: boolean }) {
  return (
    <div
      className={cn(
        SHELL,
        'pointer-events-none fixed inset-x-0 z-20 flex justify-center px-4',
        aboveNav ? 'bottom-[calc(4.5rem+env(safe-area-inset-bottom))]' : 'bottom-[calc(1rem+env(safe-area-inset-bottom))]',
        topNavOnDesktop && 'lg:hidden',
      )}
    >
      <button
        type="button"
        onClick={onClick}
        className="pointer-events-auto flex h-12 w-full max-w-md items-center gap-3 rounded-full bg-primary pl-4 pr-3 text-primary-foreground shadow-lg transition-transform hover:bg-primary-hover active:scale-[0.98]"
      >
        <ShoppingCart className="size-5 shrink-0" />
        <span className="min-w-0 flex-1 truncate text-left text-[15px] font-semibold">{label}</span>
        <span className="shrink-0 text-[15px] font-bold tabular-nums">{total}</span>
        <ChevronRight className="size-5 shrink-0" />
      </button>
    </div>
  );
}

/** What a browse screen looks like before the shop has loaded: same boxes, no brand colour, nothing moves after. */
export function StorefrontSkeleton({ label }: { label: string }) {
  return (
    <div className={cn(SHELL, 'flex min-h-dvh flex-col')} aria-busy="true" aria-label={label}>
      <div className="flex flex-col gap-3 px-4 pb-3 pt-3">
        <div className="flex min-h-11 items-center gap-3">
          <div className="size-11 shrink-0 animate-pulse rounded-xl bg-foreground/[0.07]" />
          <div className="flex min-w-0 flex-1 flex-col gap-2">
            <div className={cn(BONE, 'h-4 w-40 max-w-full')} />
            <div className={cn(BONE, 'h-3 w-24')} />
          </div>
          <div className={cn(BONE, 'size-10 shrink-0')} />
        </div>
        <div className="flex items-center gap-2">
          <div className={cn(BONE, 'h-12 flex-1')} />
          <div className={cn(BONE, 'size-12 shrink-0')} />
        </div>
      </div>
      <div className="flex flex-col gap-6 px-4 pt-1">
        <div className="h-36 animate-pulse rounded-3xl bg-foreground/[0.07]" />
        <div className="-mx-4 flex gap-2 overflow-hidden px-4 pb-1">
          {Array.from({ length: 5 }).map((_, i) => (
            <div key={i} className="flex w-[72px] shrink-0 flex-col items-center gap-1 py-1">
              <div className="size-14 animate-pulse rounded-2xl bg-foreground/[0.07]" />
              <div className={cn(BONE, 'h-2.5 w-10')} />
            </div>
          ))}
        </div>
        <div className="flex flex-col gap-3">
          <div className="flex min-h-6 items-center justify-between">
            <div className={cn(BONE, 'h-4 w-28')} />
            <div className={cn(BONE, 'h-3 w-16')} />
          </div>
          <ProductGridSkeleton count={4} />
        </div>
      </div>
    </div>
  );
}
