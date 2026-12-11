'use client';

import React, { useEffect, useRef, useState } from 'react';
import { useTranslations } from 'next-intl';
import { Button } from '@/components/aicser-ui/button';
import { Checkbox } from '@/components/aicser-ui/checkbox';
import { Input } from '@/components/aicser-ui/input';
import { NativeSelect, NativeSelectOption } from '@/components/aicser-ui/native-select';
import { Progress } from '@/components/aicser-ui/progress';
import { Slider } from '@/components/aicser-ui/slider';
import { Textarea } from '@/components/aicser-ui/textarea';

/** A control a Python cell made (ipywidgets), as aicser_helpers.py describes it. */
export type Control = {
  /** The displayed control this is, or is part of. */
  root?: string;
  id: string;
  kind: 'slider' | 'number' | 'text' | 'textarea' | 'checkbox' | 'select' | 'multiselect' | 'date' | 'button' | 'label' | 'progress' | 'row' | 'column' | 'none';
  label: string;
  disabled: boolean;
  value?: unknown;
  min?: number | null;
  max?: number | null;
  step?: number | null;
  placeholder?: string;
  options?: string[];
  children?: Control[];
};

/** A control (or the parts of a box) with one control's value changed. */
export function withValue(control: Control, id: string, value: unknown): Control {
  if (control.id === id) return { ...control, value };
  return control.children ? { ...control, children: control.children.map((c) => withValue(c, id, value)) } : control;
}

type Change = (id: string, value: unknown) => void;

/** The controls a cell shows. Moving one runs its Python and refreshes the output under it. */
export function CellControls({ controls, disabled, onChange }: { controls: Control[]; disabled: boolean; onChange: Change }) {
  return (
    <div className="flex flex-col gap-3 px-3 pt-3">
      {controls.map((c) => <OneControl key={c.id} control={c} disabled={disabled} onChange={onChange} />)}
    </div>
  );
}

function OneControl({ control: c, disabled, onChange }: { control: Control; disabled: boolean; onChange: Change }) {
  const [value, setValue] = useState(c.value);
  const timer = useRef<number | undefined>(undefined);
  useEffect(() => setValue(c.value), [c.value]);
  useEffect(() => () => window.clearTimeout(timer.current), []);
  const off = disabled || c.disabled;

  if (c.kind === 'none') return null;
  if (c.kind === 'row' || c.kind === 'column') {
    return (
      <div className={c.kind === 'row' ? 'flex flex-wrap items-end gap-4' : 'flex flex-col gap-3'}>
        {(c.children ?? []).map((x) => <OneControl key={x.id} control={x} disabled={disabled} onChange={onChange} />)}
      </div>
    );
  }
  if (c.kind === 'button') return <div><Button size="sm" variant="outline" disabled={off} onClick={() => onChange(c.id, null)}>{c.label}</Button></div>;
  if (c.kind === 'label') return <span className="text-sm">{String(c.value ?? '')}</span>;

  const now = (next: unknown) => {
    setValue(next);
    onChange(c.id, next);
  };
  /** Dragging and typing settle before Python runs again. */
  const soon = (next: unknown) => {
    setValue(next);
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => onChange(c.id, next), 200);
  };
  const common = { disabled: off, 'aria-label': c.label };
  const number = Number(value ?? 0);
  if (c.kind === 'checkbox') {
    return (
      <label className="flex w-fit items-center gap-2 text-sm">
        <Checkbox checked={Boolean(value)} disabled={off} onCheckedChange={(on) => now(on === true)} />
        {c.label}
      </label>
    );
  }
  const field = {
    slider: (
      <div className="flex items-center gap-3">
        <Slider className="w-56" value={[number]} min={c.min ?? 0} max={c.max ?? 100} step={c.step || 1} disabled={off} thumbLabel={c.label} onValueChange={([v]) => soon(v)} />
        <span className="min-w-10 text-sm tabular-nums">{Number(number.toPrecision(8))}</span>
      </div>
    ),
    progress: <Progress className="w-56" value={((number - (c.min ?? 0)) / ((c.max ?? 100) - (c.min ?? 0) || 1)) * 100} aria-label={c.label} />,
    number: <Input className="w-32" type="number" value={String(value ?? '')} min={c.min ?? undefined} max={c.max ?? undefined} step={c.step ?? 'any'} {...common} onChange={(e) => (e.target.value === '' ? setValue('') : soon(Number(e.target.value)))} />,
    text: <Input className="w-64" value={String(value ?? '')} placeholder={c.placeholder} {...common} onChange={(e) => soon(e.target.value)} />,
    textarea: <Textarea className="w-full max-w-lg" rows={3} value={String(value ?? '')} placeholder={c.placeholder} {...common} onChange={(e) => soon(e.target.value)} />,
    date: <Input className="w-44" type="date" value={String(value ?? '')} {...common} onChange={(e) => now(e.target.value || null)} />,
    select: (
      <NativeSelect className="w-fit min-w-40" value={value == null ? '' : String(value)} {...common} onChange={(e) => now(Number(e.target.value))}>
        {(c.options ?? []).map((o, i) => <NativeSelectOption key={i} value={String(i)}>{o}</NativeSelectOption>)}
      </NativeSelect>
    ),
    multiselect: (
      <div className="flex flex-wrap gap-x-4 gap-y-1">
        {(c.options ?? []).map((o, i) => {
          const picked = Array.isArray(value) ? (value as number[]) : [];
          return (
            <label key={i} className="flex items-center gap-2 text-sm">
              <Checkbox checked={picked.includes(i)} disabled={off} onCheckedChange={(on) => now(on === true ? [...picked, i].sort((a, b) => a - b) : picked.filter((x) => x !== i))} />
              {o}
            </label>
          );
        })}
      </div>
    ),
  }[c.kind];
  return (
    <div className="flex flex-col gap-1">
      {c.label ? <span className="text-xs text-muted-foreground">{c.label}</span> : null}
      {field}
    </div>
  );
}

/** A running cell's input(): what it asks, and where to answer. */
export function CellInput({ prompt, onAnswer }: { prompt: string; onAnswer: (text: string) => void }) {
  const t = useTranslations('notebooks');
  const [text, setText] = useState('');
  return (
    <form
      className="flex flex-wrap items-center gap-2 p-3"
      onSubmit={(e) => {
        e.preventDefault();
        onAnswer(text);
      }}
    >
      {prompt.trim() ? <span className="text-sm">{prompt}</span> : null}
      <Input autoFocus className="w-64" value={text} onChange={(e) => setText(e.target.value)} aria-label={prompt.trim() || t('input_answer')} />
      <Button type="submit" size="sm">{t('input_send')}</Button>
    </form>
  );
}
