'use client';

/**
 * Identity (SCIM): connect the organization's identity provider (Okta, Microsoft Entra ID,
 * OneLogin, JumpCloud, Google Workspace) so people and groups are provisioned and removed
 * automatically, and map directory groups to organization roles.
 */

import { InfoHint } from '@/components/ui/InfoHint';
import React, { useCallback, useEffect, useState } from 'react';
import { useTranslations } from 'next-intl';
import { Alert, Button, Card, Input, Modal, Select, Space, Table, Tag, Typography } from 'antd';
import { notify } from '@/lib/ui/notify';
import { DeleteOutlined, PlusOutlined } from '@ant-design/icons';
import { fetchApi } from '@/utils/api';
import { getBackendUrl } from '@/utils/backendUrl';
import type { TabComponentProps } from '../page';
import { dialog } from '@/lib/ui/dialog';

const { Text, Paragraph } = Typography;

interface ScimTokenRow {
  id: string;
  name: string;
  hint: string;
  created_at: string | null;
  last_used_at: string | null;
  status: 'active' | 'revoked';
}

interface DirectoryGroup {
  id: string;
  name: string;
  role: string | null;
  members: number;
  source?: string;
}

interface SsoStatus {
  provider: string;
  keycloak: { configured: boolean; host: string | null; realm: string | null; client_id: string | null };
  groups_by_source: Record<string, number>;
}

const ROLES = ['org_admin', 'org_member', 'org_viewer'];

