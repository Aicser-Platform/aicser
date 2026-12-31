'use client';

import { AicserAvatar } from '@/components/ui/AicserAvatar';

import { Loader2 } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { toast } from 'sonner';
import { Button } from '@/components/aicser-ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/aicser-ui/dialog';
import { Textarea } from '@/components/aicser-ui/textarea';
import { blankDocument, documentStore } from '@/lib/docs/model';
import { useProjectStore } from '@/stores/useProjectStore';
import { isEnterpriseEdition } from '@/utils/appPaths';
import { UiText, useUiText } from '@/lib/i18n/uiText';
import { plainError } from '@/lib/ui/plainError';

/** What the agent is asked when a report starts: outline first, then each section from the data. */
export function reportRequest(brief: string): string {
  return (
    `Write a report in this document: ${brief.trim()}\n\n` +
    'Work like a report writer. First replace the empty document with the title and the section headings you plan ' +
    '(docs_edit), so I see the outline at once. Then research each section with queries on our data and fill it in ' +
    'turn; where a picture helps, make a chart with save_chart and place it with a [[chart:<id>|caption]] line. ' +
    'Every figure must come from a query you ran. End with a two-sentence summary of what the report says.'
  );
}

/** Docs › Report with Aicser: a short brief, then a new document Aicser writes in front of you. */
export function ReportWithAicser() {
  const uiText = useUiText();
  const router = useRouter();
  const project = useProjectStore((s) => s.currentProjectId);
  const [open, setOpen] = useState(false);
  const [brief, setBrief] = useState('');
  const [busy, setBusy] = useState(false);
  if (!isEnterpriseEdition()) return null;

  const start = async () => {
    const text = brief.trim();
    if (!text) return;
    setBusy(true);
    try {
      const first = text.split(/[.\n]/)[0]?.trim().slice(0, 80) || 'Report';
      const doc = await documentStore.create({ ...blankDocument(), title: first }, project == null ? null : String(project));
      router.push(`/docs/${encodeURIComponent(doc.id)}?ask=${encodeURIComponent(reportRequest(text))}`);
    } catch (e) {
      toast.error(`Couldn't start the report: ${plainError(e)}`);
      setBusy(false);
    }
  };

  return (
    <>
      <Button variant="outline" onClick={() => setOpen(true)}>
        <AicserAvatar size={16} /> <UiText s="Report with Aicser" />
      </Button>
      <Dialog open={open} onOpenChange={(o) => !busy && setOpen(o)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle><UiText s="Report with Aicser" /></DialogTitle>
            <DialogDescription>
              <UiText s="Say what it should cover, who reads it and how long it should be. Aicser writes the outline first, then fills each section from your data with live charts. You can edit along the way." />
            </DialogDescription>
          </DialogHeader>
          <Textarea
            autoFocus
            aria-label={uiText("What the report should cover")}
            placeholder={uiText("Monthly sales review for the board: revenue, margin and the top regions, about 4 pages.")}
            className="min-h-28"
            value={brief}
            onChange={(e) => setBrief(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) void start();
            }}
          />
          <DialogFooter>
            <Button variant="outline" onClick={() => setOpen(false)} disabled={busy}>
              <UiText s="Cancel" />
            </Button>
            <Button onClick={() => void start()} disabled={!brief.trim() || busy}>
              {busy ? <Loader2 className="animate-spin" /> : <AicserAvatar size={16} />} <UiText s="Start writing" />
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
