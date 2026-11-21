'use client';

/**
 * AI data residency: which AI providers and hosts may process this organization's prompts
 * and data. Enforced server-side on every AI call; blocked models are skipped in favour of
 * allowed ones.
 */

import React, { useCallback, useEffect, useRef, useState } from 'react';
import { useTranslations } from 'next-intl';
import { Alert, App, Button, Card, Form, List, Select, Space, Switch, Table, Tag, Typography } from 'antd';
import { fetchApi } from '@/utils/api';
import { useHasFeature } from '@/components/app-shell/useNavItems';
import type { TabComponentProps } from '../page';

const { Paragraph } = Typography;

interface Policy {
  allowed_providers: string[];
  allowed_hosts: string[];
  decision_layer: boolean;
  deployment_default?: Record<string, unknown> | null;
  configured?: ConfiguredEndpoint[];
  map?: DataMap;
}

/** Where the organization's data is kept and processed (server: residency_router._data_map). */
interface DataMap {
  files?: { backend?: string; host?: string | null; bucket?: string | null; region?: string | null };
  apps?: Record<string, number>;
  ocr?: { mode?: string; on_server?: boolean; own_server?: string | null; own_server_allowed?: boolean | null;
    vision_model?: string; vision_allowed?: boolean | null; languages?: string | null };
  search?: { embeddings?: string; on_server?: boolean };
  sharing?: { outside_sharing?: boolean };
  email_in?: boolean;
  mailboxes?: number;
  leaves?: string[];
}

interface ConfiguredEndpoint {
  provider: string;
  host: string;
  example: string;
  allowed: boolean;
}

const PROVIDERS = ['azure', 'openai', 'anthropic', 'google', 'openrouter', 'groq', 'ollama'];
const PROVIDER_LABELS: Record<string, string> = {
  azure: 'Azure OpenAI',
  openai: 'OpenAI',
  anthropic: 'Anthropic',
  google: 'Google (Gemini)',
  openrouter: 'OpenRouter',
  groq: 'Groq',
  ollama: 'Ollama (self-hosted)',
};

export default function AIResidencyTab(_: TabComponentProps) {
  const t = useTranslations('settings.residency');
  const { message } = App.useApp();
  const [form] = Form.useForm<Policy>();
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [deploymentDefault, setDeploymentDefault] = useState<Record<string, unknown> | null>(null);
  const [configured, setConfigured] = useState<ConfiguredEndpoint[]>([]);
  const [blocksAll, setBlocksAll] = useState(false);
  const [dataMap, setDataMap] = useState<DataMap | null>(null);
  const hasFeature = useHasFeature();
  const canEnforce = hasFeature('ai_residency');
  const previewTimer = useRef<number | null>(null);

  // Live preview: the same server check every AI call uses, run on the policy being edited,
  // so the effect is visible before saving (not only as an error on Save).
  const preview = useCallback(() => {
    if (previewTimer.current) window.clearTimeout(previewTimer.current);
    previewTimer.current = window.setTimeout(async () => {
      try {
        const v = form.getFieldsValue();
        const res = await fetchApi<{ configured: ConfiguredEndpoint[]; blocks_all: boolean }>('api/ai-residency/preview', {
          method: 'POST',
          body: JSON.stringify({
            allowed_providers: v.allowed_providers || [],
            allowed_hosts: v.allowed_hosts || [],
            decision_layer: v.decision_layer !== false,
          }),
          headers: { 'Content-Type': 'application/json' },
        });
        setConfigured(res.configured || []);
        setBlocksAll(Boolean(res.blocks_all));
      } catch {
        /* preview is advisory; Save still validates */
      }
    }, 350);
  }, [form]);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const p = await fetchApi<Policy>('api/ai-residency');
      form.setFieldsValue({
        allowed_providers: p.allowed_providers || [],
        allowed_hosts: p.allowed_hosts || [],
        decision_layer: p.decision_layer !== false,
      });
      setDeploymentDefault(p.deployment_default || null);
      setConfigured(p.configured || []);
      setDataMap(p.map ?? null);
    } catch (e) {
      message.error((e as Error).message);
    } finally {
      setLoading(false);
    }
  }, [form, message]);

  useEffect(() => {
    load();
  }, [load]);

  const save = async () => {
    const v = await form.validateFields();
    setSaving(true);
    try {
      const res = await fetchApi<{ configured?: ConfiguredEndpoint[] }>('api/ai-residency', {
        method: 'PUT',
        body: JSON.stringify(v),
        headers: { 'Content-Type': 'application/json' },
      });
      setConfigured(res?.configured || []);
      message.success(t('saved'));
    } catch (e) {
      message.error((e as Error).message);
    } finally {
      setSaving(false);
    }
  };

  return (
    <Card size="small">
      {loading && <div style={{ padding: 16, textAlign: 'center' }}><Typography.Text type="secondary">...</Typography.Text></div>}
      <div style={loading ? { display: 'none' } : undefined}>
        <Paragraph type="secondary">{t('desc')}</Paragraph>
      {dataMap ? <DataMapView map={dataMap} /> : null}
      {!canEnforce ? (
        <Alert type="info" showIcon style={{ marginBottom: 12 }} title={t('enforce_needs_plan')}
          action={<Button size="small" onClick={() => window.dispatchEvent(new CustomEvent('open-pricing-modal'))}>{t('see_plans')}</Button>} />
      ) : null}
      {deploymentDefault && (
        <Alert type="info" showIcon style={{ marginBottom: 12 }} title={t('deployment_default')} />
      )}
      <Form form={form} layout="vertical" style={{ maxWidth: 560 }} onValuesChange={preview} disabled={!canEnforce}>
        <Form.Item name="allowed_providers" label={t('providers')} extra={t('providers_help')}>
          <Select
            mode="multiple"
            allowClear
            options={PROVIDERS.map((p) => ({ value: p, label: PROVIDER_LABELS[p] || p }))}
            placeholder={t('any')}
          />
        </Form.Item>
        <Form.Item name="allowed_hosts" label={t('hosts')} extra={t('hosts_help')}>
          <Select mode="tags" tokenSeparators={[',', ' ']} placeholder={t('hosts_ph')} />
        </Form.Item>
        <Form.Item name="decision_layer" label={t('decision_layer')} valuePropName="checked" extra={t('decision_layer_help')}>
          <Switch />
        </Form.Item>
        {configured.length > 0 && (
          <Form.Item label={t('configured_title')} extra={t('configured_help')}>
            <List
              size="small"
              bordered
              dataSource={configured}
              renderItem={(e) => (
                <List.Item>
                  <Space orientation="vertical" size={0}>
                    <span>{e.example}</span>
                    <Typography.Text type="secondary" style={{ fontSize: 12 }}>
                      {PROVIDER_LABELS[e.provider] || e.provider}
                      {e.host ? ` · ${e.host}` : ''}
                    </Typography.Text>
                  </Space>
                  <Tag color={e.allowed ? 'green' : 'red'}>{e.allowed ? t('allowed') : t('blocked')}</Tag>
                </List.Item>
              )}
            />
          </Form.Item>
        )}
        {blocksAll ? (
          <Alert type="error" showIcon style={{ marginBottom: 12 }} title={t('blocks_all')} />
        ) : null}
        <Space>
          <Button type="primary" loading={saving} onClick={save} disabled={blocksAll || !canEnforce}>
            {t('save')}
          </Button>
        </Space>
      </Form>
      </div>
    </Card>
  );
}


