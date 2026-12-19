'use client';

/** Extraction templates: what each kind of document is read for. Fields, plain-word instructions,
 * checks that must add up, and when a reading waits for a person. Aicser Agent can change them too. */

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Plus, Trash2 } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { toast } from 'sonner';
import { Badge } from '@/components/aicser-ui/badge';
import { Button } from '@/components/aicser-ui/button';
import { Checkbox } from '@/components/aicser-ui/checkbox';
import { Input } from '@/components/aicser-ui/input';
import { NativeSelect, NativeSelectOption } from '@/components/aicser-ui/native-select';
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from '@/components/aicser-ui/sheet';
import { Skeleton } from '@/components/aicser-ui/skeleton';
import { Textarea } from '@/components/aicser-ui/textarea';
import { type ExtractionTemplate, type FieldType, filesService, type TemplateField } from '@/services/filesService';
import { useFriendlyMessage } from '@/utils/friendlyError';

const TYPES: FieldType[] = [
  'text',
  'long_text',
  'number',
  'money',
  'percent',
  'integer',
  'date',
  'boolean',
  'choice',
  'email',
  'phone',
  'url',
];
const slug = (label: string) =>
  label
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .replace(/^(\d)/, 'f_$1')
    .slice(0, 48) || 'field';

export function TemplatesSheet({
  open,
  projectId,
  onClose,
}: Readonly<{ open: boolean; projectId: string | null; onClose: () => void }>) {
  const message = useFriendlyMessage();
  const t = useTranslations('files');
  const [picked, setPicked] = useState<string | null>(null);
  const list = useQuery({
    queryKey: ['file-templates', projectId],
    queryFn: () => filesService.templates(projectId),
    enabled: open,
  });
  const items = list.data?.items ?? [];
  const qc = useQueryClient();
  const packages = useQuery({
    queryKey: ['file-packages', projectId],
    queryFn: () => filesService.packages(projectId),
    enabled: open,
  });
  const inbox = useQuery({
    queryKey: ['file-inbox', projectId],
    queryFn: () => filesService.inboxAddress(projectId),
    enabled: open,
    staleTime: Infinity,
  });
  const setUp = useMutation({
    mutationFn: (key: string) => filesService.setUpPackage(key, projectId),
    onSuccess: () => {
      toast.success(t('assistant_ready'));
      void qc.invalidateQueries({ queryKey: ['file-packages'] });
      void qc.invalidateQueries({ queryKey: ['file-templates'] });
    },
    onError: (e) => toast.error(message(e)),
  });
  const starters = useQuery({ queryKey: ['file-starters'], queryFn: () => filesService.starters(), enabled: open, staleTime: Infinity });
  const used = new Set(items.map((x) => x.starter).filter(Boolean));
  const fromStarter = useMutation({
    mutationFn: (key: string) => filesService.createTemplate(projectId, { starter: key }),
    onSuccess: (made) => {
      void qc.invalidateQueries({ queryKey: ['file-templates'] });
      setPicked(made.id);
    },
    onError: (e) => toast.error(message(e)),
  });
  const startFrom = (starters.data?.items ?? []).filter((s) => !used.has(s.key));
  const starterList = startFrom.length ? (
    <section className="space-y-2 px-6 pt-6">
      <h3 className="m-0 text-sm font-medium">{t('start_from')}</h3>
      <ul className="m-0 grid list-none gap-2 p-0 sm:grid-cols-2">
        {startFrom.map((s) => (
          <li key={s.key}>
            <button type="button" disabled={fromStarter.isPending} onClick={() => fromStarter.mutate(s.key)}
              className="flex w-full items-start gap-2 rounded-lg border p-3 text-left hover:bg-muted/60 disabled:opacity-60">
              <Plus className="mt-0.5 size-4 shrink-0 text-muted-foreground" aria-hidden />
              <span className="min-w-0">
                <span className="block text-sm font-medium">{s.name}</span>
                <span className="mt-0.5 block truncate text-xs text-muted-foreground">{s.fields.slice(0, 5).join(', ')}</span>
              </span>
            </button>
          </li>
        ))}
      </ul>
    </section>
  ) : null;
  const assistants = (
    <section className="space-y-2 px-6 pt-6">
      <h3 className="m-0 text-sm font-medium">{t('assistants')}</h3>
      <ul className="m-0 grid list-none gap-2 p-0 sm:grid-cols-2">
        {(packages.data?.items ?? []).map((p) => (
          <li key={p.key} className="flex flex-col gap-2 rounded-lg border p-3">
            <span className="text-sm font-medium">{p.name}</span>
            <span className="flex-1 text-xs text-muted-foreground">{p.description}</span>
            {p.app_id ? (
              <a className="text-sm text-primary hover:underline" href={`/apps?app=${encodeURIComponent(p.app_id)}`}>
                {t('open_app')}
              </a>
            ) : (
              <Button size="sm" variant="outline" disabled={setUp.isPending} onClick={() => setUp.mutate(p.key)}>
                {t('set_up')}
              </Button>
            )}
          </li>
        ))}
      </ul>
      {inbox.data?.address ? (
        <p className="m-0 text-xs text-muted-foreground">
          {t('forward_to')}{' '}
          <button type="button" className="font-mono text-primary hover:underline"
            onClick={() => void navigator.clipboard.writeText(inbox.data!.address!).then(() => toast.success(t('address_copied')))}>
            {inbox.data.address}
          </button>
        </p>
      ) : null}
      <a className="text-xs text-primary hover:underline" href="/capture">
        {t('capture_link')}
      </a>
    </section>
  );
  return (
    <Sheet open={open} onOpenChange={(o) => !o && onClose()}>
      <SheetContent side="right" className="w-full gap-0 overflow-y-auto p-0 data-[side=right]:w-full data-[side=right]:sm:max-w-2xl">
        <SheetHeader className="border-b px-6 py-4">
          <SheetTitle>{t('templates')}</SheetTitle>
          <SheetDescription>{t('templates_hint')}</SheetDescription>
        </SheetHeader>
        {list.isPending ? (
          <div className="space-y-2 p-6">
            {[0, 1, 2].map((i) => (
              <Skeleton key={i} className="h-14" />
            ))}
          </div>
        ) : picked ? (
          <TemplateEditor key={picked} id={picked} projectId={projectId} onBack={() => setPicked(null)} />
        ) : items.length ? (
          <>
            {assistants}
            <ul className="m-0 list-none space-y-2 p-6">
              {items.map((x) => (
                <li key={x.id}>
                  <button
                    type="button"
                    onClick={() => setPicked(x.id)}
                    className="w-full rounded-lg border p-3 text-left hover:bg-muted/60"
                  >
                    <span className="flex items-center gap-2 text-sm font-medium">
                      {x.name}
                      {x.sensitive && <Badge variant="outline">{t('sensitive')}</Badge>}
                      {x.waiting ? <Badge variant="warning">{t('waiting', { count: x.waiting })}</Badge> : null}
                    </span>
                    <span className="mt-1 block truncate text-xs text-muted-foreground">
                      {x.fields.map((f) => f.label || f.name).join(', ')}
                    </span>
                  </button>
                </li>
              ))}
            </ul>
            {starterList}
            <div className="h-6" />
          </>
        ) : (
          <>
            {starterList}
            <p className="m-0 px-6 pt-4 text-sm text-muted-foreground">{t('no_templates')}</p>
            {assistants}
            <div className="h-6" />
          </>
        )}
      </SheetContent>
    </Sheet>
  );
}

