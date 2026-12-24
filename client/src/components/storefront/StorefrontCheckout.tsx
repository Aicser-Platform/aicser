'use client';

/** Cart (items, promo code, totals) and Checkout (fulfilment, address, contact, payment, place order). */
import React from 'react';
import {
  ArrowRight,
  CreditCard,
  Loader2,
  LocateFixed,
  MapPin,
  QrCode,
  ShieldCheck,
  ShoppingCart,
  Store,
  Tag,
  Trash2,
  Truck,
  X,
} from 'lucide-react';
import { useTranslations } from 'next-intl';
import { Input } from '@/components/aicser-ui/input';
import { cn } from '@/lib/ui/utils';
import {
  ACCENT_TEXT,
  CARD,
  chipClass,
  EmptyState,
  ICON_BTN,
  PRIMARY_BTN,
  ProductImage,
  QtyStepper,
  ScreenHeader,
  SECONDARY_BTN,
  SHELL,
  type MoneyFormatter,
} from './StorefrontParts';
import {
  deliveryFeeKind,
  formatMoney,
  freeDeliveryProgress,
  orderFeeStatus,
  type CartItem,
  type CheckoutQuote,
  type CustomerProfile,
  type SavedAddress,
  type StorefrontInfo,
} from './storefrontLib';

/** Values sent in the order note stay in English for the merchant; the buyer sees them translated. */
export const DROPOFF_SLOTS = [
  ['ASAP (<24h)', 'slot_asap'],
  ['Afternoon (1–5 PM)', 'slot_afternoon'],
  ['Evening (5–9 PM)', 'slot_evening'],
  ['Tomorrow morning', 'slot_tomorrow'],
] as const;
export const RIDER_INSTRUCTIONS = [
  ['Call me on arrival', 'rider_call'],
  ['Leave at reception / gate', 'rider_leave'],
] as const;

export type CheckoutState = {
  fulfilment: 'Pickup' | 'Delivery';
  setFulfilment: (v: 'Pickup' | 'Delivery') => void;
  dropoffTime: string;
  setDropoffTime: (v: string) => void;
  riderInstruction: string;
  setRiderInstruction: (v: string) => void;
  addrLine1: string;
  setAddrLine1: (v: string) => void;
  addrLandmark: string;
  setAddrLandmark: (v: string) => void;
  addrPhone: string;
  setAddrPhone: (v: string) => void;
  addrCoords: { lat: number; lng: number } | null;
  locating: boolean;
  captureGpsPin: () => void;
  savedAddresses: SavedAddress[];
  applySavedAddress: (a: SavedAddress) => void;
  promoInput: string;
  setPromoInput: (v: string) => void;
  appliedPromo: string;
  setAppliedPromo: (v: string) => void;
  note: string;
  setNote: (v: string) => void;
  guestName: string;
  setGuestName: (v: string) => void;
  guestEmail: string;
  setGuestEmail: (v: string) => void;
  quote: CheckoutQuote | null;
  cartSubtotal: number;
  grandTotal: number;
  submitting: boolean;
  checkoutError: string | null;
};

const card = cn(CARD, 'p-4');
const sectionLabel = 'm-0 mb-3 flex items-center gap-2 text-[15px] font-bold leading-5';
const chip = chipClass;
const primaryBtn = cn(PRIMARY_BTN, 'w-full');
const field = 'h-12 w-full rounded-xl text-[15px]';

/** The screen's main action, fixed at the bottom of the content column (above the tab bar on Cart). */
function StickyBar({ children, aboveNav }: { children: React.ReactNode; aboveNav?: boolean }) {
  return (
    <div
      className={cn(
        SHELL,
        'fixed inset-x-0 z-20 border-t bg-card/95 px-4 pt-3 backdrop-blur',
        aboveNav ? 'bottom-[calc(4rem+env(safe-area-inset-bottom))] pb-3 lg:bottom-0' : 'bottom-0 pb-[calc(0.75rem+env(safe-area-inset-bottom))]',
      )}
    >
      <div className="mx-auto max-w-xl">{children}</div>
    </div>
  );
}

