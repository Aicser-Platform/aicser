'use client';

import React, { useEffect, useMemo, useState } from 'react';
import { Languages, Lightbulb, BookOpen } from 'lucide-react';
import { notify as message } from '@/lib/ui/notify';
import { AicserUiInline } from '@/components/aicser-ui/scope';
import { Alert } from '@/components/aicser-ui/alert';
import { Button } from '@/components/aicser-ui/button';
import { Checkbox } from '@/components/aicser-ui/checkbox';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/aicser-ui/popover';
import { Segmented } from '@/components/aicser-ui/segmented';
import { Spinner } from '@/components/aicser-ui/spinner';
import { Textarea } from '@/components/aicser-ui/textarea';
import { useLocale, useTranslations } from 'next-intl';
import type { Model } from '@ironcalc/wasm';
import type { DataRange } from '@/services/workbookService';
import { fetchApi } from '@/utils/api';
import { areaRef, columnLetters } from './sheetData';
import { buildWorkbookFormulaContext } from './sheetFormulaContext';
import { selectedCellExplainPayload } from './sheetCellExplain';
import { postFormulaExplanationComment } from './sheetFormulaComment';
import { plainError } from '@/lib/ui/plainError';

const PREVIEW_ROWS = 40;
const PREVIEW_COLS = 26;

/** Legacy single-sheet preview (tests). */
export function sheetContext(model: Model, sheet: number, ranges: DataRange[], sheetName: (s: number) => string) {
  const lines: string[] = [];
  for (let r = 1; r <= PREVIEW_ROWS; r += 1) {
    for (let c = 1; c <= PREVIEW_COLS; c += 1) {
      const raw = model.getCellContent(sheet, r, c);
      const v = raw.startsWith("'") ? raw.slice(1) : raw;
      if (v !== '') lines.push(`${columnLetters(c)}${r}: ${v.slice(0, 80)}`);
    }
  }
  const described = ranges.filter((x) => x.sheet === sheet).map((x) => ({
    name: x.name,
    area: areaRef(sheetName(sheet), x),
    header_row: x.row,
    columns: Array.from({ length: x.width }, (_, i) => model.getFormattedCellValue(sheet, x.row, x.column + i)),
  }));
  return { grid: lines.join('\n'), ranges: described };
}

type Preview = {
  sheet: number;
  row: number;
  column: number;
  before: string;
  formula: string;
  explanation: string;
  value: string;
};

type ExplainResult = {
  plain_summary: string;
  steps: string[];
  references: string[];
  result_meaning?: string;
};

