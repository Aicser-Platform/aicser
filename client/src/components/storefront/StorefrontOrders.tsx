'use client';

/**
 * My orders: status tabs, a step bar per order and a tracking sheet with the timeline, payment and receipt. Status is
 * live (the parent reloads on open, on refresh, on return to the app and every 30 s). A refused or failed load is shown
 * as an error with a way to retry or sign in — never as "No orders yet".
 */
import React, { useMemo, useState } from 'react';
import { AlertTriangle, Check, ChevronRight, CreditCard, ExternalLink, Loader2, Package, Receipt, RefreshCw, RotateCcw, Send, Truck, X } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { Sheet, SheetContent, SheetTitle } from '@/components/aicser-ui/sheet';
import { cn } from '@/lib/ui/utils';
import { ACCENT_TEXT, CARD, chipClass, EmptyState, ICON_BTN, PRIMARY_BTN, ProductImage, ScreenHeader, SECONDARY_BTN, ShopAvatar, TINT } from './StorefrontParts';
import {
  filterOrders,
  formatMoney,
  ORDER_STEPS,
  orderFeeStatus,
  orderStepIndex,
  type OrderFilter,
  type PlacedOrder,
} from './storefrontLib';

type StepKey = 'step_new' | 'step_accepted' | 'step_ready' | 'step_delivered';
const STEP_KEYS: Record<(typeof ORDER_STEPS)[number], StepKey> = {
  New: 'step_new',
  Accepted: 'step_accepted',
  Ready: 'step_ready',
  Delivered: 'step_delivered',
};

function formatDate(iso?: string): string | null {
  if (!iso) return null;
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' });
}

function StatusPill({ order }: { order: PlacedOrder }) {
  const t = useTranslations('storefront');
  const idx = orderStepIndex(order.status);
  const label = idx >= 0 ? t(STEP_KEYS[ORDER_STEPS[idx]]) : order.status === 'Cancelled' ? t('status_cancelled') : order.status;
  const tone =
    order.status === 'Cancelled'
      ? 'bg-destructive/10 text-destructive'
      : order.status === 'Delivered'
        ? 'bg-emerald-500/10 text-emerald-700 dark:text-emerald-300'
        : cn(TINT, ACCENT_TEXT);
  return <span className={cn('shrink-0 rounded-full px-3 py-0.5 text-[11px] font-semibold leading-4', tone)}>{label}</span>;
}

function PaidPill({ order }: { order: PlacedOrder }) {
  const t = useTranslations('storefront');
  if (order.status === 'Cancelled') return null;
  const paid = order.paid === 'Paid';
  return (
    <span
      className={cn(
        'shrink-0 rounded-full px-3 py-0.5 text-[11px] font-semibold leading-4',
        paid ? 'bg-emerald-500/10 text-emerald-700 dark:text-emerald-300' : 'bg-muted text-muted-foreground',
      )}
    >
      {paid ? t('paid') : t('not_paid')}
    </span>
  );
}

/** The delivery line of an order: its fee, "Free" (owner's threshold met), or a fee the shop still confirms. */
function DeliveryFeeRow({ order, money }: { order: PlacedOrder; money: (n: number) => string }) {
  const t = useTranslations('storefront');
  const status = orderFeeStatus(order);
  if (status === 'none') return null;
  return (
    <div className="flex justify-between gap-2 text-muted-foreground">
      <dt>{t('delivery_fee_label')}</dt>
      <dd className="m-0 text-right tabular-nums">
        {status === 'charged' ? money(order.shipping_fee ?? 0) : status === 'free' ? t('free_label') : t('delivery_fee_tbc')}
      </dd>
    </div>
  );
}