function DataMapView({ map }: { map: DataMap }) {
  const t = useTranslations('settings.residency');
  const yes = (ok: boolean | null | undefined, good: string, bad: string) =>
    ok == null ? null : <Tag color={ok ? 'green' : 'orange'}>{ok ? good : bad}</Tag>;
  const files = map.files ?? {};
  const ocr = map.ocr ?? {};
  const rows: { key: string; what: string; where: React.ReactNode }[] = [
    { key: 'files', what: t('map_files'), where: <>
      {t(`backend_${files.backend ?? 'unknown'}`)}{files.host ? ` · ${files.host}` : ''}{files.bucket ? ` · ${files.bucket}` : ''}{files.region ? ` · ${files.region}` : ''}
    </> },
    { key: 'apps', what: t('map_apps'), where: Object.keys(map.apps ?? {}).length
      ? Object.entries(map.apps ?? {}).map(([k, n]) => t(k === 'postgres' ? 'apps_own' : 'apps_platform', { count: n })).join(' · ')
      : t('apps_none') },
    { key: 'ocr', what: t('map_ocr'), where: <>
      {[ocr.on_server ? t('ocr_on_server') : null, ocr.own_server ? t('ocr_own', { host: ocr.own_server }) : null,
        ocr.mode !== 'local' ? t('ocr_vision', { model: ocr.vision_model ?? '' }) : null].filter(Boolean).join(' → ')}{' '}
      {ocr.mode === 'local' ? <Tag color="green">{t('ocr_local_only')}</Tag> : yes(ocr.vision_allowed, t('allowed'), t('blocked'))}
    </> },
    { key: 'search', what: t('map_search'), where: <>{map.search?.on_server ? t('search_local') : t('search_remote', { provider: map.search?.embeddings ?? '' })}</> },
    { key: 'sharing', what: t('map_sharing'), where: <>{map.sharing?.outside_sharing ? t('sharing_on') : t('sharing_off')}</> },
    { key: 'email', what: t('map_email'), where: <>{map.email_in ? t('email_on') : t('email_off')}</> },
    { key: 'mailboxes', what: t('map_mailboxes'), where: <>{map.mailboxes ? t('mailboxes_on', { n: map.mailboxes }) : t('mailboxes_off')}</> },
    { key: 'exit', what: t('map_exit'), where: <a href="/drive">{t('exit_where')}</a> },
    { key: 'trail', what: t('map_trail'), where: <a href="/settings?tab=audit">{t('trail_where')}</a> },
  ];
  const leaves = map.leaves ?? [];
  return (
    <div style={{ marginBottom: 16 }}>
      <Typography.Title level={5} style={{ marginTop: 0 }}>{t('map_title')}</Typography.Title>
      <Alert type={leaves.length ? 'info' : 'success'} showIcon style={{ marginBottom: 8 }}
        message={leaves.length ? t('map_leaves', { parts: leaves.map((l) => t(`map_${l}`)).join(', ') }) : t('map_sovereign')} />
      <Table size="small" pagination={false} rowKey="key" dataSource={rows} showHeader={false}
        columns={[{ dataIndex: 'what', width: 200, render: (v: string) => <Typography.Text strong>{v}</Typography.Text> }, { dataIndex: 'where' }]} />
    </div>
  );
}