export function FormulaAssistantPanel({
  model,
  ranges,
  sheetName,
  onChanged,
  activeCellLabel,
  onDone,
  autoFocus = true,
  subMode: subModeProp = 'write',
  workbookId,
  attachExplanationAsComment,
  onCellNotePosted,
}: {
  model: Model;
  ranges: DataRange[];
  sheetName: (s: number) => string;
  onChanged: () => void;
  activeCellLabel?: string;
  onDone?: () => void;
  autoFocus?: boolean;
  /** Write new formula vs explain / translate selected cell */
  subMode?: 'write' | 'explain';
  workbookId?: string;
  attachExplanationAsComment?: boolean;
  /** Opens the workbook Comments drawer after a cell note is saved. */
  onCellNotePosted?: () => void;
}) {
  const t = useTranslations('sheets');
  const locale = useLocale();
  const [subMode, setSubMode] = useState<'write' | 'explain'>(subModeProp);
  useEffect(() => {
    setSubMode(subModeProp);
  }, [subModeProp]);

  const cellSnap = useMemo(
    () => selectedCellExplainPayload(model, sheetName),
    [model, sheetName, activeCellLabel],
  );

  const [request, setRequest] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [preview, setPreview] = useState<Preview | null>(null);
  const [explain, setExplain] = useState<ExplainResult | null>(null);
  const [attachComment, setAttachComment] = useState(attachExplanationAsComment ?? true);

  const postComment = async (text: string, force = false) => {
    if (!workbookId || !activeCellLabel) return;
    if (!force && !attachComment) return;
    try {
      await postFormulaExplanationComment(workbookId, activeCellLabel, text);
      onCellNotePosted?.();
      message.success(t('formula_comment_posted'));
    } catch {
      message.error(t('formula_comment_failed'));
    }
  };

  const formatExplainForComment = (ex: ExplainResult) => {
    const parts: string[] = [];
    if (cellSnap.cell_formula) parts.push(`Formula:\n${cellSnap.cell_formula}`);
    else if (cellSnap.cell_value) parts.push(`Value: ${cellSnap.cell_value}`);
    parts.push(ex.plain_summary);
    if (ex.result_meaning) parts.push(ex.result_meaning);
    if (ex.steps?.length) parts.push(ex.steps.map((s) => `• ${s}`).join('\n'));
    return parts.filter(Boolean).join('\n\n');
  };

  const put = (p: { sheet: number; row: number; column: number }, content: string) => {
    if (content === '') model.rangeClearContents(p.sheet, p.row, p.column, p.row, p.column);
    else model.setUserInput(p.sheet, p.row, p.column, content);
    model.evaluate();
    onChanged();
  };

  const ask = async (retry?: Preview) => {
    const v = model.getSelectedView();
    const at = retry ?? {
      sheet: v.sheet,
      row: v.row,
      column: v.column,
      before: model.getCellContent(v.sheet, v.row, v.column),
    };
    setBusy(true);
    setError(null);
    try {
      const ctx = buildWorkbookFormulaContext(model, ranges, sheetName);
      const res = await fetchApi<{ formula: string; explanation: string }>('/api/ai/workbook/formula', {
        method: 'POST',
        body: JSON.stringify({
          request,
          sheet: sheetName(at.sheet),
          cell: `${columnLetters(at.column)}${at.row}`,
          ...ctx,
          previous: retry?.formula,
          error: retry?.value,
        }),
      });
      put(at, res.formula);
      setPreview({
        ...at,
        formula: res.formula,
        explanation: res.explanation,
        value: model.getFormattedCellValue(at.sheet, at.row, at.column),
      });
      if (attachComment && workbookId && res.explanation) {
        await postComment(`[Formula]\n${res.formula}\n\n${res.explanation}`);
      }
    } catch (err) {
      if (retry) put(retry, retry.before);
      setPreview(null);
      setError(plainError(err, t('formula_failed')));
    } finally {
      setBusy(false);
    }
  };

  const discard = () => {
    if (preview) put(preview, preview.before);
    setPreview(null);
  };

  const explainCell = async (intent: 'explain' | 'translate' | 'audit') => {
    setBusy(true);
    setError(null);
    setExplain(null);
    try {
      const ctx = buildWorkbookFormulaContext(model, ranges, sheetName);
      const res = await fetchApi<ExplainResult & { success?: boolean }>('/api/ai/workbook/formula/explain', {
        method: 'POST',
        body: JSON.stringify({
          ...ctx,
          ...cellSnap,
          intent,
          locale,
        }),
      });
      const summary = res.plain_summary?.trim();
      if (!summary) {
        throw new Error(t('formula_explain_failed'));
      }
      setExplain({
        plain_summary: summary,
        steps: res.steps ?? [],
        references: res.references ?? [],
        result_meaning: res.result_meaning,
      });
      if (attachComment && workbookId) {
        await postComment(formatExplainForComment(res));
      }
    } catch (err) {
      setError(plainError(err, t('formula_explain_failed')));
    } finally {
      setBusy(false);
    }
  };

  const failed = preview?.value.startsWith('#');
  const hasCellContent = Boolean(cellSnap.cell_formula || cellSnap.cell_value);

  return (
    <div className="wb-formula">
      <Segmented
        size="sm"
        className="mb-2.5"
        label={t('formula_title')}
        value={subMode}
        onChange={(v) => {
          setSubMode(v);
          setPreview(null);
          setExplain(null);
          setError(null);
        }}
        options={[
          { value: 'write', label: <span className="inline-flex items-center gap-1"><Lightbulb className="size-3.5" />{t('formula_mode_write')}</span> },
          { value: 'explain', label: <span className="inline-flex items-center gap-1"><BookOpen className="size-3.5" />{t('formula_mode_explain')}</span> },
        ]}
      />
      {workbookId ? (
        <>
          <label className="mb-1 flex items-center gap-2 text-xs">
            <Checkbox checked={attachComment} onCheckedChange={(v) => setAttachComment(v === true)} />
            {t('formula_attach_comment')}
          </label>
          <span className="mb-2 block text-[11px] text-muted-foreground">{t('formula_cell_note_where')}</span>
        </>
      ) : null}
      {activeCellLabel ? (
        <span className="wb-formula__target text-muted-foreground">{t('formula_target_cell', { cell: activeCellLabel })}</span>
      ) : null}
      {subMode === 'explain' ? (
        <>
          {cellSnap.cell_formula ? (
            <code className="wb-formula__code">{cellSnap.cell_formula}</code>
          ) : cellSnap.cell_value ? (
            <span>
              <span className="text-muted-foreground">{t('formula_explain_value_label')}</span>{' '}
              <strong>{cellSnap.cell_value}</strong>
            </span>
          ) : (
            <Alert variant="info" title={t('formula_explain_empty')} />
          )}
          <div className="mt-2 flex flex-wrap gap-2">
            <Button disabled={busy || !hasCellContent} onClick={() => void explainCell('explain')}>
              {busy ? <Spinner /> : <BookOpen />}
              {t('formula_explain_btn')}
            </Button>
            <Button variant="outline" disabled={busy || !hasCellContent} onClick={() => void explainCell('translate')}>
              {busy ? <Spinner /> : <Languages />}
              {t('formula_translate_btn')}
            </Button>
            {cellSnap.cell_formula ? (
              <Button variant="outline" disabled={busy} onClick={() => void explainCell('audit')}>
                {busy ? <Spinner /> : null}
                {t('formula_audit_btn')}
              </Button>
            ) : null}
          </div>
          {error ? <Alert variant="warning" title={error} className="mt-2" /> : null}
          {explain ? (
            <div className="wb-formula__explain mt-2.5">
              <span>{explain.plain_summary}</span>
              {explain.result_meaning ? (
                <span className="mt-1.5 block text-xs text-muted-foreground">
                  {t('formula_explain_result')}: {explain.result_meaning}
                </span>
              ) : null}
              {explain.steps?.length ? (
                <ul className="mt-2 list-disc pl-[18px] text-[13px]">
                  {explain.steps.map((s, i) => (
                    <li key={i}>{s}</li>
                  ))}
                </ul>
              ) : null}
              {explain.references?.length ? (
                <span className="mt-2 block text-[11px] text-muted-foreground">
                  {t('formula_explain_refs')}: {explain.references.join(' · ')}
                </span>
              ) : null}
              {workbookId && explain && !attachComment ? (
                <Button size="sm" variant="outline" className="mt-2" onClick={() => void postComment(formatExplainForComment(explain), true)}>
                  {t('formula_post_comment')}
                </Button>
              ) : null}
            </div>
          ) : null}
        </>
      ) : null}
      {subMode === 'write' && !preview ? (
        <>
          <Textarea
            autoFocus={autoFocus}
            value={request}
            onChange={(e) => setRequest(e.target.value)}
            rows={2}
            placeholder={t('formula_placeholder')}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.shiftKey) {
                e.preventDefault();
                if (request.trim()) void ask();
              }
            }}
          />
          <span className="wb-formula__note text-muted-foreground">{t('formula_note_workbook')}</span>
          <div className="wb-formula__lookup">
            <span className="block text-xs text-muted-foreground">{t('formula_lookup_title')}</span>
            <div className="flex flex-wrap gap-1">
              <Button
                size="sm"
                variant="outline"
                onClick={() => {
                  const v = model.getSelectedView();
                  put(
                    { sheet: v.sheet, row: v.row, column: v.column },
                    '=VLOOKUP(lookup_value, lookup_table, column_index, FALSE)',
                  );
                  setRequest(t('formula_lookup_vlookup_hint'));
                }}
              >
                {t('formula_lookup_vlookup')}
              </Button>
              <Button
                size="sm"
                variant="outline"
                onClick={() => {
                  const v = model.getSelectedView();
                  put(
                    { sheet: v.sheet, row: v.row, column: v.column },
                    '=XLOOKUP(lookup_value, lookup_column, return_column, not_found, 0, 1)',
                  );
                  setRequest(t('formula_lookup_xlookup_hint'));
                }}
              >
                {t('formula_lookup_xlookup')}
              </Button>
            </div>
            <span className="text-[11px] text-muted-foreground">{t('formula_lookup_live_hint')}</span>
          </div>
          {error ? <Alert variant="warning" title={error} /> : null}
          <Button disabled={busy || !request.trim()} onClick={() => void ask()}>
            {busy ? <Spinner /> : <Lightbulb />}
            {t('formula_write')}
          </Button>
        </>
      ) : null}
      {subMode === 'write' && preview ? (
        <>
          <code className="wb-formula__code">{preview.formula}</code>
          {preview.explanation ? <span className="text-muted-foreground">{preview.explanation}</span> : null}
          <span>
            {t('formula_result', { cell: `${columnLetters(preview.column)}${preview.row}` })}{' '}
            <strong className={failed ? 'text-destructive' : undefined}>{preview.value || '—'}</strong>
          </span>
          <div className="flex flex-wrap gap-2">
            {failed ? (
              <Button disabled={busy} onClick={() => void ask(preview)}>{busy ? <Spinner /> : null}{t('formula_fix')}</Button>
            ) : (
              <Button
                onClick={() => {
                  if (preview.explanation && attachComment && workbookId) {
                    void postComment(`[Formula]\n${preview.formula}\n\n${preview.explanation}`);
                  }
                  setPreview(null);
                  setRequest('');
                  onDone?.();
                }}
              >
                {t('formula_keep')}
              </Button>
            )}
            <Button variant="outline" onClick={discard}>{t('formula_discard')}</Button>
          </div>
        </>
      ) : null}
    </div>
  );
}

