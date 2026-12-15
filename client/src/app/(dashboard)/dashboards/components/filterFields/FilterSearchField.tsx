'use client';

import React, { useEffect, useRef } from 'react';
import { X } from 'lucide-react';
import { Input } from '@/components/aicser-ui/input';
import { FilterControlShell } from '../FilterControlShell';
import { useUiText } from '@/lib/i18n/uiText';

type Props = {
  label: string;
  placeholder?: string;
  value: string;
  onChange: (value: string) => void;
  onCommit: (value: string) => void;
  disabled?: boolean;
  debounceMs?: number;
  minLength?: number;
};

export function FilterSearchField({
  label,
  placeholder,
  value,
  onChange,
  onCommit,
  disabled = false,
  debounceMs = 350,
  minLength = 2,
}: Props) {
  const uiText = useUiText();
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    return () => {
      if (timerRef.current) clearTimeout(timerRef.current);
    };
  }, []);

  const scheduleCommit = (raw: string) => {
    if (timerRef.current) clearTimeout(timerRef.current);
    timerRef.current = setTimeout(() => {
      const trimmed = raw.trim();
      if (trimmed.length === 0 || trimmed.length >= minLength) {
        onCommit(raw);
      }
    }, debounceMs);
  };

  return (
    <FilterControlShell label={label}>
      <div className="relative">
        <Input
          disabled={disabled}
          placeholder={placeholder}
          className="h-7 w-full pr-8"
          aria-label={label}
          value={value}
          onChange={(e) => {
            const raw = e.target.value;
            onChange(raw);
            scheduleCommit(raw);
          }}
          onBlur={() => onCommit(value)}
        />
        {value ? (
          <button
            type="button"
            className="absolute top-1/2 right-1.5 -translate-y-1/2 text-muted-foreground hover:text-foreground"
            aria-label={uiText("Clear")}
            disabled={disabled}
            onClick={() => {
              onChange('');
              scheduleCommit('');
            }}
          >
            <X className="size-3.5" />
          </button>
        ) : null}
      </div>
    </FilterControlShell>
  );
}
