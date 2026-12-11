'use client';

/**
 * A person's face, the same everywhere: their picture, or their initial on a colour of their own. Give the id and
 * the rest follows: your own picture is always the current one, and a missing picture is looked up.
 * Plain markup with its own styles, so it looks the same inside and outside the Aicser UI scope.
 */
import React, { useEffect, useState } from 'react';
import { User } from 'lucide-react';
import { useAuthStore } from '@/stores/useAuthStore';
import { useProfileStore } from '@/stores/useProfileStore';

/** White text reads on every one of these (at least 4.5:1). */
export const FACE_COLORS = ['#b91c1c', '#c2410c', '#a16207', '#4d7c0f', '#047857', '#0f766e', '#0369a1', '#1d4ed8', '#6d28d9', '#be185d'];

/** The same person gets the same colour on every page. */
export function faceColor(key: string): string {
  let h = 7;
  for (let i = 0; i < key.length; i += 1) h = (h * 31 + key.charCodeAt(i)) >>> 0;
  return FACE_COLORS[h % FACE_COLORS.length];
}

// Faces on a page are looked up together, and each person once.
const wanted = new Set<string>();
const asked = new Set<string>();
let timer: ReturnType<typeof setTimeout> | null = null;
function lookUp(id: string) {
  if (asked.has(id)) return;
  asked.add(id);
  wanted.add(id);
  timer ??= setTimeout(() => {
    const ids = [...wanted].slice(0, 100);
    ids.forEach((x) => wanted.delete(x));
    timer = null;
    void useProfileStore.getState().fetchUserProfiles(ids);
  }, 50);
}
const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

export function UserAvatar({ id, name, src, size = 32, className, style, label }: Readonly<{
  id?: string | null;
  name?: string | null;
  /** Their picture; leave out to look it up by id, null when they're known to have none. */
  src?: string | null;
  size?: number;
  className?: string;
  style?: React.CSSProperties;
  /** Read out by screen readers; leave out where the name is written beside it. */
  label?: string;
}>) {
  const signedInId = useAuthStore((s) => s.user?.id);
  const mine = useProfileStore((s) => s.profile);
  const known = useProfileStore((s) => (id ? s.userProfiles[id] : undefined));
  const isMe = Boolean(id && (id === mine?.user_id || id === mine?.id));
  const picture = (isMe ? mine?.avatar_url : src ?? known?.avatar_url) || null;
  const shown = (name || (isMe ? mine?.first_name || mine?.username : known?.first_name || known?.email) || '').trim();
  const [broken, setBroken] = useState<string | null>(null);

  useEffect(() => {
    if (id && src === undefined && !isMe && signedInId && UUID.test(id)) lookUp(id);
  }, [id, src, isMe, signedInId]);

  const box: React.CSSProperties = {
    width: size, height: size, minWidth: size, borderRadius: '50%', flexShrink: 0, overflow: 'hidden', ...style,
  };
  const a11y = label ? { role: 'img', 'aria-label': label } : { 'aria-hidden': true };
  if (picture && picture !== broken) {
    return (
      // eslint-disable-next-line @next/next/no-img-element -- a person's own picture
      <img src={picture} alt={label ?? ''} width={size} height={size} className={className} data-slot="user-avatar"
        style={{ display: 'inline-block', objectFit: 'cover', ...box }} onError={() => setBroken(picture)} />
    );
  }
  const unknown = !id && !shown;
  return (
    <span {...a11y} className={className} data-slot="user-avatar"
      style={{
        display: 'inline-flex', alignItems: 'center', justifyContent: 'center', fontWeight: 600, lineHeight: 1, userSelect: 'none',
        color: '#fff', background: unknown ? '#64748b' : faceColor(id || shown.toLowerCase()), fontSize: Math.max(10, Math.round(size * 0.42)), ...box,
      }}>
      {shown ? [...shown][0].toUpperCase() : <User size={Math.round(size * 0.55)} aria-hidden />}
    </span>
  );
}
