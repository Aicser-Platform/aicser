'use client';

import React, { useState } from 'react';
import { Eye, X } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { fetchApi } from '@/utils/api';
import { useDataSourceSchema } from '@/hooks/useDataSources';
import { useGranteeDirectory } from '@/hooks/access/useGranteeOptions';
import { useProjectStore } from '@/stores/useProjectStore';
import { AicserUi } from '@/components/aicser-ui/scope';
import { Alert } from '@/components/aicser-ui/alert';
import { Badge } from '@/components/aicser-ui/badge';
import { Button } from '@/components/aicser-ui/button';
import { Combobox } from '@/components/aicser-ui/combobox';
import { Empty } from '@/components/aicser-ui/empty';
import { Sheet, SheetContent, SheetHeader, SheetTitle } from '@/components/aicser-ui/sheet';
import { Spinner } from '@/components/aicser-ui/spinner';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/aicser-ui/table';
import { plainError } from '@/lib/ui/plainError';

type AccessAs = {
  levels: { view: boolean; query: boolean; manage: boolean };
  access: {
    unrestricted: boolean;
    policies: { id: string; name: string; predicates: { table: string; sql: string }[] }[];
    denies_ungoverned_tables: boolean;
    columns: { denied: string[]; masked: { column: string; strategy: string }[] };
  } | null;
  sample: { table: string; columns?: string[]; rows?: Record<string, unknown>[]; error?: string } | null;
};

/**
 * Pick a member and see this data source the way they do: their access level, the rows and
 * columns their grants allow, and a sample of a table queried as them (rules applied).
 */
export function SeeAsMemberDrawer({ dataSourceId, organizationId }: { dataSourceId: string; organizationId: string | null }) {
  const t = useTranslations('data_source_detail');
  const projectId = useProjectStore((s) => s.currentProjectId);
  const [open, setOpen] = useState(false);
  const [member, setMember] = useState<string>();
  const [table, setTable] = useState<string>();
  const [result, setResult] = useState<AccessAs | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const { optionsByType } = useGranteeDirectory({ organizationId, enabled: open });
  const { schema } = useDataSourceSchema(open ? dataSourceId : null);
  const tables = (schema?.tables ?? []).map((tb) => (tb.schema ? `${tb.schema}.${tb.name}` : tb.name));

  const run = async () => {
    if (!member) return;
    setLoading(true);
    setError(null);
    try {
      const q = new URLSearchParams();
      if (table) q.set('table', table);
      if (projectId) q.set('project_id', String(projectId));
      setResult(await fetchApi<AccessAs>(`/data/sources/${dataSourceId}/access-as/${encodeURIComponent(member)}?${q.toString()}`));
    } catch (err) {
      setResult(null);
      setError(plainError(err));
    } finally {
      setLoading(false);
    }
  };

  const levelText = (r: AccessAs) =>
    r.levels.manage ? t('see_as_level_manage') : r.levels.query ? t('see_as_level_explore') : r.levels.view ? t('see_as_level_view') : t('see_as_level_none');

  return (
    <AicserUi>
      <Button variant="outline" onClick={() => setOpen(true)}>
        <Eye />
        {t('see_as_button')}
      </Button>
      <Sheet open={open} onOpenChange={setOpen}>
        <SheetContent className="w-full sm:max-w-[640px] data-[side=right]:sm:max-w-[640px]">
          <SheetHeader>
            <SheetTitle>{t('see_as_title')}</SheetTitle>
          </SheetHeader>
          <div className="flex flex-col gap-4 overflow-y-auto px-4 pb-4">
            <p className="m-0 text-sm text-muted-foreground">{t('see_as_intro')}</p>
            <div className="flex flex-wrap items-center gap-2">
              <Combobox
                className="w-[260px]"
                placeholder={t('see_as_member')}
                value={member}
                onChange={(v) => { setMember(v); setResult(null); }}
                options={(optionsByType.user ?? []).map((o) => ({
                  value: o.value,
                  label: o.secondary ? `${o.label} · ${o.secondary}` : o.label,
                }))}
              />
              <Combobox
                className="w-[220px]"
                placeholder={t('see_as_table')}
                value={table}
                onChange={(v) => setTable(v || undefined)}
                options={tables.map((name) => ({ value: name, label: name }))}
              />
              {table ? (
                <Button variant="ghost" size="icon-sm" aria-label={t('see_as_table')} onClick={() => setTable(undefined)}>
                  <X />
                </Button>
              ) : null}
              <Button disabled={!member || loading} onClick={() => void run()}>
                {loading ? <Spinner /> : null}
                {t('see_as_run')}
              </Button>
            </div>
            {error ? <Alert variant="destructive" title={error} /> : null}
            {result ? (
              <>
                <section>
                  <p className="m-0 font-medium">{t('see_as_access')}</p>
                  <div>{levelText(result)}</div>
                </section>
                {result.access ? (
                  <>
                    <section>
                      <p className="m-0 font-medium">{t('see_as_rows')}</p>
                      {result.access.unrestricted ? (
                        <Badge variant="warning">{t('see_as_all_rows')}</Badge>
                      ) : (
                        <div className="flex flex-col gap-1">
                          {result.access.policies.map((p) => (
                            <div key={p.id}>
                              <span>{p.name}</span>
                              {p.predicates.map((pr) => (
                                <code key={pr.table} className="block whitespace-pre-wrap break-words text-xs">{pr.table}: {pr.sql}</code>
                              ))}
                            </div>
                          ))}
                          {result.access.denies_ungoverned_tables ? (
                            <p className="m-0 text-xs text-muted-foreground">{t('see_as_other_tables_hidden')}</p>
                          ) : null}
                        </div>
                      )}
                    </section>
                    <section>
                      <p className="m-0 font-medium">{t('see_as_columns')}</p>
                      {result.access.columns.denied.length === 0 && result.access.columns.masked.length === 0 ? (
                        <p className="m-0 text-muted-foreground">{t('see_as_all_columns')}</p>
                      ) : (
                        <span className="inline-flex flex-wrap gap-1">
                          {result.access.columns.denied.map((c) => <Badge key={c} variant="destructive">{t('see_as_hidden', { column: c })}</Badge>)}
                          {result.access.columns.masked.map((c) => <Badge key={c.column} variant="secondary">{t('see_as_masked', { column: c.column })}</Badge>)}
                        </span>
                      )}
                    </section>
                  </>
                ) : null}
                {result.sample ? (
                  <section>
                    <p className="m-0 font-medium">{t('see_as_sample', { table: result.sample.table })}</p>
                    {result.sample.error ? (
                      <Alert variant="info" title={result.sample.error} />
                    ) : result.sample.rows?.length ? (
                      <div className="overflow-x-auto">
                        <Table>
                          <TableHeader>
                            <TableRow>
                              {(result.sample.columns ?? []).map((c) => <TableHead key={c}>{c}</TableHead>)}
                            </TableRow>
                          </TableHeader>
                          <TableBody>
                            {result.sample.rows.map((row, i) => (
                              <TableRow key={i}>
                                {(result.sample?.columns ?? []).map((c) => (
                                  <TableCell key={c}>{row[c] == null ? '—' : String(row[c])}</TableCell>
                                ))}
                              </TableRow>
                            ))}
                          </TableBody>
                        </Table>
                      </div>
                    ) : (
                      <Empty description={t('see_as_no_rows')} />
                    )}
                  </section>
                ) : null}
              </>
            ) : null}
          </div>
        </SheetContent>
      </Sheet>
    </AicserUi>
  );
}

export default SeeAsMemberDrawer;
