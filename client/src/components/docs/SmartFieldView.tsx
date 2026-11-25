'use client';

import { useState } from 'react';
import { useLocale, useTranslations } from 'next-intl';
import { NodeViewWrapper, type NodeViewProps } from '@tiptap/react';
import { FingerprintPattern, PenLine, Stamp } from 'lucide-react';
import { useSigningPlaces } from '@/components/docs/signingPlaces';
import { readDate, setVariable, type FieldAttrs } from '@/lib/docs/smartField';

const ICONS = { sign: PenLine, stamp: Stamp, thumb: FingerprintPattern } as const;

/** A field on the page. A value is changed by clicking it; a place to sign shows its mark once signed. */
export function SmartFieldView({ node, editor, updateAttributes, selected }: NodeViewProps) {
  const t = useTranslations('docs_fields');
  const locale = useLocale();
  const a = node.attrs as FieldAttrs;
  const places = useSigningPlaces();
  const [draft, setDraft] = useState<string | null>(null);
  const ring = selected ? ' doc-field--selected' : '';

  if (a.kind === 'signature') {
    const seal = places.seals.find((s) => s.field_id && s.field_id === a.id);
    const Icon = ICONS[a.mark ?? 'sign'];
    if (seal) {
      return (
        <NodeViewWrapper as="span" className={`doc-field doc-field--signed${ring}`} contentEditable={false}>
          {/* eslint-disable-next-line @next/next/no-img-element -- the person's own mark, an inline picture */}
          <img src={seal.mark_image} alt={t('signed_by', { name: seal.signer_name })} />
          <span className="doc-field__line">{seal.signer_name}{seal.created_at ? ` · ${new Date(seal.created_at).toLocaleDateString(locale)}` : ''}</span>
        </NodeViewWrapper>
      );
    }
    const mine = Boolean(a.id && places.canSign(a.id));
    const name = a.label || t(`mark_${a.mark ?? 'sign'}`);
    return (
      <NodeViewWrapper as="span" className={`doc-field doc-field--place${mine ? ' doc-field--mine' : ''}${ring}`} contentEditable={false}>
        {draft !== null ? (
          <input
            className="doc-field__input"
            aria-label={t('who_signs')}
            placeholder={t('who_signs')}
            value={draft}
            autoFocus
            onChange={(e) => setDraft(e.target.value)}
            onMouseDown={(e) => e.stopPropagation()}
            onKeyDown={(e) => {
              e.stopPropagation();
              if (e.key === 'Enter') (e.target as HTMLInputElement).blur();
              if (e.key === 'Escape') setDraft(null);
            }}
            onBlur={() => {
              if (draft.trim() !== a.label) updateAttributes({ label: draft.trim().slice(0, 120) });
              setDraft(null);
            }}
          />
        ) : (
          <button type="button" className="doc-field__who" disabled={!editor.isEditable} title={editor.isEditable ? t('who_signs') : undefined} onClick={() => setDraft(a.label)}>
            <Icon aria-hidden /> {name}
          </button>
        )}
        {mine ? <button type="button" className="doc-field__sign" data-print-hide onClick={() => a.id && places.onSign(a.id)}>{t('sign_here')}</button> : null}
      </NodeViewWrapper>
    );
  }

  const shown = a.kind === 'person' ? `@${a.label}` : a.kind === 'date' ? readDate(a.value, locale) : a.value || `{${a.label}}`;
  const editable = editor.isEditable && a.kind !== 'person';
  const commit = () => {
    if (draft === null) return;
    const next = draft.slice(0, 500);
    if (next !== a.value) {
      if (a.kind === 'variable') setVariable(editor, a.label, next);
      else if (/^\d{4}-\d{2}-\d{2}$/.test(next)) updateAttributes({ value: next });
    }
    setDraft(null);
  };
  return (
    <NodeViewWrapper as="span" className={`doc-field doc-field--${a.kind}${ring}`} contentEditable={false} title={a.kind === 'variable' ? t('variable_title', { name: a.label }) : undefined}>
      {draft !== null ? (
        <input
          className="doc-field__input"
          type={a.kind === 'date' ? 'date' : 'text'}
          aria-label={a.kind === 'date' ? t('date') : a.label}
          value={draft}
          autoFocus
          onChange={(e) => setDraft(e.target.value)}
          onMouseDown={(e) => e.stopPropagation()}
          onKeyDown={(e) => {
            e.stopPropagation();
            if (e.key === 'Enter') commit();
            if (e.key === 'Escape') setDraft(null);
          }}
          onBlur={commit}
        />
      ) : editable ? (
        <button type="button" className="doc-field__value" onClick={() => setDraft(a.value)}>{shown}</button>
      ) : (
        shown
      )}
    </NodeViewWrapper>
  );
}
