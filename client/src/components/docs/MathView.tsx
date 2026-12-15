'use client';

import { useRef, useState } from 'react';
import { NodeViewWrapper, type NodeViewProps } from '@tiptap/react';
import 'katex/dist/katex.min.css';
import { latexHtml } from '@/lib/office/math';
import { UiText, useUiText } from '@/lib/i18n/uiText';

/**
 * The equation on the page. Click it to type the whole TeX source; the document is updated when
 * the field closes. Writing on every key replaced the node and left the caret after one character.
 */
export function MathView({ node, updateAttributes, editor, getPos }: NodeViewProps) {
  const uiText = useUiText();
  const latex = String(node.attrs.latex ?? '');
  const display = node.attrs.display === true;
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState(latex);
  const skip = useRef(false);
  const html = latexHtml(open ? draft : latex, display);

  const commit = () => {
    const next = draft.trim();
    if (next !== latex) updateAttributes({ latex: next });
  };

  const close = (save: boolean) => {
    if (!save) {
      skip.current = true;
      setDraft(latex);
    }
    setOpen(false);
  };

  return (
    <NodeViewWrapper
      as="span"
      className={display ? 'doc-math doc-math--block' : 'doc-math'}
      data-math=""
      contentEditable={false}
    >
      {open && editor.isEditable ? (
        <span className="doc-math__edit">
          <input
            className="doc-math__input"
            aria-label={uiText("Equation")}
            value={draft}
            spellCheck={false}
            autoFocus
            onChange={(e) => setDraft(e.target.value)}
            onMouseDown={(e) => e.stopPropagation()}
            onKeyDown={(e) => {
              e.stopPropagation();
              if (e.key === 'Enter') {
                e.preventDefault();
                commit();
                close(true);
              } else if (e.key === 'Escape') {
                e.preventDefault();
                close(false);
              }
            }}
            onBlur={() => {
              if (skip.current) {
                skip.current = false;
                return;
              }
              commit();
              setOpen(false);
            }}
          />
          {html ? <span className="doc-math__preview" dangerouslySetInnerHTML={{ __html: html }} /> : null}
        </span>
      ) : html ? (
        <span
          dangerouslySetInnerHTML={{ __html: html }}
          onMouseDown={(e) => {
            if (!editor.isEditable) return;
            e.preventDefault();
            const pos = getPos();
            if (typeof pos === 'number') editor.commands.setNodeSelection(pos);
            setDraft(latex);
            setOpen(true);
          }}
        />
      ) : (
        <span
          className="doc-math__empty"
          onMouseDown={(e) => {
            if (!editor.isEditable) return;
            e.preventDefault();
            setDraft(latex);
            setOpen(true);
          }}
        >
          <UiText s="Equation" />
        </span>
      )}
    </NodeViewWrapper>
  );
}
