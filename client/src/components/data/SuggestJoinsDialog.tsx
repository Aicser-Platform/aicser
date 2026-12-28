'use client';

// Joins the schema points to (matching keys across the tables, and across attached connections), offered for review:
// nothing is saved until picked, and nothing already drawn is offered again.
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Loader2 } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { toast } from 'sonner';
import { createRelationship, suggestRelationships, type RelationshipSuggestion } from '@/api/semanticStudio';
import { Button } from '@/components/aicser-ui/button';
import { Checkbox } from '@/components/aicser-ui/checkbox';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/aicser-ui/dialog';
import { Label } from '@/components/aicser-ui/label';
import { freshJoins, fromHost, joinKey, type Join } from '@/components/semantic-studio/suggestions';
import { UiText, useUiText } from '@/lib/i18n/uiText';
import { errorText } from '@/lib/semantic/refs';

export function SuggestJoinsDialog({
  hostId,
  peers = [],
  existing,
  onAdded,
  onClose,
}: {
  /** The connection the joins are saved on. */
  hostId: string;
  /** Other connections on the diagram: joins across them are offered too. */
  peers?: string[];
  /** Joins already modelled, in any of these connections. */
  existing: (Join & { data_source_id?: string | null })[];
  onAdded?: () => void;
  onClose: () => void;
}) {
  const uiText = useUiText();
  const qc = useQueryClient();
  const found = useQuery({
    queryKey: ['semantic-suggest', hostId, 'joins', peers.join()],
    queryFn: () => suggestRelationships(hostId, peers),
    retry: false,
    gcTime: 0,
  });
  const [unpicked, setUnpicked] = useState<Set<string>>(() => new Set());
  const [saving, setSaving] = useState(false);

  const refresh = () => {
    for (const id of [hostId, ...peers]) void qc.invalidateQueries({ queryKey: ['data-model-relationships', id] });
    onAdded?.();
  };

  // A server from before review saves what it finds: say so once and show the diagram as it now is.
  const savedAlready = found.data?.saved ?? 0;
  useEffect(() => {
    if (savedAlready > 0) {
      toast.success(`${uiText('Added from your data')}: ${savedAlready}`);
      refresh();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once per answer; refresh only reads props
  }, [savedAlready]);

  const joins = useMemo(
    () =>
      freshJoins<RelationshipSuggestion>(
        found.data?.suggestions ?? [],
        existing.map((j) => fromHost(hostId, j))
      ),
    [found.data, existing, hostId]
  );
  const keys = joins.map((j) => joinKey(j));
  const picked = joins.filter((j) => !unpicked.has(joinKey(j)));

  const toggle = (list: string[], on: boolean) =>
    setUnpicked((prev) => {
      const next = new Set(prev);
      for (const k of list) {
        if (on) next.delete(k);
        else next.add(k);
      }
      return next;
    });

  const save = async () => {
    setSaving(true);
    let added = 0;
    try {
      for (const j of picked) {
        await createRelationship(hostId, j);
        added += 1;
      }
    } catch (err) {
      toast.error(errorText(err));
    }
    setSaving(false);
    if (!added) return;
    refresh();
    toast.success(`${uiText('Suggestions added')}: ${added}`);
    if (added === picked.length) onClose();
  };

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="sm:max-w-xl">
        <DialogHeader>
          <DialogTitle>
            <UiText s="Relationships found in your data" />
          </DialogTitle>
          <DialogDescription>
            <UiText s="Matching keys across the tables, leaving out joins already drawn. Untick what you don't want." />
          </DialogDescription>
        </DialogHeader>
        {found.isPending ? (
          <p className="flex items-center justify-center gap-2 py-8 text-sm text-muted-foreground">
            <Loader2 className="animate-spin" /> <UiText s="Reading the tables" />
          </p>
        ) : found.isError ? (
          <p className="py-4 text-sm text-muted-foreground">{errorText(found.error)}</p>
        ) : joins.length === 0 ? (
          <p className="py-4 text-sm text-muted-foreground">
            <UiText s="Nothing new to add." />
          </p>
        ) : (
          <section aria-label={uiText('Relationships')} className="flex flex-col gap-1">
            {joins.length > 1 && (
              <Button
                size="sm"
                variant="ghost"
                className="self-end"
                onClick={() => toggle(keys, picked.length < keys.length)}
              >
                {uiText(picked.length < keys.length ? 'Pick all' : 'Pick none')}
              </Button>
            )}
            <ul
              aria-label={`${uiText('Suggested')}: ${uiText('Relationships')}`}
              className="flex max-h-[55vh] flex-col gap-0.5 overflow-y-auto pr-1"
            >
              {joins.map((j) => {
                const key = joinKey(j);
                return (
                  <li key={key} className="flex items-start gap-2 rounded-md px-2 py-1.5 hover:bg-muted/50">
                    <Checkbox
                      id={`join-${key}`}
                      className="mt-0.5"
                      checked={!unpicked.has(key)}
                      onCheckedChange={(v) => toggle([key], v === true)}
                    />
                    <Label htmlFor={`join-${key}`} className="block min-w-0 cursor-pointer font-normal">
                      <span className="block text-sm font-medium">
                        {j.from_table} → {j.to_table}
                      </span>
                      {j.to_data_source_id && (
                        <span className="block text-xs text-muted-foreground">
                          <UiText s="Joins another connection" />
                        </span>
                      )}
                      <code className="block truncate font-mono text-xs text-muted-foreground">
                        {j.from_table}.{j.from_column} = {j.to_table}.{j.to_column}
                      </code>
                    </Label>
                  </li>
                );
              })}
            </ul>
          </section>
        )}
        <DialogFooter>
          <Button variant="ghost" onClick={onClose}>
            <UiText s="Cancel" />
          </Button>
          <Button disabled={saving || found.isPending || !picked.length} onClick={() => void save()}>
            {saving && <Loader2 className="animate-spin" />}
            <UiText s="Add" /> {picked.length ? `(${picked.length})` : ''}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
