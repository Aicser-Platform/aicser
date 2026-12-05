'use client';

/** The mic for any ask box (see useVoiceInput): one press to speak, one to stop. */
import { Mic, Square } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { Button } from '@/components/aicser-ui/button';
import { cn } from '@/lib/ui/utils';

export function MicButton({
  recording,
  onToggle,
  disabled,
  size = 'icon',
  className,
}: {
  recording: boolean;
  onToggle: () => void;
  disabled?: boolean;
  size?: 'icon' | 'icon-sm' | 'icon-xs';
  className?: string;
}) {
  const t = useTranslations('voice');
  const label = recording ? t('stop') : t('start');
  return (
    <Button
      type="button"
      variant={recording ? 'destructive' : 'ghost'}
      size={size}
      disabled={disabled && !recording}
      aria-pressed={recording}
      aria-label={label}
      title={label}
      className={cn(recording && 'animate-pulse', className)}
      onClick={onToggle}
    >
      {recording ? <Square className="fill-current" /> : <Mic />}
    </Button>
  );
}
