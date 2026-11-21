'use client';

/**
 * Settings › Data access › Who has access: a periodic access review in one screen. Every member with
 * their organization role, projects, connection grants, API keys, two-step sign-in and last activity —
 * flagging admins, people inactive for 90 days and missing two-step sign-in — then everything that reaches
 * outside the organization (public links, embeds, partner data shares, API keys, organization agents).
 * Changes happen where they belong: roles in Team, rules on each connection, shares on their own tab.
 */
import React, { useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useRouter } from 'next/navigation';
import { useLocale, useTranslations } from 'next-intl';
import { Alert, Button, Empty, Segmented, Skeleton, Statistic, Table, Tag, Typography } from 'antd';
import { fetchApi } from '@/utils/api';
import { useProjectStore } from '@/stores/useProjectStore';

const { Text } = Typography;

type Person = {
  user_id: string; name: string | null; email: string; org_role: string | null; projects: number; source_grants: number;
  api_keys: number; two_step: boolean; last_active: string | null; flags: string[];
};
type Link = { id: string; title?: string | null; name?: string | null; recipient?: string | null; expires_at?: string | null;
  view_count?: number; access_count?: number; last_viewed_at?: string | null; last_accessed_at?: string | null; password?: boolean };
type Review = {
  people: Person[];
  outside: { public_links?: Link[]; data_shares?: Link[]; embeds?: number; org_agents?: { id: string; name: string; status: string }[]; api_keys?: number };
  totals: { members?: number; admins?: number; inactive_90d?: number; no_two_step?: number };
};

const FLAG_COLOR: Record<string, string> = { admin: 'gold', no_two_step: 'orange', inactive_90d: 'default', account_off: 'red' };

export function AccessReviewTab() {
  const t = useTranslations('governance');
  const locale = useLocale();
  const router = useRouter();
  const projectId = useProjectStore((s) => s.currentProjectId);
  const [show, setShow] = useState<'all' | 'flagged'>('all');
  const q = useQuery({
    queryKey: ['governance', 'access-review', projectId],
    queryFn: () => fetchApi<Review>(`/api/governance/access-review${projectId ? `?project_id=${encodeURIComponent(String(projectId))}` : ''}`),
  });
  const when = (iso?: string | null) => (iso ? new Date(iso).toLocaleDateString(locale, { dateStyle: 'medium' }) : '—');
  const people = useMemo(() => (q.data?.people ?? []).filter((p) => show === 'all' || p.flags.some((f) => f !== 'admin')), [q.data, show]);

  if (q.isPending) return <Skeleton active paragraph={{ rows: 6 }} />;
  if (q.isError || !q.data) return <Alert type="warning" showIcon message={t('review_unavailable')} />;
  const { totals, outside } = q.data;
  const role = (r: string | null) => (r ? t(`role_${r}` as never) : '—');

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 20 }}>
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(150px, 1fr))', gap: 16 }}>
        <Statistic title={t('review_members')} value={totals.members ?? 0} />
        <Statistic title={t('review_admins')} value={totals.admins ?? 0} />
        <Statistic title={t('review_no_two_step')} value={totals.no_two_step ?? 0}
          valueStyle={totals.no_two_step ? { color: 'var(--ant-color-warning)' } : undefined} />
        <Statistic title={t('review_inactive')} value={totals.inactive_90d ?? 0} />
        <Statistic title={t('review_public_links')} value={outside.public_links?.length ?? 0} />
        <Statistic title={t('review_partner_shares')} value={outside.data_shares?.length ?? 0} />
      </div>

      <section>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, marginBottom: 8, flexWrap: 'wrap' }}>
          <Text strong>{t('review_people')}</Text>
          <div style={{ display: 'flex', gap: 8 }}>
            <Segmented size="small" value={show} onChange={(v) => setShow(v as 'all' | 'flagged')}
              options={[{ value: 'all', label: t('review_show_all') }, { value: 'flagged', label: t('review_show_flagged') }]} />
            <Button size="small" onClick={() => router.push('/settings?tab=team')}>{t('review_manage_team')}</Button>
          </div>
        </div>
        <Table<Person> size="small" rowKey="user_id" dataSource={people} pagination={people.length > 25 ? { pageSize: 25 } : false}
          locale={{ emptyText: <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description={t('review_nobody_flagged')} /> }}
          scroll={{ x: 'max-content' }}
          columns={[
            { title: t('review_col_person'), key: 'p', render: (_, p) => (<><Text>{p.name || p.email}</Text>{p.name ? <div><Text type="secondary" style={{ fontSize: 12 }}>{p.email}</Text></div> : null}</>) },
            { title: t('review_col_role'), dataIndex: 'org_role', render: role },
            { title: t('review_col_projects'), dataIndex: 'projects', align: 'right' },
            { title: t('review_col_grants'), dataIndex: 'source_grants', align: 'right' },
            { title: t('review_col_keys'), dataIndex: 'api_keys', align: 'right' },
            { title: t('review_col_last'), dataIndex: 'last_active', render: when },
            { title: '', key: 'f', render: (_, p) => p.flags.map((f) => <Tag key={f} bordered={false} color={FLAG_COLOR[f]}>{t(`flag_${f}` as never)}</Tag>) },
          ]} />
      </section>

      <section>
        <Text strong>{t('review_outside')}</Text>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 12, marginTop: 8 }}>
          <Table<Link> size="small" rowKey="id" dataSource={outside.public_links ?? []} pagination={false}
            title={() => <Text type="secondary">{t('review_public_links')}</Text>}
            locale={{ emptyText: t('review_none') }}
            columns={[
              { title: t('review_col_name'), key: 'n', render: (_, l) => l.title || '—' },
              { title: t('review_col_expires'), dataIndex: 'expires_at', render: (v) => (v ? when(v) : <Tag bordered={false} color="orange">{t('review_never')}</Tag>) },
              { title: t('review_col_password'), dataIndex: 'password', render: (v) => (v ? t('yes') : t('no')) },
              { title: t('review_col_views'), dataIndex: 'view_count', align: 'right' },
            ]} />
          <Table<Link> size="small" rowKey="id" dataSource={outside.data_shares ?? []} pagination={false}
            title={() => <Text type="secondary">{t('review_partner_shares')}</Text>}
            locale={{ emptyText: t('review_none') }}
            columns={[
              { title: t('review_col_name'), dataIndex: 'name' },
              { title: t('review_col_recipient'), dataIndex: 'recipient' },
              { title: t('review_col_expires'), dataIndex: 'expires_at', render: (v) => (v ? when(v) : <Tag bordered={false} color="orange">{t('review_never')}</Tag>) },
              { title: t('review_col_last_used'), dataIndex: 'last_accessed_at', render: when },
            ]} />
          <Text type="secondary">
            {t('review_other_outside', { embeds: outside.embeds ?? 0, keys: outside.api_keys ?? 0, agents: outside.org_agents?.length ?? 0 })}
          </Text>
        </div>
      </section>
    </div>
  );
}