export default function IdentityTab(_: TabComponentProps) {
  const t = useTranslations('settings.identity');
  const message = notify;
  const [tokens, setTokens] = useState<ScimTokenRow[]>([]);
  const [groups, setGroups] = useState<DirectoryGroup[]>([]);
  const [loading, setLoading] = useState(true);
  const [name, setName] = useState('');
  const [createdToken, setCreatedToken] = useState<string | null>(null);
  const [sso, setSso] = useState<SsoStatus | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const [tk, gr] = await Promise.all([
        fetchApi<{ tokens: ScimTokenRow[] }>('api/scim/tokens'),
        fetchApi<{ groups: DirectoryGroup[] }>('api/scim/groups'),
      ]);
      setTokens(tk.tokens || []);
      setGroups(gr.groups || []);
      fetchApi<SsoStatus>('api/scim/sso-status').then(setSso).catch(() => setSso(null));
    } catch (e) {
      message.error((e as Error).message);
    } finally {
      setLoading(false);
    }
  }, [message]);

  useEffect(() => {
    load();
  }, [load]);

  const createToken = async () => {
    try {
      const res = await fetchApi<{ token: string }>('api/scim/tokens', {
        method: 'POST',
        body: JSON.stringify({ name: name.trim() || t('default_token_name') }),
        headers: { 'Content-Type': 'application/json' },
      });
      setCreatedToken(res.token);
      setName('');
      load();
    } catch (e) {
      message.error((e as Error).message);
    }
  };

  const revoke = (row: ScimTokenRow) =>
    dialog.confirm({
      title: t('revoke_confirm', { name: row.name }),
      content: t('revoke_confirm_desc'),
      okButtonProps: { danger: true },
      onOk: async () => {
        try {
          await fetchApi(`api/scim/tokens/${row.id}`, { method: 'DELETE' });
          message.success(t('revoked'));
          load();
        } catch (e) {
          message.error((e as Error).message);
        }
      },
    });

  const setRole = async (group: DirectoryGroup, role: string | null) => {
    try {
      await fetchApi(`api/scim/groups/${group.id}/role`, {
        method: 'PUT',
        body: JSON.stringify({ role }),
        headers: { 'Content-Type': 'application/json' },
      });
      setGroups((gs) => gs.map((g) => (g.id === group.id ? { ...g, role } : g)));
      message.success(t('role_saved'));
    } catch (e) {
      message.error((e as Error).message);
    }
  };

  const isKeycloak = sso?.provider === 'keycloak';
  const keycloakGroups = sso?.groups_by_source?.keycloak ?? 0;
  const signInLabel = isKeycloak
    ? t('sso_provider_managed')
    : sso?.provider
      ? t('sso_provider_sso')
      : t('sso_unknown');

  return (
    <Space orientation="vertical" size={16} style={{ width: '100%' }}>
      <Card size="small" title={t('sso_title')}>
        {sso ? (
          <Space orientation="vertical" size={6} style={{ width: '100%' }}>
            <Text>
              {t('sso_provider')}: <Text strong>{signInLabel}</Text>
            </Text>
            {isKeycloak ? (
              <Text type="secondary">
                {keycloakGroups > 0
                  ? t('sso_keycloak_groups_on', { count: keycloakGroups })
                  : t('sso_keycloak_groups_waiting')}
              </Text>
            ) : (
              <Paragraph type="secondary" style={{ margin: 0 }}>
                {t('sso_non_keycloak')}
              </Paragraph>
            )}
          </Space>
        ) : (
          <Text type="secondary">{t('sso_unknown')}</Text>
        )}
      </Card>

      <Card size="small" title={<>{t('connect_title')}<InfoHint text={t('connect_desc')} /></>}>
        <Space orientation="vertical" style={{ width: '100%' }}>
          <Text>
            {t('base_url')}{' '}
            {/* The app's own public address: it forwards /api/* to the server. The build-time
                backend URL is often an internal host an identity provider can't reach. */}
            <Text code copyable>{`${typeof window !== 'undefined' ? window.location.origin : getBackendUrl()}/api/scim/v2`}</Text>
          </Text>
          <Space.Compact style={{ maxWidth: 480, width: '100%' }}>
            <Input value={name} onChange={(e) => setName(e.target.value)} placeholder={t('token_name_ph')} maxLength={128} />
            <Button type="primary" icon={<PlusOutlined />} onClick={createToken}>
              {t('create_token')}
            </Button>
          </Space.Compact>
        </Space>
        <Table
          size="small"
          style={{ marginTop: 12 }}
          rowKey="id"
          loading={loading}
          dataSource={tokens}
          pagination={false}
          locale={{ emptyText: t('no_tokens') }}
          columns={[
            { title: t('col_name'), dataIndex: 'name' },
            { title: t('col_token'), dataIndex: 'hint', render: (v: string) => <Text code>{v}</Text> },
            {
              title: t('col_last_used'),
              dataIndex: 'last_used_at',
              render: (v: string | null) => (v ? new Date(v).toLocaleString() : t('never')),
            },
            {
              title: t('col_status'),
              dataIndex: 'status',
              render: (v: string) => <Tag color={v === 'active' ? 'green' : 'default'}>{t(`status_${v}`)}</Tag>,
            },
            {
              key: 'actions',
              render: (_: unknown, r: ScimTokenRow) =>
                r.status === 'active' ? (
                  <Button size="small" danger icon={<DeleteOutlined />} onClick={() => revoke(r)}>
                    {t('revoke')}
                  </Button>
                ) : null,
            },
          ]}
        />
      </Card>

      <Card size="small" title={<>{t('groups_title')}<InfoHint text={t('groups_desc')} /></>}>
        <Table
          size="small"
          rowKey="id"
          loading={loading}
          dataSource={groups}
          pagination={{ pageSize: 20 }}
          locale={{ emptyText: t('no_groups') }}
          columns={[
            {
              title: t('col_group'),
              dataIndex: 'name',
              render: (v: string, g: DirectoryGroup) => (
                <Space size={6}>
                  <span>{v}</span>
                  <Tag>{t(`source_${['keycloak', 'scim', 'manual'].includes(g.source || '') ? g.source : 'scim'}` as never)}</Tag>
                </Space>
              ),
            },
            { title: t('col_members'), dataIndex: 'members', align: 'right' },
            {
              title: t('col_role'),
              dataIndex: 'role',
              render: (v: string | null, g: DirectoryGroup) => (
                <Select
                  size="small"
                  style={{ width: 200 }}
                  value={v ?? '__none__'}
                  onChange={(val: string) => setRole(g, val === '__none__' ? null : val)}
                  options={[
                    { value: '__none__', label: t('role_none') },
                    ...ROLES.map((r) => ({ value: r, label: t(`role_${r}`) })),
                  ]}
                />
              ),
            },
          ]}
        />
      </Card>

      <Modal
        open={!!createdToken}
        title={t('token_created_title')}
        onCancel={() => setCreatedToken(null)}
        footer={<Button type="primary" onClick={() => setCreatedToken(null)}>{t('done')}</Button>}
      >
        <Alert type="warning" showIcon title={t('token_once')} style={{ marginBottom: 12 }} />
        <Text code copyable style={{ wordBreak: 'break-all' }}>
          {createdToken}
        </Text>
      </Modal>
    </Space>
  );
}
