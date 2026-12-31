'use client';

/** Pictures: Aicser draws pictures itself (illustrations, icons, diagrams) with no extra setup. Turning this on adds
 * an image model for photo-like pictures, chosen from today's list. Hidden where the server has no such setting. */
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslations } from 'next-intl';
import { Field, FieldDescription, FieldLabel } from '@/components/aicser-ui/field';
import { NativeSelect, NativeSelectOption } from '@/components/aicser-ui/native-select';
import { AicserUi } from '@/components/aicser-ui/scope';
import { Switch } from '@/components/aicser-ui/switch';
import { notify } from '@/lib/ui/notify';
import { useOrganizationStore } from '@/stores/useOrganizationStore';
import { fetchApi } from '@/utils/api';
import { plainError } from '@/lib/ui/plainError';

type Images = { enabled: boolean; model: string; default_model: string; provider_ready: boolean;
  models: { id: string; name: string }[] };

export function PicturesSetting() {
  const t = useTranslations('settings');
  const qc = useQueryClient();
  const orgId = useOrganizationStore((s) => s.currentOrganization?.id);
  const key = ['ai', 'images', orgId];
  const q = useQuery({ queryKey: key, enabled: Boolean(orgId), retry: false,
    queryFn: () => fetchApi<Images>(`/api/ai/images?organization_id=${encodeURIComponent(String(orgId))}`) });
  if (!q.data) return null;
  const data = q.data;
  const save = async (enabled: boolean, model: string) => {
    try {
      await fetchApi('/api/ai/images', { method: 'PUT', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ organization_id: orgId, enabled, model }) });
      await qc.invalidateQueries({ queryKey: key });
      notify.success(t('pictures_saved'));
    } catch (e) {
      notify.error(plainError(e, t('pictures_not_saved')));
    }
  };
  const models = data.models.length ? data.models : [{ id: data.model, name: data.model }];
  return (
    <AicserUi>
      <div className="flex flex-col gap-3 rounded-lg border p-3">
        <label className="flex items-start justify-between gap-3">
          <span className="flex flex-col gap-0.5">
            <span className="text-sm font-medium">{t('pictures_title')}</span>
            <span className="text-xs text-muted-foreground">{t(data.enabled ? 'pictures_on_hint' : 'pictures_off_hint')}</span>
          </span>
          <Switch checked={data.enabled} disabled={!data.provider_ready && !data.enabled} aria-label={t('pictures_title')}
            onCheckedChange={(on) => void save(on, data.model || data.default_model)} />
        </label>
        {!data.provider_ready ? <p className="m-0 text-xs text-muted-foreground">{t('pictures_needs_provider')}</p> : null}
        {data.enabled ? (
          <Field>
            <FieldLabel htmlFor="pictures-model">{t('pictures_model')}</FieldLabel>
            <NativeSelect id="pictures-model" value={data.model} onChange={(e) => void save(true, e.target.value)}>
              {models.map((m) => (
                <NativeSelectOption key={m.id} value={m.id}>{m.name}{m.id === data.default_model ? ` · ${t('pictures_recommended')}` : ''}</NativeSelectOption>
              ))}
            </NativeSelect>
            <FieldDescription>{t('pictures_model_hint')}</FieldDescription>
          </Field>
        ) : null}
      </div>
    </AicserUi>
  );
}
