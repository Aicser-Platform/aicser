'use client';

import React, { useCallback, useEffect, useState } from 'react';
import Script from 'next/script';
import { useTranslations } from 'next-intl';
import { Alert } from '@/components/aicser-ui/alert';
import { Button } from '@/components/aicser-ui/button';
import { Combobox } from '@/components/aicser-ui/combobox';
import { AicserUi } from '@/components/aicser-ui/scope';
import { Spinner } from '@/components/aicser-ui/spinner';
import { Textarea } from '@/components/aicser-ui/textarea';
import { fetchApi } from '@/utils/api';

type Source = { id: string; name: string };
type Answer = { answer: string; columns: string[]; rows: Record<string, unknown>[]; row_count: number };

declare const Excel: any;
declare const Office: any;

function cell(value: unknown): string | number | boolean {
  if (value === null || value === undefined) return '';
  if (typeof value === 'number' || typeof value === 'boolean') return value;
  return String(value);
}

/** Excel taskpane: ask a governed question, put the result table into a new sheet. */
export default function ExcelTaskpane() {
  const t = useTranslations('office');
  const [ready, setReady] = useState(false);
  const [sources, setSources] = useState<Source[]>([]);
  const [sourceId, setSourceId] = useState<string>();
  const [question, setQuestion] = useState('');
  const [busy, setBusy] = useState(false);
  const [answer, setAnswer] = useState<Answer | null>(null);
  const [error, setError] = useState<string | null>(null);

  // On the desktop the session cookie works; Excel on the web shows this page inside Office's own
  // page, where it doesn't, so a sign-in dialog hands over a token instead.
  const [token, setToken] = useState<string | null>(null);
  const [needsSignIn, setNeedsSignIn] = useState(false);
  const call = useCallback(<T,>(endpoint: string, options: RequestInit = {}) =>
    fetchApi<T>(endpoint, token ? { ...options, headers: { ...(options.headers || {}), Authorization: `Bearer ${token}` } } : options),
  [token]);

  useEffect(() => {
    call<{ data_sources?: Source[] }>('/api/office/sources')
      .then((r) => {
        setNeedsSignIn(false);
        setSources(r.data_sources ?? []);
      })
      .catch((e) => {
        if (e?.status === 401 || e?.status === 403) setNeedsSignIn(true);
        else setError(String(e?.message || e));
      });
  }, [call]);

  const signIn = () => {
    Office.context.ui.displayDialogAsync(`${window.location.origin}/office/auth`, { height: 60, width: 30 }, (res: any) => {
      if (res.status !== 'succeeded') {
        setError(t('sign_in_failed'));
        return;
      }
      const dialog = res.value;
      dialog.addEventHandler(Office.EventType.DialogMessageReceived, (arg: any) => {
        dialog.close();
        try {
          setToken(JSON.parse(arg.message).token);
        } catch {
          setError(t('sign_in_failed'));
        }
      });
    });
  };

  const ask = async () => {
    setBusy(true);
    setError(null);
    try {
      setAnswer(await call<Answer>('/api/office/ask', {
        method: 'POST',
        body: JSON.stringify({ question, data_source_id: sourceId }),
      }));
    } catch (e: any) {
      setError(String(e?.message || e));
    } finally {
      setBusy(false);
    }
  };

  const insert = async () => {
    if (!answer?.columns.length) return;
    await Excel.run(async (context: any) => {
      const sheet = context.workbook.worksheets.add();
      const values = [answer.columns, ...answer.rows.map((r) => answer.columns.map((c) => cell(r[c])))];
      const range = sheet.getRangeByIndexes(0, 0, values.length, answer.columns.length);
      range.values = values;
      sheet.tables.add(range, true);
      range.format.autofitColumns();
      sheet.activate();
      await context.sync();
    });
  };

  return (
    <AicserUi>
      <div className="flex min-h-screen flex-col gap-3 bg-background p-4">
        <Script
          src="https://appsforoffice.microsoft.com/lib/1/hosted/office.js"
          onLoad={() => Office.onReady(() => setReady(true))}
        />
        <h3 className="m-0 text-lg font-medium">{t('title')}</h3>
        {needsSignIn ? (
          <Button onClick={signIn} disabled={!ready}>{t('sign_in')}</Button>
        ) : null}
        <Combobox
          value={sourceId}
          onChange={setSourceId}
          placeholder={t('source')}
          options={sources.map((s) => ({ value: s.id, label: s.name }))}
          aria-label={t('source')}
          className="w-full"
        />
        <Textarea
          value={question}
          onChange={(e) => setQuestion(e.target.value)}
          placeholder={t('question')}
          rows={3}
          onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); if (question.trim() && sourceId) void ask(); } }}
        />
        <Button disabled={busy || !question.trim() || !sourceId} onClick={ask}>
          {busy ? <Spinner /> : null}
          {t('ask')}
        </Button>
        {error ? <Alert variant="destructive" title={error} /> : null}
        {answer ? (
          <div className="flex flex-col gap-2">
            {answer.answer ? <p className="m-0 whitespace-pre-wrap">{answer.answer}</p> : null}
            {answer.columns.length ? (
              <Button variant="outline" onClick={() => void insert()} disabled={!ready}>
                {t('insert', { rows: answer.rows.length })}
              </Button>
            ) : null}
            {!ready ? <p className="m-0 text-sm text-muted-foreground">{t('open_in_excel')}</p> : null}
          </div>
        ) : null}
      </div>
    </AicserUi>
  );
}