function OrdersProblem({
  kind,
  telegramSignIn,
  signingIn,
  botUrl,
  onRetry,
}: {
  kind: 'auth' | 'network';
  telegramSignIn: boolean;
  signingIn: boolean;
  botUrl: string | null;
  onRetry: () => void;
}) {
  const t = useTranslations('storefront');
  return (
    <div role="alert" className={cn(CARD, 'flex flex-col items-center gap-3 p-6 text-center')}>
      <span className="flex size-14 items-center justify-center rounded-full bg-destructive/10 text-destructive">
        <AlertTriangle className="size-6" />
      </span>
      <p className="m-0 text-[15px] font-semibold">{kind === 'auth' ? t('orders_auth_title') : t('orders_load_failed')}</p>
      <p className="m-0 max-w-sm text-[13px] text-muted-foreground">{kind === 'auth' ? t('orders_auth_body') : t('orders_load_failed_body')}</p>
      <div className="flex w-full max-w-xs flex-col gap-2">
        <button type="button" onClick={onRetry} disabled={signingIn} className={cn(PRIMARY_BTN, 'disabled:opacity-60')}>
          {signingIn ? <Loader2 className="size-4 animate-spin" /> : telegramSignIn ? <Send className="size-4" /> : <RefreshCw className="size-4" />}
          {telegramSignIn ? t('sign_in_telegram') : t('try_again')}
        </button>
        {!telegramSignIn && botUrl && kind === 'auth' ? (
          <a href={botUrl} target="_blank" rel="noreferrer" className={SECONDARY_BTN}>
            <Send className="size-4" />
            {t('open_in_telegram')}
          </a>
        ) : null}
      </div>
    </div>
  );
}

function StepBar({ order }: { order: PlacedOrder }) {
  const t = useTranslations('storefront');
  const stepIdx = orderStepIndex(order.status);
  if (order.status === 'Cancelled' || stepIdx < 0) return null;
  return (
    <ol className="m-0 grid list-none grid-cols-4 gap-1 p-0" aria-label={t('order_progress')}>
      {ORDER_STEPS.map((st, idx) => (
        <li key={st} className="flex min-w-0 flex-col items-center gap-1">
          <span className={cn('h-1.5 w-full rounded-full', idx <= stepIdx ? 'bg-primary' : 'bg-muted')} />
          <span className={cn('w-full truncate text-center text-[11px] leading-4', idx === stepIdx ? 'font-semibold text-foreground' : 'text-muted-foreground')}>
            {t(STEP_KEYS[st])}
          </span>
        </li>
      ))}
    </ol>
  );
}

