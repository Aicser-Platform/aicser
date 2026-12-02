/**
 * When a request hits a gate (a trial's edge, a plan's limit or feature), the app opens the one prompt that can
 * move the person forward (keep your work / sign up, or plans with the Team trial) — see utils/api.ts. The screen
 * that made the request usually shows its own error toast too ("Failed to create project: …"); that repeat is
 * dropped here, once, for every toast in the app (sonner's error toast is wrapped at start-up).
 */
import { toast } from 'sonner';

const WINDOW_MS = 5000;
const prompted: Array<{ text: string; at: number }> = [];

const textOf = (value: unknown): string => (typeof value === 'string' ? value : value instanceof Error ? value.message : '');

/** A gate's message was just answered with a prompt. */
export function noteGatePrompt(message: string): void {
  const text = message.trim();
  if (text) prompted.push({ text, at: Date.now() });
  while (prompted.length > 10) prompted.shift();
}

/** Whether ``value`` (a toast's text) only repeats a gate that already opened its prompt. */
export function wasGatePrompted(value: unknown, now = Date.now()): boolean {
  const text = textOf(value);
  return Boolean(text) && prompted.some((p) => now - p.at < WINDOW_MS && text.includes(p.text));
}

let installed = false;

/** Wrap sonner's error toast once (Providers). */
export function installGateToastFilter(): void {
  if (installed) return;
  installed = true;
  const original = toast.error.bind(toast);
  (toast as unknown as { error: typeof toast.error }).error = ((message: Parameters<typeof toast.error>[0], data?: Parameters<typeof toast.error>[1]) =>
    wasGatePrompted(message) ? '' : original(message, data)) as typeof toast.error;
}
