'use client';

/** Capture on the phone: take a photo of a receipt, invoice or any form, and it is read, checked and
 * waits for a tap to approve, landing as a row in the assistant's app (expenses, bills…). */

import { useMutation, useQuery } from '@tanstack/react-query';
import { Camera, ImageUp } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useEffect, useRef, useState } from 'react';
import { toast } from 'sonner';
import { Button } from '@/components/aicser-ui/button';
import { Segmented } from '@/components/aicser-ui/segmented';
import { filesService } from '@/services/filesService';
import { ExtractionReview } from './FilePanel';
import { useProjectId } from './useDrive';
import * as queue from '@/lib/drive/offlineQueue';
import { useFriendlyMessage } from '@/utils/friendlyError';


export function CapturePage() {
  const message = useFriendlyMessage();
  const t = useTranslations('capture');
  const projectId = useProjectId();
  const camera = useRef<HTMLInputElement>(null);
  const picker = useRef<HTMLInputElement>(null);
  const templates = useQuery({ queryKey: ['file-templates', projectId], queryFn: () => filesService.templates(projectId) });
  const starters = useQuery({ queryKey: ['file-starters'], queryFn: () => filesService.starters(), staleTime: Infinity });
  const choices = [
    ...(templates.data?.items ?? []).map((x) => ({ value: `t:${x.id}`, label: x.name })),
    ...(starters.data?.items ?? [])
      .filter((s) => ['receipt', 'invoice'].includes(s.key) && !(templates.data?.items ?? []).some((x) => x.starter === s.key))
      .map((s) => ({ value: `s:${s.key}`, label: s.name })),
  ].slice(0, 4);
  const [picked, setPicked] = useState<string | null>(null);
  const what = picked ?? choices[0]?.value ?? 's:receipt';
  const [extractionId, setExtractionId] = useState<string | null>(null);

  const send = useMutation({
    mutationFn: async (file: File) => {
      const { items } = await filesService.upload([file], projectId, null, 'form');
      const made = items[0];
      if (!made || made.error) throw new Error(made?.error || t('failed'));
      const [kind, key] = what.split(':');
      const res = await filesService.extract(made.id, projectId, kind === 't' ? { template_id: key } : { starter: key });
      return res.extraction_id;
    },
    onSuccess: setExtractionId,
    onError: (e) => toast.error(message(e)),
  });

  const onFile = (list: FileList | null) => {
    const file = list?.[0];
    if (!file) return;
    if (typeof navigator !== 'undefined' && !navigator.onLine) {
      void queue.add(file, what).then(() => { setWaiting((n) => n + 1); toast.info(t('saved_offline')); });
      return;
    }
    send.mutate(file);
  };
  // Photos taken without a connection wait on the phone and go when it's back.
  const [waiting, setWaiting] = useState(0);
  useEffect(() => {
    void queue.count().then(setWaiting);
    const flush = async () => {
      for (const item of await queue.all()) {
        try {
          const { items } = await filesService.upload([item.file], projectId, null, 'form');
          const made = items[0];
          if (made && !made.error) {
            const [kind, key] = item.what.split(':');
            await filesService.extract(made.id, projectId, kind === 't' ? { template_id: key } : { starter: key });
          }
          await queue.remove(item.id);
        } catch {
          return; // still offline or failing: try at the next reconnect
        }
      }
      const left = await queue.count();
      setWaiting(left);
      if (!left) toast.success(t('sent_after_offline'));
    };
    window.addEventListener('online', flush);
    if (navigator.onLine) void flush();
    return () => window.removeEventListener('online', flush);
  }, [projectId, t]);

  return (
    <main className="mx-auto flex min-h-[calc(100dvh-4rem)] w-full max-w-md flex-col gap-5 px-4 py-6">
      <header>
        <h1 className="m-0 text-xl font-semibold">{t('title')}</h1>
        <p className="m-0 text-sm text-muted-foreground">{t('subtitle')}</p>
      </header>
      {extractionId ? (
        <>
          <ExtractionReview extractionId={extractionId} projectId={projectId} />
          <Button variant="outline" size="lg" onClick={() => setExtractionId(null)}>
            <Camera /> {t('another')}
          </Button>
        </>
      ) : (
        <>
          {choices.length > 1 && (
            <Segmented label={t('what')} value={what} onChange={setPicked} options={choices} />
          )}
          <input ref={camera} type="file" accept="image/*" capture="environment" className="hidden"
            onChange={(e) => { onFile(e.target.files); e.target.value = ''; }} />
          <input ref={picker} type="file" accept="image/*,application/pdf" className="hidden"
            onChange={(e) => { onFile(e.target.files); e.target.value = ''; }} />
          <Button size="lg" className="h-28 flex-col gap-2 text-base" disabled={send.isPending} onClick={() => camera.current?.click()}>
            <Camera className="size-8" />
            {send.isPending ? t('sending') : t('take_photo')}
          </Button>
          <Button variant="outline" size="lg" disabled={send.isPending} onClick={() => picker.current?.click()}>
            <ImageUp /> {t('choose_file')}
          </Button>
          {waiting ? <p className="m-0 text-sm">{t('waiting_offline', { count: waiting })}</p> : null}
          <p className="m-0 text-xs text-muted-foreground">{t('privacy')}</p>
        </>
      )}
    </main>
  );
}
