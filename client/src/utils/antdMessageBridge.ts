import { notify } from '@/lib/ui/notify';

/**
 * Kept for older imports: non-component code (stores, services) shows messages through the app's toast area.
 * New code imports `notify` from '@/lib/ui/notify' directly.
 */
export function setAntdMessageBridge(_api: unknown): void {
  // nothing to bridge any more: notify works everywhere
}

export const appMessage = notify;
