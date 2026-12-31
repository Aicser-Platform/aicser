'use client';

import React, { useCallback, useEffect, useState } from 'react';
import { Download, ShieldCheck } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useAuthStore } from '@/stores/useAuthStore';
import {
  notebookService,
  type NotebookParameterDef,
  type NotebookSettings,
} from '@/services/notebookService';
import { workbookService, type WorkbookSettings } from '@/services/workbookService';
import { notify } from '@/lib/ui/notify';
import { Alert } from '@/components/aicser-ui/alert';
import { Badge } from '@/components/aicser-ui/badge';
import { Button } from '@/components/aicser-ui/button';
import { Input } from '@/components/aicser-ui/input';
import { NativeSelect, NativeSelectOption } from '@/components/aicser-ui/native-select';
import { Sheet, SheetContent, SheetHeader, SheetTitle } from '@/components/aicser-ui/sheet';
import { Spinner } from '@/components/aicser-ui/spinner';
import { Switch } from '@/components/aicser-ui/switch';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/aicser-ui/table';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/aicser-ui/tabs';
import { UiText } from '@/lib/i18n/uiText';
import { plainError } from '@/lib/ui/plainError';

const emptySettings: NotebookSettings = {
  parameters: [],
  compute_profile: 'browser',
  git: { branch: 'main', auto_export_on_save: false },
  certification: { status: 'draft', locks_edits: false },
  visual_embeds: [],
};