function Totals({ info, money, s, activeCurrency }: { info: StorefrontInfo; money: MoneyFormatter; s: CheckoutState; activeCurrency: string }) {
  const t = useTranslations('storefront');
  const { quote } = s;
  // The server's quote says what a 0 fee means; before it arrives, the shop's own setting (never "Free" by default).
  const feeStatus = quote?.shipping_fee_status ?? (quote ? orderFeeStatus({ fulfilment: s.fulfilment, shipping_fee: quote.shipping_fee }) : deliveryFeeKind(info) === 'fee' ? 'charged' : 'to_confirm');
  return (
    <dl className="m-0 flex flex-col gap-2 text-[15px]">
      <div className="flex justify-between text-muted-foreground">
        <dt>{t('subtotal_label')}</dt>
        <dd className="m-0 tabular-nums">{money.show(quote?.subtotal ?? s.cartSubtotal)}</dd>
      </div>
      {s.fulfilment === 'Delivery' && info.delivers ? (
        <div className="flex justify-between gap-2 text-muted-foreground">
          <dt>{t('delivery_fee_label')}</dt>
          <dd className="m-0 text-right tabular-nums">
            {feeStatus === 'charged'
              ? money.show(quote?.shipping_fee ?? info.delivery_fee ?? 0)
              : feeStatus === 'free'
                ? t('free_label')
                : t('delivery_fee_tbc')}
          </dd>
        </div>
      ) : null}
      {quote && quote.discount > 0 ? (
        <div className="flex justify-between text-emerald-700 dark:text-emerald-300">
          <dt>
            {t('discount_label')}
            {quote.promo_code ? ` (${quote.promo_code})` : ''}
          </dt>
          <dd className="m-0 tabular-nums">-{money.show(quote.discount)}</dd>
        </div>
      ) : null}
      <div className="flex items-baseline justify-between border-t pt-3">
        <dt className="text-[15px] font-bold">{t('total_label')}</dt>
        <dd className="m-0 text-right">
          <span className="block text-[22px] font-bold leading-7 tabular-nums">{money.show(s.grandTotal)}</span>
          {activeCurrency !== info.currency ? (
            <span className="block text-[11px] tabular-nums text-muted-foreground">{t('billed_in', { amount: formatMoney(s.grandTotal, info.currency) })}</span>
          ) : money.approx(s.grandTotal) ? (
            <span className="block text-[11px] tabular-nums text-muted-foreground">{money.approx(s.grandTotal)}</span>
          ) : null}
        </dd>
      </div>
      {s.fulfilment === 'Delivery' && info.delivers && feeStatus === 'to_confirm' ? (
        <p className="m-0 text-right text-[11px] text-muted-foreground">{t('total_excludes_delivery')}</p>
      ) : null}
    </dl>
  );
}

