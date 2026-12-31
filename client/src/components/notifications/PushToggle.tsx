'use client';

import React, { useEffect, useState } from 'react';
import { useTranslations } from 'next-intl';
import { AicserUi } from '@/components/aicser-ui/scope';
import { Switch } from '@/components/aicser-ui/switch';
import { notify } from '@/lib/ui/notify';
import { fetchApi } from '@/utils/api';
import { plainError } from '@/lib/ui/plainError';

function toBytes(base64: string): Uint8Array<ArrayBuffer> {
  const clean = (base64 + '='.repeat((4 - (base64.length % 4)) % 4)).replace(/-/g, '+').replace(/_/g, '/');
  const raw = atob(clean);
  const out = new Uint8Array(new ArrayBuffer(raw.length));
  for (let i = 0; i < raw.length; i += 1) out[i] = raw.charCodeAt(i);
  return out;
}

function keysOf(sub: PushSubscription) {
  const json = sub.toJSON();
  return { endpoint: sub.endpoint, p256dh: json.keys?.p256dh ?? '', auth: json.keys?.auth ?? '' };
}

/** "Alerts on this device": asks the browser, then registers this device. Hidden when push isn't set up. */
export function PushToggle() {
  const t = useTranslations('settings');
  const message = notify;
  const [key, setKey] = useState<string | null>(null);
  const [on, setOn] = useState(false);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!('serviceWorker' in navigator) || !('PushManager' in window)) return;
    fetchApi<{ key: string | null }>('/api/notifications/push/key').then((r) => setKey(r.key)).catch(() => setKey(null));
    navigator.serviceWorker.ready.then((reg) => reg.pushManager.getSubscription()).then((sub) => setOn(!!sub)).catch(() => undefined);
  }, []);

  if (!key) return null;

  const toggle = async (next: boolean) => {
    setBusy(true);
    try {
      const reg = await navigator.serviceWorker.ready;
      const current = await reg.pushManager.getSubscription();
      if (next) {
        if ((await Notification.requestPermission()) !== 'granted') {
          message.warning(t('push_blocked'));
          return;
        }
        const applicationServerKey = toBytes(key);
        if (applicationServerKey.byteLength !== 65 || applicationServerKey[0] !== 4) {
          message.error(t('push_key_invalid'));
          return;
        }
        const sub = current ?? (await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey }));
        await fetchApi('/api/notifications/push/subscribe', { method: 'POST', body: JSON.stringify(keysOf(sub)) });
        setOn(true);
      } else if (current) {
        await fetchApi('/api/notifications/push/unsubscribe', { method: 'POST', body: JSON.stringify(keysOf(current)) });
        await current.unsubscribe();
        setOn(false);
      }
    } catch (e) {
      const raw = plainError(e, '');
      message.error(/push service/i.test(raw) ? t('push_service_error') : (raw || t('push_failed')));
    } finally {
      setBusy(false);
    }
  };

  return (
    <AicserUi>
      <div className="flex items-center justify-between gap-4 border-b border-border py-3">
        <span>
          <span className="block font-medium">{t('push_title')}</span>
          <span className="text-xs text-muted-foreground">{t('push_desc')}</span>
        </span>
        <Switch checked={on} disabled={busy} onCheckedChange={(v) => void toggle(v)} aria-label={t('push_title')} />
      </div>
    </AicserUi>
  );
}