export function NotebookGovernanceDrawer({
  open,
  notebookId,
  workbookId,
  kind = 'notebook',
  canEdit,
  settings,
  onClose,
  onSettingsChange,
}: {
  open: boolean;
  notebookId?: string;
  workbookId?: string;
  kind?: 'notebook' | 'workbook';
  canEdit: boolean;
  settings: NotebookSettings | WorkbookSettings;
  onClose: () => void;
  onSettingsChange: (s: NotebookSettings | WorkbookSettings) => void;
}) {
  const documentId = kind === 'workbook' ? (workbookId ?? '') : (notebookId ?? '');
  const api = kind === 'workbook' ? workbookService : notebookService;
  const apiBase = kind === 'workbook' ? '/api/workbooks' : '/api/notebooks';
  const t = useTranslations(kind === 'workbook' ? 'sheets' : 'notebooks');
  const message = notify;
  const myUserId = useAuthStore((s) => s.user?.user_id ?? s.user?.id ?? '');
  const [local, setLocal] = useState<NotebookSettings>(settings);
  const [audit, setAudit] = useState<Array<{ action: string; created_at?: string }>>([]);
  const [lint, setLint] = useState<Array<{ message: string }>>([]);
  const [saving, setSaving] = useState(false);
  const [auditPage, setAuditPage] = useState(0);

  useEffect(() => {
    if (open) setLocal(settings);
  }, [open, settings]);

  const refreshAudit = useCallback(async () => {
    const res = await api.audit(documentId);
    setAudit(res.items);
  }, [api, documentId]);

  useEffect(() => {
    if (open) void refreshAudit();
  }, [open, refreshAudit]);

  const save = async () => {
    setSaving(true);
    try {
      const res = await api.putSettings(documentId, local);
      onSettingsChange(res.settings);
      message.success(t('governance_saved'));
    } catch (e) {
      message.error(plainError(e, t('save_error')));
    } finally {
      setSaving(false);
    }
  };

  const runLint = async () => {
    const res = await api.lintSecrets(documentId);
    setLint(res.findings);
    if (res.ok) message.success(t('governance_lint_ok'));
    else message.warning(t('governance_lint_fail'));
  };

  const gitExport = async () => {
    const res = await api.gitExport(documentId);
    const blob = new Blob([JSON.stringify(res, null, 2)], { type: 'application/json' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `${String(res.manifest.suggested_path || 'notebook-export.json').replace(/\//g, '_')}`;
    a.click();
    onSettingsChange({ ...local, git: { ...local.git, last_export_at: String(res.manifest.exported_at) } });
  };

  const cert = local.certification;
  const isSubmitter = Boolean(cert.submitted_by && myUserId && cert.submitted_by === String(myUserId));
  const canReview = canEdit && cert.status === 'in_review' && !isSubmitter;
  const certVariant = cert.status === 'approved' ? 'default' : cert.status === 'in_review' ? 'default' : 'secondary';
  const auditPages = Math.max(1, Math.ceil(audit.length / 8));
  const auditSlice = audit.slice(auditPage * 8, auditPage * 8 + 8);

  return (
    <Sheet open={open} onOpenChange={(next) => { if (!next) onClose(); }}>
      <SheetContent className="w-full overflow-y-auto sm:max-w-[520px]">
        <SheetHeader className="flex-row items-center justify-between pr-10">
          <SheetTitle>{t('governance_title')}</SheetTitle>
          {canEdit ? (
            <Button disabled={saving} onClick={() => void save()}>
              {saving ? <Spinner /> : null}
              {t('save')}
            </Button>
          ) : null}
        </SheetHeader>
        <div className="overflow-y-auto px-4 pb-4">
          <Tabs defaultValue="params">
            <TabsList className="flex h-auto flex-wrap">
              <TabsTrigger value="params">{t('governance_params')}</TabsTrigger>
              <TabsTrigger value="compute">{t('governance_compute')}</TabsTrigger>
              <TabsTrigger value="git">{t('governance_git')}</TabsTrigger>
              <TabsTrigger value="cert">{t('governance_cert')}</TabsTrigger>
              <TabsTrigger value="security">{t('governance_security')}</TabsTrigger>
              <TabsTrigger value="audit">{t('governance_audit')}</TabsTrigger>
            </TabsList>
            <TabsContent value="params" className="flex flex-col gap-3">
              <p className="m-0 text-sm text-muted-foreground">{t('governance_params_help')}</p>
              <fieldset disabled={!canEdit} className="m-0 flex flex-col gap-2 border-0 p-0">
                {local.parameters.map((p, i) => (
                  <div key={`${p.name}-${i}`} className="flex flex-wrap items-center gap-2">
                    <Input
                      placeholder={t('governance_param_name')}
                      value={p.name}
                      onChange={(e) => {
                        const next = [...local.parameters];
                        next[i] = { ...p, name: e.target.value };
                        setLocal({ ...local, parameters: next });
                      }}
                    />
                    <NativeSelect
                      className="w-[110px]"
                      value={p.type}
                      aria-label={t('governance_param_name')}
                      onChange={(e) => {
                        const next = [...local.parameters];
                        next[i] = { ...p, type: e.target.value as NotebookParameterDef['type'] };
                        setLocal({ ...local, parameters: next });
                      }}
                    >
                      {['string', 'number', 'boolean', 'date'].map((v) => (
                        <NativeSelectOption key={v} value={v}>{v}</NativeSelectOption>
                      ))}
                    </NativeSelect>
                    <Input
                      placeholder={t('governance_param_default')}
                      value={p.default != null ? String(p.default) : ''}
                      onChange={(e) => {
                        const next = [...local.parameters];
                        next[i] = { ...p, default: e.target.value };
                        setLocal({ ...local, parameters: next });
                      }}
                    />
                    <Switch
                      checked={p.required}
                      aria-label={t('governance_param_name')}
                      onCheckedChange={(v) => {
                        const next = [...local.parameters];
                        next[i] = { ...p, required: v };
                        setLocal({ ...local, parameters: next });
                      }}
                    />
                  </div>
                ))}
                {canEdit ? (
                  <Button
                    variant="outline"
                    className="w-full"
                    onClick={() => setLocal({ ...local, parameters: [...local.parameters, { name: `p${local.parameters.length + 1}`, type: 'string', required: false }] })}
                  >
                    {t('governance_add_param')}
                  </Button>
                ) : null}
              </fieldset>
            </TabsContent>
            <TabsContent value="compute" className="flex flex-col gap-2">
              <p className="m-0 text-sm text-muted-foreground">{t('governance_compute_help')}</p>
              <NativeSelect
                className="w-full"
                disabled={!canEdit}
                value={local.compute_profile}
                aria-label={t('governance_compute')}
                onChange={(e) => setLocal({ ...local, compute_profile: e.target.value as NotebookSettings['compute_profile'] })}
              >
                <NativeSelectOption value="browser">{t('governance_compute_browser')}</NativeSelectOption>
                <NativeSelectOption value="server">{t('governance_compute_server')}</NativeSelectOption>
              </NativeSelect>
            </TabsContent>
            <TabsContent value="git" className="flex flex-col gap-2">
              <p className="m-0 text-sm text-muted-foreground">{t('governance_git_help')}</p>
              <Input
                disabled={!canEdit}
                placeholder={t('governance_git_remote')}
                value={local.git.remote_url || ''}
                onChange={(e) => setLocal({ ...local, git: { ...local.git, remote_url: e.target.value } })}
              />
              <Input
                disabled={!canEdit}
                placeholder={t('governance_git_branch')}
                value={local.git.branch || 'main'}
                onChange={(e) => setLocal({ ...local, git: { ...local.git, branch: e.target.value } })}
              />
              <Switch
                disabled={!canEdit}
                checked={local.git.auto_export_on_save}
                aria-label={t('governance_git_auto')}
                onCheckedChange={(v) => setLocal({ ...local, git: { ...local.git, auto_export_on_save: v } })}
              />
              <p className="m-0 text-sm text-muted-foreground">{t('governance_git_auto')}</p>
              <Button variant="outline" onClick={() => void gitExport()}><Download />{t('governance_git_export')}</Button>
            </TabsContent>
            <TabsContent value="cert" className="flex flex-col gap-2">
              <Badge variant={certVariant as 'default' | 'secondary'}>
                <ShieldCheck />
                {t(`governance_cert_${cert.status}`)}
              </Badge>
              {cert.note ? <Alert variant="info" title={cert.note} /> : null}
              {canEdit ? (
                <div className="flex flex-col gap-2">
                  {cert.status === 'in_review' && isSubmitter ? (
                    <p className="m-0 text-sm text-muted-foreground">{t('governance_cert_review_hint')}</p>
                  ) : null}
                  <div className="flex flex-wrap gap-2">
                    {(cert.status === 'draft' || cert.status === 'rejected') ? (
                      <Button variant="outline" onClick={() => void api.certifySubmit(documentId).then((r) => { onSettingsChange(r.settings); setLocal(r.settings); })}>
                        {t('governance_cert_submit')}
                      </Button>
                    ) : null}
                    {canReview ? (
                      <>
                        <Button onClick={() => void api.certifyApprove(documentId, { lock_edits: true }).then((r) => { onSettingsChange(r.settings); setLocal(r.settings); })}>
                          {t('governance_cert_approve')}
                        </Button>
                        <Button variant="destructive" onClick={() => void api.certifyReject(documentId, {}).then((r) => { onSettingsChange(r.settings); setLocal(r.settings); })}>
                          {t('governance_cert_reject')}
                        </Button>
                      </>
                    ) : null}
                  </div>
                </div>
              ) : null}
            </TabsContent>
            <TabsContent value="security" className="flex flex-col gap-2">
              <p className="m-0 text-sm text-muted-foreground">{t('governance_security_help')}</p>
              <Button variant="outline" onClick={() => void runLint()}>{t('governance_run_lint')}</Button>
              {lint.length ? (
                <Table>
                  <TableHeader>
                    <TableRow><TableHead>{t('governance_finding')}</TableHead></TableRow>
                  </TableHeader>
                  <TableBody>
                    {lint.map((f, i) => (
                      <TableRow key={i}><TableCell>{f.message}</TableCell></TableRow>
                    ))}
                  </TableBody>
                </Table>
              ) : null}
            </TabsContent>
            <TabsContent value="audit" className="flex flex-col gap-2">
              <Button
                variant="outline"
                onClick={() => window.open(`${apiBase}/${encodeURIComponent(documentId)}/audit/export`, '_blank')}
              >
                <Download />
                {t('governance_audit_export')}
              </Button>
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>{t('governance_audit_when')}</TableHead>
                    <TableHead>{t('governance_audit_action')}</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {auditSlice.map((row, i) => (
                    <TableRow key={`${row.created_at ?? ''}-${i}`}>
                      <TableCell>{row.created_at}</TableCell>
                      <TableCell>{row.action}</TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
              {audit.length > 8 ? (
                <div className="flex items-center justify-end gap-2 text-xs text-muted-foreground">
                  <Button size="sm" variant="outline" disabled={auditPage <= 0} onClick={() => setAuditPage((p) => p - 1)}><UiText s="Prev" /></Button>
                  <span>{Math.min(auditPage, auditPages - 1) + 1} / {auditPages}</span>
                  <Button size="sm" variant="outline" disabled={auditPage >= auditPages - 1} onClick={() => setAuditPage((p) => p + 1)}><UiText s="Next" /></Button>
                </div>
              ) : null}
            </TabsContent>
          </Tabs>
        </div>
      </SheetContent>
    </Sheet>
  );
}

export { emptySettings };