export function CartStep({
  info,
  cart,
  money,
  activeCurrency,
  s,
  onBack,
  onUpdateQty,
  onRemove,
  onClear,
  onCheckout,
  onBrowse,
}: {
  info: StorefrontInfo;
  cart: CartItem[];
  money: MoneyFormatter;
  activeCurrency: string;
  s: CheckoutState;
  onBack: () => void;
  onUpdateQty: (key: string, delta: number) => void;
  onRemove: (key: string) => void;
  onClear: () => void;
  onCheckout: () => void;
  onBrowse: () => void;
}) {
  const t = useTranslations('storefront');
  const count = cart.reduce((n, i) => n + i.quantity, 0);
  const threshold = s.quote?.free_delivery_over ?? info.free_delivery_over ?? null;
  const progress = s.fulfilment === 'Delivery' && info.delivers ? freeDeliveryProgress(s.quote?.subtotal ?? s.cartSubtotal, threshold) : null;

  if (cart.length === 0) {
    return (
      <main className="flex flex-1 flex-col gap-4 px-4 pt-3">
        <ScreenHeader title={t('your_cart')} onBack={onBack} />
        <EmptyState
          icon={<ShoppingCart className="size-7" />}
          text={t('cart_empty')}
          action={
            <button type="button" onClick={onBrowse} className={PRIMARY_BTN}>
              {t('browse_products')}
            </button>
          }
        />
      </main>
    );
  }

  return (
    <main className="flex flex-1 flex-col gap-4 px-4 pt-3">
      <ScreenHeader
        title={t('cart_title', { count })}
        onBack={onBack}
        right={
          <button
            type="button"
            onClick={onClear}
            aria-label={t('clear_cart')}
            className={cn(ICON_BTN, 'text-destructive')}
          >
            <Trash2 className="size-4" />
          </button>
        }
      />

      {progress !== null ? (
        <div className={cn(card, 'flex flex-col gap-2 py-3')}>
          <p className="m-0 flex items-center gap-2 text-[13px] font-medium">
            <Truck className={cn('size-4 shrink-0', ACCENT_TEXT)} />
            {s.quote && s.quote.amount_to_free > 0
              ? t('add_for_free_delivery', { amount: money.show(s.quote.amount_to_free) })
              : progress >= 1
                ? t('free_delivery_unlocked')
                : t('free_over', { amount: money.show(threshold ?? 0) })}
          </p>
          <div className="h-2 overflow-hidden rounded-full bg-muted" role="progressbar" aria-label={t('free_delivery')} aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(progress * 100)}>
            <div className="h-full rounded-full bg-primary transition-[width]" style={{ width: `${Math.round(progress * 100)}%` }} />
          </div>
        </div>
      ) : null}

      <ul className="m-0 flex list-none flex-col gap-3 p-0">
        {cart.map((item) => (
          <li key={item.key} className={cn(CARD, 'flex gap-3 p-2')}>
            <ProductImage src={item.photo_url} name={item.name} className="size-20 shrink-0 rounded-xl" />
            <div className="flex min-w-0 flex-1 flex-col gap-1">
              <div className="flex items-start gap-2">
                <p className="m-0 line-clamp-2 min-w-0 flex-1 pt-1 text-[15px] font-semibold leading-5">{item.name}</p>
                <button
                  type="button"
                  onClick={() => onRemove(item.key)}
                  aria-label={t('remove_named', { name: item.name })}
                  className="flex size-8 shrink-0 items-center justify-center rounded-full text-muted-foreground hover:bg-muted hover:text-destructive"
                >
                  <X className="size-4" />
                </button>
              </div>
              {item.variant ? <p className="m-0 text-[13px] text-muted-foreground">{item.variant}</p> : null}
              <div className="mt-auto flex flex-wrap items-end justify-between gap-2 pb-1 pr-1">
                <span className="text-[15px] font-bold tabular-nums">{money.show(item.unit_price)}</span>
                <QtyStepper value={item.quantity} onDecrease={() => onUpdateQty(item.key, -1)} onIncrease={() => onUpdateQty(item.key, 1)} />
              </div>
            </div>
          </li>
        ))}
      </ul>

      <div className={cn(card, 'flex flex-col gap-2')}>
        <div className="flex items-center gap-2">
          <div className="relative min-w-0 flex-1">
            <Tag className={cn('pointer-events-none absolute left-4 top-1/2 size-4 -translate-y-1/2', ACCENT_TEXT)} />
            <Input
              value={s.promoInput}
              onChange={(e) => s.setPromoInput(e.target.value.toUpperCase())}
              placeholder={t('promo_placeholder')}
              aria-label={t('promo_placeholder')}
              className="h-12 w-full rounded-full bg-card pl-10 text-[15px]"
            />
          </div>
          {s.appliedPromo && s.appliedPromo === s.promoInput.trim() ? (
            <button
              type="button"
              onClick={() => {
                s.setAppliedPromo('');
                s.setPromoInput('');
              }}
              className={cn(SECONDARY_BTN, 'shrink-0 px-4')}
            >
              {t('remove_promo')}
            </button>
          ) : (
            <button
              type="button"
              onClick={() => s.setAppliedPromo(s.promoInput.trim())}
              disabled={!s.promoInput.trim()}
              className={cn(PRIMARY_BTN, 'shrink-0 px-4')}
            >
              {t('apply_promo')}
            </button>
          )}
        </div>
        {s.quote?.promo_error ? (
          <p className="m-0 text-[13px] text-destructive" role="alert">{s.quote.promo_error}</p>
        ) : s.quote && s.quote.discount > 0 && s.quote.promo_code ? (
          <p className="m-0 text-[13px] font-medium text-emerald-700 dark:text-emerald-300">
            {t('promo_applied', { code: s.quote.promo_code, amount: money.show(s.quote.discount) })}
          </p>
        ) : null}
      </div>

      <div className={card}>
        <Totals info={info} money={money} s={s} activeCurrency={activeCurrency} />
      </div>

      <StickyBar aboveNav>
        <button type="button" onClick={onCheckout} className={primaryBtn}>
          <span className="truncate">{t('proceed_to_checkout')}</span>
          <ArrowRight className="size-5 shrink-0" />
        </button>
      </StickyBar>
    </main>
  );
}