function TemplateEditor({
  id,
  projectId,
  onBack,
}: Readonly<{ id: string; projectId: string | null; onBack: () => void }>) {
  const message = useFriendlyMessage();
  const t = useTranslations('files');
  const qc = useQueryClient();
  const one = useQuery({
    queryKey: ['file-template', id, projectId],
    queryFn: () => filesService.template(id, projectId),
  });
  const [draft, setDraft] = useState<ExtractionTemplate | null>(null);
  const tpl = draft ?? one.data ?? null;
  const save = useMutation({
    mutationFn: (body: ExtractionTemplate) =>
      filesService.saveTemplate(id, projectId, {
        name: body.name,
        instructions: body.instructions,
        fields: body.fields,
        checks: body.checks,
        review_below: body.review_below,
        ...(body.line_items?.fields?.length ? { line_items: body.line_items } : {}),
      }),
    onSuccess: () => {
      toast.success(t('template_saved'));
      setDraft(null);
      void qc.invalidateQueries({ queryKey: ['file-template', id] });
      void qc.invalidateQueries({ queryKey: ['file-templates'] });
    },
    onError: (e) => toast.error(message(e)),
  });
  if (!tpl) return <Skeleton className="m-6 h-64" />;
  const set = (patch: Partial<ExtractionTemplate>) => setDraft({ ...tpl, ...patch });
  const accuracy = one.data?.accuracy ?? {};
  return (
    <div className="space-y-6 p-6">
      <div className="flex items-center gap-2">
        <Button variant="ghost" size="sm" onClick={onBack}>
          ← {t('templates')}
        </Button>
        <span className="flex-1" />
        {one.data?.reviewed ? (
          <span className="text-xs text-muted-foreground">{t('reviewed_n', { count: one.data.reviewed })}</span>
        ) : null}
      </div>
      <label className="block space-y-1">
        <span className="text-sm font-medium">{t('template_name')}</span>
        <Input value={tpl.name} onChange={(e) => set({ name: e.target.value })} />
      </label>
      <label className="block space-y-1">
        <span className="text-sm font-medium">{t('instructions')}</span>
        <Textarea
          rows={3}
          value={tpl.instructions}
          placeholder={t('instructions_hint')}
          onChange={(e) => set({ instructions: e.target.value })}
        />
      </label>
      <FieldsEditor
        title={t('fields')}
        fields={tpl.fields}
        accuracy={accuracy}
        onChange={(fields) => set({ fields })}
      />
      {tpl.line_items?.fields?.length ? (
        <FieldsEditor
          title={tpl.line_items.label || t('line_items')}
          fields={tpl.line_items.fields}
          onChange={(fields) => set({ line_items: { ...tpl.line_items, fields } })}
        />
      ) : null}
      <section className="space-y-2">
        <h3 className="text-sm font-medium">{t('checks')}</h3>
        <p className="text-xs text-muted-foreground">{t('checks_hint')}</p>
        {tpl.checks.map((c, i) => (
          // eslint-disable-next-line react/no-array-index-key
          <div key={i} className="flex gap-2">
            <Input
              className="font-mono text-xs"
              value={c.expr}
              onChange={(e) =>
                set({ checks: tpl.checks.map((x, j) => (j === i ? { ...x, expr: e.target.value } : x)) })
              }
            />
            <Input
              value={c.message ?? ''}
              placeholder={t('check_message')}
              onChange={(e) =>
                set({ checks: tpl.checks.map((x, j) => (j === i ? { ...x, message: e.target.value } : x)) })
              }
            />
            <Button
              variant="ghost"
              size="icon-sm"
              aria-label={t('remove')}
              onClick={() => set({ checks: tpl.checks.filter((_, j) => j !== i) })}
            >
              <Trash2 />
            </Button>
          </div>
        ))}
        <Button variant="outline" size="sm" onClick={() => set({ checks: [...tpl.checks, { expr: '', message: '' }] })}>
          <Plus /> {t('add_check')}
        </Button>
      </section>
      <label className="flex items-center gap-3 text-sm">
        <span className="flex-1">{t('review_below')}</span>
        <NativeSelect value={String(tpl.review_below)} onChange={(e) => set({ review_below: Number(e.target.value) })}>
          {[0.7, 0.8, 0.85, 0.9, 0.95, 1.01].map((v) => (
            <NativeSelectOption key={v} value={String(v)}>
              {v > 1 ? t('always_review') : `${Math.round(v * 100)}%`}
            </NativeSelectOption>
          ))}
        </NativeSelect>
      </label>
      <div className="flex gap-2 border-t pt-4">
        <Button disabled={!draft || save.isPending} onClick={() => draft && save.mutate(draft)}>
          {t('save')}
        </Button>
        {draft && (
          <Button variant="ghost" onClick={() => setDraft(null)}>
            {t('discard')}
          </Button>
        )}
      </div>
    </div>
  );
}

