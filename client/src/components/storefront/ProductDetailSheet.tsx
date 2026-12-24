'use client';

/**
 * One product: photo, price (both currencies), stock, sizes and colours, quantity, Buy now and Add to cart. A sheet from
 * the bottom on a phone, a two-column window on a computer. With options, the buyer chooses: nothing is picked for them,
 * so nobody orders a size they didn't mean.
 */
import React, { useRef, useState } from 'react';
import { BadgeCheck, ChevronRight, PlayCircle, ShoppingCart, Truck, X } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { Sheet, SheetContent, SheetTitle } from '@/components/aicser-ui/sheet';
import { cn } from '@/lib/ui/utils';
import {
  ACCENT_TEXT,
  CARD,
  FavoriteButton,
  PRIMARY_BTN,
  PriceLines,
  ProductImage,
  QtyStepper,
  SECONDARY_BTN,
  SectionTitle,
  ShopAvatar,
  TINT,
  type MoneyFormatter,
} from './StorefrontParts';
import { OptionPicker } from './OptionPicker';
import { deliveryFeeKind, fromPrice, optionGroups, pickedOption, pickOption, unitPrice, type StorefrontInfo, type StorefrontProduct, type VariantOption } from './storefrontLib';

export function ProductDetailSheet({
  product,
  info,
  money,
  favorite,
  related,
  onToggleFavorite,
  onOpenProduct,
  onAdd,
  onBuyNow,
  onClose,
  shop,
}: {
  product: StorefrontProduct | null;
  info: StorefrontInfo;
  money: MoneyFormatter;
  favorite?: boolean;
  related: StorefrontProduct[];
  /** Leave out to hide the heart (the marketplace keeps no favourites). */
  onToggleFavorite?: (p: StorefrontProduct) => void;
  onOpenProduct: (p: StorefrontProduct) => void;
  /** The marketplace: who sells it, with a link to that shop's own store. */
  shop?: { name: string; verified?: boolean; logoUrl?: string | null; href?: string | null };
  onAdd: (p: StorefrontProduct, variant: VariantOption | undefined, quantity: number) => void;
  /** Adds it and goes to the cart. */
  onBuyNow?: (p: StorefrontProduct, variant: VariantOption | undefined, quantity: number) => void;
  onClose: () => void;
}) {
  const t = useTranslations('storefront');
  const variants = product?.variants ?? [];
  const groups = optionGroups(variants);
  // A newly opened product starts with nothing chosen (except where there is only one choice), quantity 1.
  const [sel, setSel] = useState<{ id: string | null; picks: (string | null)[]; qty: number; asked: boolean }>({ id: null, picks: [], qty: 1, asked: false });
  if (product && sel.id !== product.id) {
    setSel({ id: product.id, picks: groups.map((g) => (g.values.length === 1 ? g.values[0] : null)), qty: 1, asked: false });
  }
  const optionsRef = useRef<HTMLDivElement | null>(null);
  const qty = sel.qty;
  const setQty = (fn: (q: number) => number) => setSel((prev) => ({ ...prev, qty: fn(prev.qty) }));

  const variant = pickedOption(variants, groups, sel.picks);
  const toChoose = variants.length > 0 && !variant;
  const stock = variant ? variant.stock ?? product?.left ?? null : product?.left ?? null;
  const soldOut = product?.in_stock === false || (variants.length > 0 && variants.every((v) => v.stock !== null && v.stock <= 0)) || Boolean(variant && stock !== null && stock <= 0);
  const from = product ? fromPrice(product) : { price: 0, varies: false };
  const price = product && variant ? unitPrice(product, variant) : from.price;
  const plain = Boolean(product && price === product.price);
  /** Runs once a size and colour are chosen; before that it points at what is missing. */
  const withChoice = (act: (p: StorefrontProduct, v: VariantOption | undefined, q: number) => void) => {
    if (!product) return;
    if (toChoose) {
      setSel((prev) => ({ ...prev, asked: true }));
      optionsRef.current?.scrollIntoView({ block: 'center', behavior: 'smooth' });
      return;
    }
    act(product, variant, qty);
  };

  const deliveryText = info.delivers
    ? [
        deliveryFeeKind(info) === 'fee' ? t('delivery_fee_value', { fee: money.show(info.delivery_fee ?? 0) }) : t('delivery_fee_confirmed_by_shop'),
        info.free_delivery_over ? t('free_over', { amount: money.show(info.free_delivery_over) }) : null,
        info.delivery_eta,
      ]
        .filter(Boolean)
        .join(' · ')
    : info.address || null;

  return (
    <Sheet open={Boolean(product)} onOpenChange={(open) => { if (!open) onClose(); }}>
      <SheetContent
        side="bottom"
        showCloseButton={false}
        aria-describedby={undefined}
        className="mx-auto flex max-h-[92dvh] w-full max-w-xl flex-col overflow-hidden rounded-t-3xl border-0 bg-background p-0 md:max-w-4xl md:data-[side=bottom]:bottom-[max(2rem,8dvh)] md:data-[side=bottom]:max-h-[84dvh] md:data-[side=bottom]:rounded-3xl"
      >
        {product ? (
          <>
            <div className="min-h-0 flex-1 overflow-y-auto overflow-x-hidden md:grid md:grid-cols-2 md:items-start">
              <div className="relative md:sticky md:top-0 md:p-4">
                <ProductImage
                  src={product.photo_url}
                  name={product.name}
                  dimmed={product.in_stock === false}
                  eager
                  className={cn('w-full md:aspect-square md:max-h-none md:rounded-2xl', product.photo_url ? 'aspect-square max-h-[48dvh]' : 'h-44 md:h-auto')}
                />
                <span className="absolute left-1/2 top-2 h-1 w-10 -translate-x-1/2 rounded-full bg-foreground/20 md:hidden" aria-hidden />
                <div className="absolute inset-x-4 top-4 flex justify-between md:inset-x-8 md:top-8">
                  <button
                    type="button"
                    onClick={onClose}
                    aria-label={t('close')}
                    className="flex size-10 items-center justify-center rounded-full bg-card/90 shadow-sm backdrop-blur"
                  >
                    <X className="size-5" />
                  </button>
                  {onToggleFavorite ? (
                    <FavoriteButton active={Boolean(favorite)} onToggle={() => onToggleFavorite(product)} name={product.name} className="size-10" />
                  ) : null}
                </div>
              </div>

              <div className="flex flex-col gap-5 p-4 md:py-8 md:pl-4 md:pr-8">
                <div className="flex flex-col gap-2">
                  <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-[13px] text-muted-foreground">
                    {product.category ? <span className={cn('rounded-full px-3 py-0.5 text-[11px] font-semibold', TINT, ACCENT_TEXT)}>{product.category}</span> : null}
                    <span className="inline-flex items-center gap-1">
                      {info.verified ? <BadgeCheck className={cn('size-3.5', ACCENT_TEXT)} /> : null}
                      {info.name}
                    </span>
                  </div>
                  <SheetTitle className="m-0 text-[22px] font-bold leading-7">{product.name}</SheetTitle>
                  <div className="flex flex-wrap items-end justify-between gap-2">
                    <PriceLines
                      money={money}
                      amount={price}
                      from={toChoose && from.varies}
                      alt={plain ? product.alt_price : null}
                      altCcy={plain ? product.alt_currency : null}
                      unit={product.unit}
                      large
                    />
                    {soldOut ? (
                      <span className="rounded-full bg-destructive/10 px-3 py-1 text-[11px] font-semibold text-destructive">{t('sold_out')}</span>
                    ) : (
                      <span className="rounded-full bg-emerald-500/10 px-3 py-1 text-[11px] font-semibold text-emerald-700 dark:text-emerald-300">
                        {stock !== null ? t('in_stock_count', { count: stock }) : t('in_stock')}
                      </span>
                    )}
                  </div>
                </div>

                {variants.length > 0 ? (
                  <div ref={optionsRef}>
                    <OptionPicker
                      variants={variants}
                      groups={groups}
                      picks={sel.picks}
                      showMissing={sel.asked}
                      priceOf={groups.length === 1 && from.varies ? (value) => {
                        const v = pickedOption(variants, groups, [value]);
                        return v ? money.show(unitPrice(product, v)) : null;
                      } : undefined}
                      onPick={(g, value) => setSel((prev) => ({ ...prev, picks: pickOption(variants, groups, prev.picks, g, value), qty: 1 }))}
                    />
                  </div>
                ) : null}

                {!soldOut ? (
                  <div className="flex items-center justify-between gap-3">
                    <span className="text-[15px] font-semibold">{t('quantity')}</span>
                    <QtyStepper
                      value={qty}
                      trashAtOne={false}
                      onDecrease={() => setQty((q) => Math.max(1, q - 1))}
                      onIncrease={() => setQty((q) => q + 1)}
                      increaseDisabled={stock !== null && qty >= stock}
                    />
                  </div>
                ) : null}

                {shop ? (
                  <div className={cn(CARD, 'flex items-center gap-3 p-3')}>
                    <ShopAvatar name={shop.name} logoUrl={shop.logoUrl} className="size-10 text-[13px]" />
                    <div className="min-w-0 flex-1">
                      <p className="m-0 text-[11px] leading-4 text-muted-foreground">{t('sold_by')}</p>
                      <p className="m-0 flex items-center gap-1 text-[15px] font-semibold leading-5">
                        <span className="truncate">{shop.name}</span>
                        {shop.verified ? <BadgeCheck className={cn('size-4 shrink-0', ACCENT_TEXT)} aria-label={t('verified_merchant')} /> : null}
                      </p>
                    </div>
                    {shop.href ? (
                      <a
                        href={shop.href}
                        className={cn('inline-flex min-h-9 shrink-0 items-center gap-1 rounded-full pl-3 pr-2 text-[13px] font-semibold', TINT, ACCENT_TEXT)}
                      >
                        {t('visit_shop')}
                        <ChevronRight className="size-4" />
                      </a>
                    ) : null}
                  </div>
                ) : null}

                <div className={cn(CARD, 'flex items-center gap-3 p-3 text-[15px]')}>
                  <span className={cn('flex size-9 shrink-0 items-center justify-center rounded-full', TINT, ACCENT_TEXT)}>
                    <Truck className="size-4" />
                  </span>
                  <div className="min-w-0">
                    <p className="m-0 font-medium">{info.delivers ? t('delivery') : t('pickup')}</p>
                    {deliveryText ? <p className="m-0 text-[13px] text-muted-foreground">{deliveryText}</p> : null}
                  </div>
                </div>

                {product.description ? (
                  <div className="flex flex-col gap-2">
                    <SectionTitle title={t('description')} />
                    <p className="m-0 whitespace-pre-line text-[15px] leading-6 text-muted-foreground">{product.description}</p>
                  </div>
                ) : null}

                {product.video_url ? (
                  <a
                    href={product.video_url}
                    target="_blank"
                    rel="noreferrer"
                    className={cn('inline-flex min-h-10 w-fit items-center gap-2 rounded-full px-4 text-[13px] font-semibold', TINT, ACCENT_TEXT)}
                  >
                    <PlayCircle className="size-4" />
                    {t('watch_video')}
                  </a>
                ) : null}

                {related.length > 0 ? (
                  <div className="flex flex-col gap-2">
                    <SectionTitle title={t('more_like_this')} />
                    <div className="-mx-4 flex gap-3 overflow-x-auto px-4 pb-1">
                      {related.map((r) => (
                        <button
                          key={r.id}
                          type="button"
                          onClick={() => onOpenProduct(r)}
                          className={cn(CARD, 'flex w-32 shrink-0 flex-col p-2 text-left')}
                        >
                          <ProductImage src={r.photo_url} name={r.name} dimmed={r.in_stock === false} className="aspect-square w-full rounded-xl" />
                          <span className="line-clamp-2 min-h-9 px-1 pt-2 text-[13px] font-medium leading-[18px]">{r.name}</span>
                          <span className="px-1 pt-1 text-[13px] font-bold tabular-nums">{fromPrice(r).varies ? `${t('from_label')} ` : ''}{money.show(fromPrice(r).price)}</span>
                        </button>
                      ))}
                    </div>
                  </div>
                ) : null}
              </div>
            </div>

            <div className="border-t bg-card px-4 pb-[calc(0.75rem+env(safe-area-inset-bottom))] pt-3 md:px-8">
              <div className="flex items-center gap-3 md:ml-auto md:w-[calc(50%-0.25rem)]">
                {onBuyNow && !soldOut ? (
                  <button type="button" onClick={() => withChoice(onBuyNow)} className={cn(SECONDARY_BTN, 'shrink-0 border border-solid border-foreground px-5 shadow-none ring-0')}>
                    {t('buy_now')}
                  </button>
                ) : null}
                <button type="button" disabled={soldOut} onClick={() => withChoice(onAdd)} className={cn(PRIMARY_BTN, 'min-w-0 flex-1 px-4')}>
                  <ShoppingCart className="size-5 shrink-0" />
                  <span className="truncate">
                    {soldOut ? t('sold_out') : toChoose ? t('add_to_cart_short') : t('add_to_cart_total', { total: money.show(price * qty, plain && qty === 1 ? product.alt_price : null, product.alt_currency) })}
                  </span>
                </button>
              </div>
            </div>
          </>
        ) : null}
      </SheetContent>
    </Sheet>
  );
}