export function CheckoutStep({
  info,
  cart,
  money,
  activeCurrency,
  s,
  sessionToken,
  customer,
  onBack,
  onSubmit,
}: {
  info: StorefrontInfo;
  cart: CartItem[];
  money: MoneyFormatter;
  activeCurrency: string;
  s: CheckoutState;
  sessionToken: string | null;
  customer: CustomerProfile | null;
  onBack: () => void;
  onSubmit: (e: React.FormEvent) => void;
}) {
  const t = useTranslations('storefront');
  const delivery = s.fulfilment === 'Delivery';
  return (
    <form onSubmit={onSubmit} className="flex flex-1 flex-col gap-4 px-4 pt-3">
      <ScreenHeader title={t('checkout')} onBack={onBack} />

      {info.delivers ? (
        <div className="grid grid-cols-2 gap-1 rounded-full bg-card p-1 shadow-sm ring-1 ring-border/50" role="radiogroup" aria-label={t('fulfilment')}>
          {(['Delivery', 'Pickup'] as const).map((f) => (
            <button
              key={f}
              type="button"
              role="radio"
              aria-checked={s.fulfilment === f}
              onClick={() => s.setFulfilment(f)}
              className={cn(
                'flex min-h-11 items-center justify-center gap-2 rounded-full px-3 text-[15px] font-semibold transition-colors',
                s.fulfilment === f ? 'bg-primary text-primary-foreground' : 'text-muted-foreground',
              )}
            >
              {f === 'Delivery' ? <Truck className="size-4" /> : <Store className="size-4" />}
              {f === 'Delivery' ? t('delivery') : t('pickup')}
            </button>
          ))}
        </div>
      ) : null}

      {delivery && info.delivers ? (
        <section className={card} aria-labelledby="sf-address">
          <h3 id="sf-address" className={sectionLabel}>
            <MapPin className={cn('size-4', ACCENT_TEXT)} />
            {t('delivery_address')}
          </h3>
          <div className="flex flex-col gap-3">
            {s.savedAddresses.length > 0 ? (
              <div className="flex flex-wrap gap-2">
                {s.savedAddresses.map((a, idx) => (
                  <button key={idx} type="button" onClick={() => s.applySavedAddress(a)} className={chip(s.addrLine1 === a.line1)}>
                    {a.label}
                  </button>
                ))}
              </div>
            ) : null}
            <Input
              required
              value={s.addrLine1}
              onChange={(e) => s.setAddrLine1(e.target.value)}
              placeholder={t('delivery_address_placeholder')}
              aria-label={t('delivery_address_placeholder')}
              className={field}
            />
            <Input
              value={s.addrLandmark}
              onChange={(e) => s.setAddrLandmark(e.target.value)}
              placeholder={t('landmark_placeholder')}
              aria-label={t('landmark_placeholder')}
              className={field}
            />
            <Input
              required
              type="tel"
              value={s.addrPhone}
              onChange={(e) => s.setAddrPhone(e.target.value)}
              placeholder={t('rider_phone_placeholder')}
              aria-label={t('rider_phone_placeholder')}
              className={field}
            />
            <button
              type="button"
              onClick={s.captureGpsPin}
              disabled={s.locating}
              className={cn('flex min-h-12 items-center justify-center gap-2 rounded-xl border border-dashed px-3 text-[15px] font-medium', s.addrCoords ? ACCENT_TEXT : 'text-foreground')}
            >
              {s.locating ? <Loader2 className="size-4 animate-spin" /> : <LocateFixed className="size-4" />}
              {s.addrCoords ? t('gps_pinned') : t('share_gps_pin')}
              {s.addrCoords ? (
                <span className="text-[11px] font-normal tabular-nums text-muted-foreground">
                  {s.addrCoords.lat.toFixed(4)}, {s.addrCoords.lng.toFixed(4)}
                </span>
              ) : null}
            </button>
            <p className="m-0 mt-1 text-[13px] font-semibold text-muted-foreground">{t('dropoff_time')}</p>
            <div className="flex flex-wrap gap-2">
              {DROPOFF_SLOTS.map(([value, key]) => (
                <button key={value} type="button" onClick={() => s.setDropoffTime(value)} className={chip(s.dropoffTime === value)} aria-pressed={s.dropoffTime === value}>
                  {t(key)}
                </button>
              ))}
            </div>
            <p className="m-0 mt-1 text-[13px] font-semibold text-muted-foreground">{t('rider_instruction')}</p>
            <div className="flex flex-wrap gap-2">
              {RIDER_INSTRUCTIONS.map(([value, key]) => (
                <button
                  key={value}
                  type="button"
                  onClick={() => s.setRiderInstruction(value)}
                  className={chip(s.riderInstruction === value)}
                  aria-pressed={s.riderInstruction === value}
                >
                  {t(key)}
                </button>
              ))}
            </div>
            {info.delivery_note ? <p className="m-0 text-[13px] text-muted-foreground">{info.delivery_note}</p> : null}
          </div>
        </section>
      ) : !delivery && info.address ? (
        <section className={card}>
          <h3 className={sectionLabel}>
            <Store className={cn('size-4', ACCENT_TEXT)} />
            {t('pickup_from')}
          </h3>
          <p className="m-0 text-[15px]">{info.address}</p>
          {info.opening_hours ? <p className="m-0 mt-1 text-[13px] text-muted-foreground">{info.opening_hours}</p> : null}
        </section>
      ) : null}

      {!sessionToken ? (
        <section className={cn(card, 'flex flex-col gap-3')}>
          <h3 className={cn(sectionLabel, 'mb-1')}>{t('contact_details')}</h3>
          <Input
            required
            value={s.guestName}
            onChange={(e) => s.setGuestName(e.target.value)}
            placeholder={t('name_placeholder')}
            aria-label={t('name_placeholder')}
            autoComplete="name"
            className={field}
          />
          {!delivery ? (
            <Input
              type="tel"
              value={s.addrPhone}
              onChange={(e) => s.setAddrPhone(e.target.value)}
              placeholder={t('phone_placeholder')}
              aria-label={t('phone_placeholder')}
              autoComplete="tel"
              className={field}
            />
          ) : null}
          <Input
            type="email"
            value={s.guestEmail}
            onChange={(e) => s.setGuestEmail(e.target.value)}
            placeholder={t('email_placeholder')}
            aria-label={t('email_placeholder')}
            autoComplete="email"
            className={field}
          />
        </section>
      ) : customer?.name ? (
        <p className="m-0 px-1 text-[13px] text-muted-foreground">{t('ordering_as', { name: customer.name })}</p>
      ) : null}

      <section className={card}>
        <label htmlFor="storefront-order-note" className={sectionLabel}>
          {t('order_note')}
        </label>
        <Input
          id="storefront-order-note"
          value={s.note}
          onChange={(e) => s.setNote(e.target.value)}
          placeholder={t('note_placeholder')}
          className={field}
        />
      </section>

      {info.online_payments || info.has_qr ? (
        <section className={card} aria-labelledby="sf-pay">
          <h3 id="sf-pay" className={sectionLabel}>
            {t('how_you_pay')}
          </h3>
          <ul className="m-0 flex list-none flex-col gap-2 p-0">
            {info.online_payments ? (
              <li className="flex items-start gap-3 rounded-xl bg-muted p-3">
                <span className={cn('flex size-10 shrink-0 items-center justify-center rounded-full bg-card', ACCENT_TEXT)}>
                  <CreditCard className="size-5" />
                </span>
                <span className="min-w-0">
                  <span className="block text-[15px] font-semibold">{t('pay_online')}</span>
                  <span className="block text-[13px] text-muted-foreground">{t('pay_online_hint')}</span>
                </span>
              </li>
            ) : null}
            {info.has_qr ? (
              <li className="flex items-start gap-3 rounded-xl bg-muted p-3">
                <span className={cn('flex size-10 shrink-0 items-center justify-center rounded-full bg-card', ACCENT_TEXT)}>
                  <QrCode className="size-5" />
                </span>
                <span className="min-w-0">
                  <span className="block text-[15px] font-semibold">{t('pay_qr', { scheme: info.qr_scheme || 'QR' })}</span>
                  <span className="block text-[13px] text-muted-foreground">{t('pay_qr_hint')}</span>
                </span>
              </li>
            ) : null}
          </ul>
        </section>
      ) : null}

      <section className={card} aria-labelledby="sf-summary">
        <h3 id="sf-summary" className={sectionLabel}>
          {t('order_summary')}
        </h3>
        <ul className="m-0 mb-3 flex list-none flex-col gap-3 border-b p-0 pb-3">
          {cart.map((item) => (
            <li key={item.key} className="flex items-center gap-3">
              <ProductImage src={item.photo_url} name={item.name} className="size-12 shrink-0 rounded-xl" />
              <span className="min-w-0 flex-1">
                <span className="line-clamp-2 text-[15px] leading-5">{item.name}</span>
                {item.variant ? <span className="block text-[13px] text-muted-foreground">{item.variant}</span> : null}
              </span>
              <span className="shrink-0 text-right text-[15px] tabular-nums">
                <span className="block font-semibold">{money.show(item.unit_price * item.quantity)}</span>
                <span className="block text-[13px] text-muted-foreground">×{item.quantity}</span>
              </span>
            </li>
          ))}
        </ul>
        <Totals info={info} money={money} s={s} activeCurrency={activeCurrency} />
      </section>

      {s.quote?.problems?.length ? (
        <p role="alert" className="m-0 rounded-2xl bg-amber-500/10 p-3 text-[13px] text-amber-900 dark:text-amber-200">
          {s.quote.problems[0]}
        </p>
      ) : null}

      {s.checkoutError ? (
        <p role="alert" className="m-0 rounded-2xl bg-destructive/10 p-3 text-[15px] text-destructive">
          {s.checkoutError}
        </p>
      ) : null}

      <p className="m-0 flex items-center justify-center gap-2 text-center text-[13px] text-muted-foreground">
        <ShieldCheck className={cn('size-3.5 shrink-0', ACCENT_TEXT)} />
        {t('direct_to_shop', { name: info.name })}
      </p>

      <StickyBar>
        <button type="submit" disabled={s.submitting} className={primaryBtn}>
          {s.submitting ? <Loader2 className="size-5 animate-spin" /> : null}
          <span className="truncate">{t('place_order', { total: money.show(s.grandTotal) })}</span>
        </button>
      </StickyBar>
    </form>
  );
}
