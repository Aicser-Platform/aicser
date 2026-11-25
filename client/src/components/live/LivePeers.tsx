'use client';

import { useTranslations } from 'next-intl';
import { useLivePeers } from '@/hooks/useLiveRoom';
import type { LivePeer, LiveRoom } from '@/lib/live/room';
import { AicserUi } from '@/components/aicser-ui/scope';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/aicser-ui/tooltip';

const SHOWN = 4;

const initials = (name: string): string => {
  const words = name.trim().split(/\s+/).filter(Boolean);
  return ((words[0]?.[0] ?? '?') + (words.length > 1 ? words[words.length - 1]![0] : '')).toUpperCase();
};

/** One face per person, however many tabs they have it open in. */
export function people(peers: LivePeer[], me: string): LivePeer[] {
  const mine = peers.find((p) => p.sid === me)?.user_id;
  const seen = new Set<string>(mine ? [mine] : []);
  return peers.filter((p) => !seen.has(p.user_id) && Boolean(seen.add(p.user_id)));
}

/** Who else has this file open. `where` says what someone is on (a slide, a cell); clicking goes there. */
export function LivePeers({ room, where, onFollow }: {
  room: LiveRoom | null;
  where?: (peer: LivePeer) => string | null;
  onFollow?: (peer: LivePeer) => void;
}) {
  const t = useTranslations('live');
  const others = people(useLivePeers(room), room?.sid ?? '');
  if (!room || !others.length) return null;
  const rest = others.slice(SHOWN);
  return (
    <AicserUi>
      <ul className="m-0 flex list-none items-center -space-x-1.5 p-0" aria-label={t('here', { count: others.length })}>
        {others.slice(0, SHOWN).map((p) => {
          const at = where?.(p);
          const label = [p.name, p.role === 'view' ? t('viewing') : at].filter(Boolean).join(' · ');
          const face = (
            <span
              className="flex size-7 items-center justify-center rounded-full border-2 border-background text-[11px] font-semibold text-white"
              style={{ background: p.color, opacity: p.role === 'view' ? 0.75 : 1 }}
            >
              {initials(p.name)}
            </span>
          );
          return (
            <li key={p.sid}>
              <Tooltip>
                <TooltipTrigger asChild>
                  {onFollow ? (
                    <button type="button" className="rounded-full border-0 bg-transparent p-0" aria-label={label} onClick={() => onFollow(p)}>{face}</button>
                  ) : <span aria-label={label} role="img">{face}</span>}
                </TooltipTrigger>
                <TooltipContent>{label}</TooltipContent>
              </Tooltip>
            </li>
          );
        })}
        {rest.length ? (
          <li>
            <Tooltip>
              <TooltipTrigger asChild>
                <span className="flex size-7 items-center justify-center rounded-full border-2 border-background bg-muted text-[11px] font-medium">+{rest.length}</span>
              </TooltipTrigger>
              <TooltipContent>{rest.map((p) => p.name).join(', ')}</TooltipContent>
            </Tooltip>
          </li>
        ) : null}
      </ul>
    </AicserUi>
  );
}