export function FormulaAssistant({
  model,
  ranges,
  sheetName,
  onChanged,
  activeCellLabel,
  open,
  onOpenChange,
  showTrigger = true,
}: {
  model: Model;
  ranges: DataRange[];
  sheetName: (s: number) => string;
  onChanged: () => void;
  activeCellLabel?: string;
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
  showTrigger?: boolean;
}) {
  const t = useTranslations('sheets');
  const [internalOpen, setInternalOpen] = useState(false);
  const popoverOpen = open ?? internalOpen;
  const setPopoverOpen = (next: boolean) => {
    onOpenChange?.(next);
    if (open === undefined) setInternalOpen(next);
  };

  const close = (next: boolean) => {
    setPopoverOpen(next);
  };

  return (
    <AicserUiInline>
      <Popover open={popoverOpen} onOpenChange={close}>
        <PopoverTrigger asChild>
          {showTrigger ? (
            <Button variant="outline"><Lightbulb />{t('formula_button')}</Button>
          ) : (
            <span className="wb-formula__anchor" aria-hidden />
          )}
        </PopoverTrigger>
        <PopoverContent side="bottom" align="end" className="w-[min(420px,calc(100vw-2rem))]">
          <p className="m-0 font-medium">{t('formula_title')}</p>
          <FormulaAssistantPanel
            model={model}
            ranges={ranges}
            sheetName={sheetName}
            onChanged={onChanged}
            activeCellLabel={activeCellLabel}
            onDone={() => setPopoverOpen(false)}
          />
        </PopoverContent>
      </Popover>
    </AicserUiInline>
  );
}