function FieldsEditor({
  title,
  fields,
  accuracy = {},
  onChange,
}: Readonly<{
  title: string;
  fields: TemplateField[];
  accuracy?: Record<string, number>;
  onChange: (f: TemplateField[]) => void;
}>) {
  const t = useTranslations('files');
  const patch = (i: number, p: Partial<TemplateField>) =>
    onChange(fields.map((f, j) => (j === i ? { ...f, ...p } : f)));
  return (
    <section className="space-y-2">
      <h3 className="text-sm font-medium">{title}</h3>
      {fields.map((f, i) => (
        <div key={f.name} className="grid grid-cols-[minmax(0,1fr)_8rem_auto_auto] items-center gap-2">
          <Input
            value={f.label ?? f.name}
            aria-label={t('field_label')}
            onChange={(e) => patch(i, { label: e.target.value })}
          />
          <NativeSelect
            value={f.type}
            aria-label={t('field_type')}
            onChange={(e) => patch(i, { type: e.target.value as FieldType })}
          >
            {TYPES.map((ty) => (
              <NativeSelectOption key={ty} value={ty}>
                {t(`field_types.${ty}`)}
              </NativeSelectOption>
            ))}
          </NativeSelect>
          <label className="flex items-center gap-1.5 text-xs text-muted-foreground">
            <Checkbox checked={!!f.required} onCheckedChange={(v) => patch(i, { required: v === true })} />{' '}
            {t('required')}
          </label>
          <span className="flex items-center gap-1">
            {accuracy[f.name] != null && accuracy[f.name] < 0.9 && (
              <Badge variant="warning" title={t('accuracy_hint')}>
                {Math.round(accuracy[f.name] * 100)}%
              </Badge>
            )}
            <Button
              variant="ghost"
              size="icon-sm"
              aria-label={t('remove')}
              onClick={() => onChange(fields.filter((_, j) => j !== i))}
            >
              <Trash2 />
            </Button>
          </span>
          {f.type === 'choice' && (
            <Input
              className="col-span-4 text-xs"
              value={(f.choices ?? []).join(', ')}
              placeholder={t('choices_hint')}
              onChange={(e) =>
                patch(i, {
                  choices: e.target.value
                    .split(',')
                    .map((x) => x.trim())
                    .filter(Boolean),
                })
              }
            />
          )}
        </div>
      ))}
      <Button
        variant="outline"
        size="sm"
        onClick={() => {
          const taken = new Set(fields.map((f) => f.name));
          let name = slug(t('new_field'));
          for (let n = 2; taken.has(name); n += 1) name = `${slug(t('new_field'))}_${n}`;
          onChange([...fields, { name, label: t('new_field'), type: 'text' }]);
        }}
      >
        <Plus /> {t('add_field')}
      </Button>
    </section>
  );
}
