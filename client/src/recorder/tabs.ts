/**
 * Clicks in the Aicser tab that is being filmed, even when the recorder runs in another one. The filmed tab is
 * recognised by the capture handle every Aicser page sets (Chrome, Edge); tabs of this browser talk over a channel that
 * stays on this computer. Only what a control is called and where it is are passed on, never what was typed.
 */
import { clickBox, controlBox, describeClick, type ClickKind } from './clicks';
import type { Box } from './types';

export interface TabClick {
  kind: ClickKind;
  name: string;
  x: number;
  y: number;
  /** The control itself, and the part of the page it belongs to. */
  control: Box | null;
  around: Box | null;
}

type Message = { tab: string; press: true } | { tab: string; click: TabClick } | { watch: string } | { unwatch: string };
const NAME = 'aicser-recorder';

function makeId(): string {
  const n = new Uint32Array(4);
  crypto.getRandomValues(n);
  return Array.from(n, (v) => v.toString(36)).join('');
}

let mine: string | null = null;

/** Listens for clicks and says what they were; `press` comes first, before anything on the page changes. */
function listen(press: () => void, click: (c: TabClick) => void): () => void {
  let down: { e: PointerEvent; click: TabClick } | null = null;
  const onDown = (e: PointerEvent) => {
    const what = describeClick(e.target);
    down = null;
    if (!what) return;
    press();
    down = { e, click: { ...what, x: e.clientX / window.innerWidth, y: e.clientY / window.innerHeight, control: controlBox(e.target), around: clickBox(e.target) } };
  };
  // A menu that opens on the press covers its button, and the browser then makes no click on it: the press was one.
  const onUp = (e: PointerEvent) => {
    const pressed = down;
    if (!pressed) return;
    const still = Math.hypot(e.clientX - pressed.e.clientX, e.clientY - pressed.e.clientY) < 8;
    window.setTimeout(() => {
      if (down !== pressed) return; // a click came
      down = null;
      if (still) click(pressed.click);
    }, 60);
  };
  const onClick = (e: MouseEvent) => {
    const what = describeClick(e.target);
    if (!what) return;
    down = null;
    // Pressing Enter or Space on a control is a click at 0,0: the control is the place.
    const control = controlBox(e.target);
    const at = e.detail === 0 && control ? { x: control.x + control.w / 2, y: control.y + control.h / 2 } : { x: e.clientX / window.innerWidth, y: e.clientY / window.innerHeight };
    click({ ...what, ...at, control, around: clickBox(e.target) });
  };
  document.addEventListener('pointerdown', onDown, true);
  document.addEventListener('pointerup', onUp, true);
  document.addEventListener('click', onClick, true);
  return () => {
    document.removeEventListener('pointerdown', onDown, true);
    document.removeEventListener('pointerup', onUp, true);
    document.removeEventListener('click', onClick, true);
  };
}

/** Called once per page: this tab can be recognised when it is filmed, and tells its recorder what is clicked. */
export function announceTab(): () => void {
  mine ??= makeId();
  const devices = navigator.mediaDevices as MediaDevices & { setCaptureHandleConfig?: (c: { handle: string; permittedOrigins: string[] }) => void };
  try {
    devices?.setCaptureHandleConfig?.({ handle: mine, permittedOrigins: [window.location.origin] });
  } catch {
    // inside a frame: only a whole tab can be recognised
  }
  if (typeof BroadcastChannel === 'undefined') return () => undefined;
  const channel = new BroadcastChannel(NAME);
  let stop: (() => void) | null = null;
  channel.onmessage = (e: MessageEvent<Message>) => {
    const m = e.data;
    if ('watch' in m && m.watch === mine) {
      stop?.();
      stop = listen(() => channel.postMessage({ tab: mine, press: true }), (click) => channel.postMessage({ tab: mine, click }));
    } else if ('unwatch' in m && m.unwatch === mine) {
      stop?.();
      stop = null;
    }
  };
  return () => {
    stop?.();
    channel.close();
  };
}

/** The Aicser tab this track films: 'this' tab, another one's id, or null when it is something else. */
export function filmedTab(track: MediaStreamTrack): string | null {
  const handle = (track as MediaStreamTrack & { getCaptureHandle?: () => { handle?: string; origin?: string } | null }).getCaptureHandle?.();
  if (!handle?.handle) return null;
  return handle.handle === mine ? 'this' : handle.handle;
}

/** Clicks in that tab, until the returned function is called. */
export function watchTab(tab: string, press: () => void, click: (c: TabClick) => void): () => void {
  if (tab === 'this') return listen(press, click);
  if (typeof BroadcastChannel === 'undefined') return () => undefined;
  const channel = new BroadcastChannel(NAME);
  channel.onmessage = (e: MessageEvent<Message>) => {
    const m = e.data;
    if (!('tab' in m) || m.tab !== tab) return;
    if ('press' in m) press();
    else click(m.click);
  };
  channel.postMessage({ watch: tab });
  return () => {
    channel.postMessage({ unwatch: tab });
    channel.close();
  };
}
