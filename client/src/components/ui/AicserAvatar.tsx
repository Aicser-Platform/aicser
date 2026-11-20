'use client';

import type { CSSProperties } from 'react';

/**
 * Aicser's own face wherever its AI appears (Ask Aicser, assistants, agent runs, AI buttons): the logo on
 * the dark disc used in Chat, with a teal ring while it works. Plain markup, so it fits Ant Design and
 * Aicser UI pages alike.
 */
export function AicserAvatar({
  size = 20,
  active = false,
  className,
  style,
  label,
}: Readonly<{ size?: number; active?: boolean; className?: string; style?: CSSProperties; label?: string }>) {
  const inset = Math.max(2, Math.round(size * 0.16));
  return (
    <span
      className={className}
      role={label ? 'img' : undefined}
      aria-label={label}
      aria-hidden={label ? undefined : true}
      style={{
        display: 'inline-flex',
        alignItems: 'center',
        justifyContent: 'center',
        flexShrink: 0,
        width: size,
        height: size,
        borderRadius: '50%',
        background: 'linear-gradient(135deg, #030712 0%, #0d1f3f 100%)',
        boxShadow: active ? '0 0 0 2px #00c2cb, 0 0 10px rgba(0, 194, 203, 0.35)' : '0 0 0 1px rgba(255,255,255,0.18)',
        transition: 'box-shadow 0.3s ease',
        ...style,
      }}
    >
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src="/aiser-logo.png" alt="" width={size - inset * 2} height={size - inset * 2} style={{ objectFit: 'contain', display: 'block' }} />
    </span>
  );
}

export default AicserAvatar;
