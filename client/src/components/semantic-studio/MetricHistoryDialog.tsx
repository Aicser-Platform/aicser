// Earlier published definitions of one metric; Restore proposes one again (it goes live when published).
import { Loader2 } from 'lucide-react';
import { useState } from 'react';
import { toast } from 'sonner';
import { restoreMetric, type Metric } from '@/api/semanticStudio';
import { Button } from '@/components/aicser-ui/button';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/aicser-ui/dialog';
import { UiText, useUiText } from '@/lib/i18n/uiText';
import { errorText } from '@/lib/semantic/refs';

export function MetricHistoryDialog({
  metric,
  onRestored,
  onClose,
}: {
  metric: Metric;
  onRestored: () => Promise<unknown>;
  onClose: () => void;
}) {
  const uiText = useUiText();
  const [busy, setBusy] = useState<number | null>(null);
  const history = metric.history;

  const restore = async (index: number) => {
    setBusy(index);
    const ok = await restoreMetric(metric.id, index).then(
      () => true,
      (err: unknown) => {
        toast.error(errorText(err));
        return false;
      }
    );
    setBusy(null);
    if (!ok) return;
    toast.success(uiText('Restored as a change. Publish it to make it official.'));
    await onRestored();
    onClose();
  };

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>
            {uiText('History')} · {metric.name}
          </DialogTitle>
          <DialogDescription>
            <UiText s="Earlier official versions, newest first." />
          </DialogDescription>
        </DialogHeader>
        <ol className="flex max-h-80 flex-col gap-2 overflow-y-auto">
          {history.map((h, i) => (
            <li key={i} className="flex items-start gap-3 rounded-md border px-3 py-2">
              <span className="min-w-0 flex-1">
                <span className="block text-xs text-muted-foreground">
                  {uiText('Version')} {h.version ?? history.length - i}
                  {h.replaced_at ? ` · ${new Date(h.replaced_at).toLocaleDateString()}` : ''}
                </span>
                <code className="block font-mono text-xs break-all">{h.expression}</code>
              </span>
              <Button size="sm" variant="outline" disabled={busy !== null} onClick={() => void restore(i)}>
                {busy === i && <Loader2 className="animate-spin" />}
                <UiText s="Restore" />
              </Button>
            </li>
          ))}
        </ol>
      </DialogContent>
    </Dialog>
  );
}
