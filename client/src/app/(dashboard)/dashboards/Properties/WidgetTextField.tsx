'use client';

import React, { useEffect, useState } from 'react';
import { Input } from '@/components/aicser-ui/input';
import { PpLabel } from './PpLabel';

/** One line of the card's text (description, source). Saved when the field is left or on Enter. */
export function WidgetTextField({
  label,
  placeholder,
  value,
  onSave,
}: {
  label: string;
  placeholder: string;
  value: string;
  onSave: (value: string | undefined) => void;
}) {
  const [draft, setDraft] = useState(value);
  useEffect(() => setDraft(value), [value]);
  const save = () => {
    const next = draft.trim();
    if (next !== value) onSave(next || undefined);
  };
  return (
    <div>
      <PpLabel>{label}</PpLabel>
      <Input
        className="h-7"
        value={draft}
        maxLength={300}
        aria-label={label}
        placeholder={placeholder}
        onChange={(e) => setDraft(e.target.value)}
        onBlur={save}
        onKeyDown={(e) => {
          if (e.key === 'Enter') save();
        }}
      />
    </div>
  );
}