export function StorefrontOrders({
  code,
  currency,
  orders,
  loading,
  hasTokens,
  tokenForOrder,
  error,
  updatedAt,
  telegramSignIn,
  signingIn,
  botUrl,
  onRetry,
  cancellingId,
  openOrderId,
  onOpenOrder,
  onBack,
  onRefresh,
  onCancel,
  onReorder,
  onBrowse,
}: {
  code: string;
  currency: string;
  orders: PlacedOrder[];
  loading: boolean;
  /** This device holds at least one buyer token for the shop (Telegram session or a guest checkout). */
  hasTokens: boolean;
  tokenForOrder: (orderId: string) => string | null;
  error: 'auth' | 'network' | 'partial' | null;
  /** When the list was last loaded (ms), or null before the first load. */
  updatedAt: number | null;
  /** Inside Telegram without a working session: the retry action signs in with Telegram. */
  telegramSignIn: boolean;
  signingIn: boolean;
  botUrl: string | null;
  onRetry: () => void;
  cancellingId: string | null;
  openOrderId: string | null;
  onOpenOrder: (id: string | null) => void;
  onBack: () => void;
  onRefresh: () => void;
  onCancel: (id: string) => void;
  onReorder: (order: PlacedOrder) => void;
  onBrowse: () => void;
}) {
  const t = useTranslations('storefront');
  const [filter, setFilter] = useState<OrderFilter>('all');
  const shown = useMemo(() => filterOrders(orders, filter), [orders, filter]);
  const open = orders.find((o) => o.id === openOrderId) ?? null;
  // A marketplace list holds orders from several shops: each one is in its own shop's currency.
  const moneyFor = (o: PlacedOrder) => (n: number) => formatMoney(n, o.currency || currency);
  const filters: Array<{ id: OrderFilter; label: string }> = [
    { id: 'all', label: t('orders_all') },
    { id: 'active', label: t('orders_active') },
    { id: 'completed', label: t('orders_completed') },
    { id: 'cancelled', label: t('orders_cancelled') },
  ];

  return (
    <main className="flex flex-1 flex-col gap-4 px-4 pt-3">
      <ScreenHeader
        title={t('my_orders')}
        onBack={onBack}
        right={
          hasTokens || error ? (
            <button
              type="button"
              onClick={error && error !== 'partial' ? onRetry : onRefresh}
              aria-label={t('refresh')}
              disabled={loading || signingIn}
              className={ICON_BTN}
            >
              <RefreshCw className={cn('size-4', (loading || signingIn) && 'animate-spin')} />
            </button>
          ) : null
        }
      />

      {orders.length > 0 ? (
        <div className="-mx-4 flex gap-2 overflow-x-auto px-4 pb-0.5" role="group" aria-label={t('order_filter')}>
          {filters.map((f) => (
            <button
              key={f.id}
              type="button"
              aria-pressed={filter === f.id}
              onClick={() => setFilter(f.id)}
              className={chipClass(filter === f.id)}
            >
              {f.label}
            </button>
          ))}
        </div>
      ) : null}

      {error === 'partial' && orders.length > 0 ? (
        <p role="status" className="m-0 flex items-center gap-2 rounded-2xl bg-muted p-3 text-[13px]">
          <AlertTriangle className="size-4 shrink-0 text-destructive" />
          <span className="min-w-0 flex-1">{t('orders_partial')}</span>
          <button type="button" onClick={onRetry} className={cn('shrink-0 font-semibold', ACCENT_TEXT)}>
            {t('try_again')}
          </button>
        </p>
      ) : null}

      {orders.length === 0 && (error === 'auth' || error === 'network') ? (
        <OrdersProblem kind={error} telegramSignIn={telegramSignIn} signingIn={signingIn} botUrl={botUrl} onRetry={onRetry} />
      ) : orders.length === 0 && (signingIn || (hasTokens && updatedAt == null)) ? (
        <div className="flex flex-1 items-center justify-center py-16" role="status" aria-label={t('loading')}>
          <Loader2 className="size-6 animate-spin text-muted-foreground" />
        </div>
      ) : orders.length === 0 ? (
        <EmptyState
          icon={<Package className="size-7" />}
          text={hasTokens ? t('no_orders') : t('orders_none_on_device')}
          action={
            <div className="flex flex-col items-center gap-2">
              {!hasTokens && telegramSignIn ? (
                <button type="button" onClick={onRetry} className={PRIMARY_BTN}>
                  <Send className="size-4" />
                  {t('sign_in_telegram')}
                </button>
              ) : null}
              <button type="button" onClick={onBrowse} className={!hasTokens && telegramSignIn ? SECONDARY_BTN : PRIMARY_BTN}>
                {t('browse_products')}
              </button>
            </div>
          }
        />
      ) : shown.length === 0 ? (
        <p className="m-0 py-10 text-center text-[15px] text-muted-foreground">{t('no_orders_in_filter')}</p>
      ) : (
        <ul className="m-0 flex list-none flex-col gap-3 p-0">
          {shown.map((ord) => {
            const itemCount = ord.lines.reduce((s, l) => s + l.quantity, 0);
            return (
              <li key={ord.id}>
                <button
                  type="button"
                  onClick={() => onOpenOrder(ord.id)}
                  className={cn(CARD, 'flex w-full flex-col gap-3 p-4 text-left')}
                >
                  <span className="flex w-full items-start gap-3">
                    {ord.shop_name ? (
                      <ShopAvatar name={ord.shop_name} logoUrl={ord.shop_logo_url} />
                    ) : (
                      <span className={cn('flex size-11 shrink-0 items-center justify-center rounded-xl', TINT, ACCENT_TEXT)}>
                        <Package className="size-5" />
                      </span>
                    )}
                    <span className="flex min-w-0 flex-1 flex-col gap-1">
                      {ord.shop_name ? <span className="truncate text-[13px] font-semibold leading-[18px]">{ord.shop_name}</span> : null}
                      <span className="flex flex-wrap items-center gap-2">
                        <span className="text-[15px] font-bold">#{ord.number}</span>
                        <StatusPill order={ord} />
                        <PaidPill order={ord} />
                      </span>
                      <span className="text-[13px] text-muted-foreground">
                        {[formatDate(ord.ordered_on), t('items_count', { count: itemCount })].filter(Boolean).join(' · ')}
                      </span>
                      <span className="pt-1 text-[15px] font-bold tabular-nums">{moneyFor(ord)(ord.total)}</span>
                    </span>
                    <ChevronRight className="mt-3 size-5 shrink-0 text-muted-foreground" aria-hidden />
                  </span>
                  <StepBar order={ord} />
                </button>
              </li>
            );
          })}
        </ul>
      )}

      {updatedAt != null && orders.length > 0 ? (
        <p className="m-0 text-center text-[11px] text-muted-foreground">
          {t('orders_updated_at', { time: new Date(updatedAt).toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' }) })}
        </p>
      ) : null}

      <Sheet open={Boolean(open)} onOpenChange={(o) => { if (!o) onOpenOrder(null); }}>
        <SheetContent
          side="bottom"
          showCloseButton={false}
          aria-describedby={undefined}
          className="mx-auto flex max-h-[92dvh] w-full max-w-xl flex-col overflow-hidden rounded-t-3xl border-0 bg-background p-0"
        >
          {open ? (
            <OrderDetail
              order={open}
              code={open.shop_code || code}
              money={moneyFor(open)}
              sessionToken={tokenForOrder(open.id)}
              cancelling={cancellingId === open.id}
              onClose={() => onOpenOrder(null)}
              onCancel={() => onCancel(open.id)}
              onReorder={() => onReorder(open)}
            />
          ) : null}
        </SheetContent>
      </Sheet>
    </main>
  );
}

function OrderDetail({
  order,
  code,
  money,
  sessionToken,
  cancelling,
  onClose,
  onCancel,
  onReorder,
}: {
  order: PlacedOrder;
  code: string;
  money: (n: number) => string;
  sessionToken: string | null;
  cancelling: boolean;
  onClose: () => void;
  onCancel: () => void;
  onReorder: () => void;
}) {
  const t = useTranslations('storefront');
  const stepIdx = orderStepIndex(order.status);
  const cancelled = order.status === 'Cancelled';
  const canCancel = !cancelled && order.refund_status === 'None';
  return (
    <>
      <div className="flex items-center gap-2 px-4 pb-2 pt-4">
        <div className="min-w-0 flex-1">
          {order.shop_name ? <p className="m-0 truncate text-[13px] font-semibold text-muted-foreground">{order.shop_name}</p> : null}
          <SheetTitle className="m-0 text-lg font-bold leading-6">{t('order_number', { number: order.number })}</SheetTitle>
        </div>
        <StatusPill order={order} />
        <button
          type="button"
          onClick={onClose}
          aria-label={t('close')}
          className={ICON_BTN}
        >
          <X className="size-5" />
        </button>
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto px-4 pb-[calc(1rem+env(safe-area-inset-bottom))]">
        <div className="flex flex-col gap-4">
          <p className="m-0 text-[13px] text-muted-foreground">
            {[formatDate(order.ordered_on), order.fulfilment === 'Delivery' ? t('delivery') : order.fulfilment === 'Pickup' ? t('pickup') : order.fulfilment]
              .filter(Boolean)
              .join(' · ')}
          </p>

          {cancelled ? (
            <div className="rounded-2xl bg-destructive/10 p-3 text-[15px] font-medium text-destructive">{t('order_was_cancelled')}</div>
          ) : stepIdx >= 0 ? (
            <ol className="m-0 flex list-none flex-col p-0" aria-label={t('order_progress')}>
              {ORDER_STEPS.map((st, idx) => {
                const done = idx < stepIdx || (idx === stepIdx && st === 'Delivered');
                const current = idx === stepIdx && st !== 'Delivered';
                const last = idx === ORDER_STEPS.length - 1;
                return (
                  <li key={st} className="relative flex gap-3 pb-5 last:pb-0">
                    {!last ? (
                      <span className={cn('absolute left-[17px] top-9 h-[calc(100%-2.25rem)] w-0.5', idx < stepIdx ? 'bg-primary' : 'bg-border')} aria-hidden />
                    ) : null}
                    <span
                      className={cn(
                        'relative z-[1] flex size-9 shrink-0 items-center justify-center rounded-full',
                        done ? 'bg-primary text-primary-foreground' : current ? 'bg-primary/15 ring-2 ring-primary' : 'bg-muted text-muted-foreground',
                        current && ACCENT_TEXT,
                      )}
                    >
                      {done ? <Check className="size-4" /> : st === 'Delivered' ? <Truck className="size-4" /> : <span className="text-[13px] font-bold">{idx + 1}</span>}
                    </span>
                    <span className={cn('flex min-w-0 flex-1 flex-col justify-center rounded-xl px-3 py-2', current && TINT)}>
                      <span className={cn('text-[15px]', idx <= stepIdx ? 'font-semibold' : 'text-muted-foreground')}>{t(STEP_KEYS[st])}</span>
                      {current ? <span className="text-[13px] text-muted-foreground">{t('current_step')}</span> : null}
                    </span>
                  </li>
                );
              })}
            </ol>
          ) : (
            <p className="m-0 text-[15px]">{order.status}</p>
          )}

          {!cancelled ? (
            <p className="m-0 flex items-center gap-2 text-[13px]">
              <CreditCard className="size-4 text-muted-foreground" />
              <span className="text-muted-foreground">{t('payment_label')}</span>
              <PaidPill order={order} />
            </p>
          ) : null}

          {order.refund_status && order.refund_status !== 'None' ? (
            <p className="m-0 rounded-2xl bg-muted p-3 text-[13px]">{t('refund_status', { status: order.refund_status })}</p>
          ) : null}

          {order.tracking_code ? (
            <div className={cn(CARD, 'flex items-center justify-between gap-2 p-3 text-[13px]')}>
              <span className="flex min-w-0 items-center gap-2">
                <Truck className={cn('size-4 shrink-0', ACCENT_TEXT)} />
                <span className="min-w-0 break-words">
                  {order.courier || t('delivery')} · {order.tracking_code}
                  {order.tracking_status ? ` (${order.tracking_status})` : ''}
                </span>
              </span>
              {order.tracking_url ? (
                <a
                  href={order.tracking_url}
                  target="_blank"
                  rel="noreferrer"
                  className={cn('inline-flex min-h-9 shrink-0 items-center gap-1 rounded-full px-3 font-semibold', TINT, ACCENT_TEXT)}
                >
                  {t('track')}
                  <ExternalLink className="size-3" />
                </a>
              ) : null}
            </div>
          ) : null}

          <div className={cn(CARD, 'p-4')}>
            <ul className="m-0 flex list-none flex-col gap-3 p-0 text-[15px]">
              {order.lines.map((l, idx) => (
                <li key={idx} className="flex items-center gap-3">
                  <ProductImage name={l.name} className="size-10 shrink-0 rounded-xl" />
                  <span className="min-w-0 flex-1 break-words leading-5">
                    <span className="tabular-nums text-muted-foreground">{l.quantity} ×</span> {l.name}
                  </span>
                  <span className="shrink-0 tabular-nums">{money(l.amount)}</span>
                </li>
              ))}
            </ul>
            <dl className="m-0 mt-3 flex flex-col gap-2 border-t pt-3 text-[15px]">
              {order.subtotal != null ? (
                <div className="flex justify-between text-muted-foreground">
                  <dt>{t('subtotal_label')}</dt>
                  <dd className="m-0 tabular-nums">{money(order.subtotal)}</dd>
                </div>
              ) : null}
              {(order.discount_amount ?? 0) > 0 ? (
                <div className="flex justify-between text-emerald-700 dark:text-emerald-300">
                  <dt>{t('discount_label')}</dt>
                  <dd className="m-0 tabular-nums">-{money(order.discount_amount!)}</dd>
                </div>
              ) : null}
              <DeliveryFeeRow order={order} money={money} />
              <div className="flex justify-between text-[15px] font-bold">
                <dt>{t('total_label')}</dt>
                <dd className="m-0 tabular-nums">{money(order.total)}</dd>
              </div>
            </dl>
          </div>

          <div className="flex flex-col gap-2">
            {order.payment_url ? (
              <a
                href={order.payment_url}
                target="_blank"
                rel="noreferrer"
                className={PRIMARY_BTN}
              >
                <CreditCard className="size-5" />
                {t('pay_now')}
              </a>
            ) : null}
            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={onReorder}
                className={cn(SECONDARY_BTN, 'px-3')}
              >
                <RotateCcw className="size-4" />
                {t('reorder')}
              </button>
              {sessionToken ? (
                <a
                  href={`/api/apps/public-shop/${encodeURIComponent(code)}/orders/${encodeURIComponent(order.id)}/receipt?format=html&token=${encodeURIComponent(sessionToken)}`}
                  target="_blank"
                  rel="noreferrer"
                  className={cn(SECONDARY_BTN, 'px-3')}
                >
                  <Receipt className="size-4" />
                  {t('receipt')}
                </a>
              ) : null}
            </div>
            {canCancel ? (
              <button
                type="button"
                disabled={cancelling}
                onClick={onCancel}
                className="min-h-12 rounded-full px-3 text-[15px] font-semibold text-destructive hover:bg-destructive/10 disabled:opacity-50"
              >
                {order.status === 'New' && order.paid !== 'Paid' ? t('cancel_order') : t('request_refund')}
              </button>
            ) : null}
          </div>
        </div>
      </div>
    </>
  );
}
