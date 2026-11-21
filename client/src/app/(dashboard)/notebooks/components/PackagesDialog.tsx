'use client';

import React, { useCallback, useEffect, useState } from 'react';
import { Alert, Button, Input, List, Modal, Space, Tag, Tooltip, Typography } from 'antd';
import { notify } from '@/lib/ui/notify';
import { AppstoreAddOutlined, DeleteOutlined, InfoCircleOutlined } from '@ant-design/icons';
import { useTranslations } from 'next-intl';
import { fetchApi } from '@/utils/api';

const { Text } = Typography;

type Approved = { name: string; version: string; license?: string | null; size: number; sha256: string; added_at?: string };
type Policy = { pyodide_version: string; extra: Approved[] };

/** The Python packages notebooks can use here: Pyodide's own, plus those an admin approves
 * (Enterprise). Shows nothing where the package list isn't available. */
export function PackagesButton() {
  const t = useTranslations('notebooks');
  const message = notify;
  const [policy, setPolicy] = useState<Policy | null>(null);
  const [open, setOpen] = useState(false);
  const [spec, setSpec] = useState('');
  const [busy, setBusy] = useState(false);
  const [warning, setWarning] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      setPolicy(await fetchApi<Policy>('/api/notebook-runs/packages'));
    } catch {
      setPolicy(null);
    }
  }, []);
  useEffect(() => { void load(); }, [load]);

  if (!policy) return null;

  const add = async () => {
    setBusy(true);
    setWarning(null);
    try {
      const out = await fetchApi<Approved & { missing_dependencies?: string[] }>('/api/notebook-runs/packages', {
        method: 'POST', body: JSON.stringify({ spec: spec.trim() }),
      });
      if (out.missing_dependencies?.length) setWarning(t('packages_missing_deps', { deps: out.missing_dependencies.join(', ') }));
      setSpec('');
      await load();
    } catch (err) {
      message.error(err instanceof Error ? err.message : t('packages_failed'));
    } finally {
      setBusy(false);
    }
  };

  const remove = async (name: string) => {
    try {
      await fetchApi(`/api/notebook-runs/packages/${encodeURIComponent(name)}`, { method: 'DELETE' });
      await load();
    } catch (err) {
      message.error(err instanceof Error ? err.message : t('packages_failed'));
    }
  };

  return (
    <>
      <Button icon={<AppstoreAddOutlined />} onClick={() => setOpen(true)}>{t('packages')}</Button>
      <Modal
        open={open}
        onCancel={() => setOpen(false)}
        footer={null}
        title={<Space>{t('packages')}<Tooltip title={t('packages_help', { version: policy.pyodide_version })}><InfoCircleOutlined /></Tooltip></Space>}
      >
        <Space.Compact style={{ width: '100%', marginBottom: 12 }}>
          <Input value={spec} placeholder="rapidfuzz==3.9.6" aria-label={t('packages_add')} onChange={(e) => setSpec(e.target.value)}
            onPressEnter={() => void add()} />
          <Button type="primary" loading={busy} disabled={!/==/.test(spec)} onClick={() => void add()}>{t('packages_add')}</Button>
        </Space.Compact>
        {warning ? <Alert type="warning" showIcon message={warning} style={{ marginBottom: 12 }} /> : null}
        <List
          size="small"
          locale={{ emptyText: t('packages_none') }}
          dataSource={policy.extra}
          renderItem={(p) => (
            <List.Item actions={[
              <Button key="rm" type="text" size="small" icon={<DeleteOutlined />} aria-label={t('packages_remove')} onClick={() => void remove(p.name)} />,
            ]}>
              <Space wrap>
                <Text strong>{p.name}</Text><Text type="secondary">{p.version}</Text>
                {p.license ? <Tag bordered={false}>{p.license}</Tag> : null}
                <Tooltip title={`SHA-256 ${p.sha256}`}><Text type="secondary" style={{ fontSize: 12 }}>{Math.max(1, Math.round(p.size / 1024))} KB</Text></Tooltip>
              </Space>
            </List.Item>
          )}
        />
      </Modal>
    </>
  );
}
