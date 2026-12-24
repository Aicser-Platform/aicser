'use client';

import { useTranslations } from 'next-intl';

/** "Start from": one template gallery for Docs, Slides and Sheets — groups by heading (General last), compact cards. */
export interface GalleryTemplate {
  key: string;
  name: string;
  description: string;
  group?: string;
}

/** Message key for a template group heading: "Business documents" → "group_business_documents". */
const groupKey = (group: string) => `group_${group.toLowerCase().replace(/\W+/g, '_').replace(/^_+|_+$/g, '')}`;

export function TemplateGallery<T extends GalleryTemplate>({ templates, onPick, disabled, label, startFrom }: Readonly<{
  templates: T[];
  onPick: (template: T) => void;
  disabled?: boolean;
  label?: string;
  /** The heading of templates that have no group. */
  startFrom?: string;
}>) {
  const t = useTranslations('office_templates');
  if (!templates.length) return null;
  // Templates come from the client and the server; a template without a message falls back to its own text.
  const text = (key: string, fallback: string) => (t.has(key as never) ? t(key as never) : fallback);
  const groups = [...new Set(templates.map((tpl) => tpl.group ?? ''))].sort((a, b) => (a === 'General' ? 1 : 0) - (b === 'General' ? 1 : 0));
  return (
    <section aria-label={label ?? t('start_from_template')}>
      {groups.map((group) => (
        <div key={group || 'all'} className="mb-4">
          <h2 className="mb-2 text-sm font-medium text-muted-foreground">
            {group ? text(groupKey(group), group) : (startFrom ?? t('start_from'))}
          </h2>
          <ul className="m-0 grid list-none grid-cols-[repeat(auto-fill,minmax(10rem,1fr))] gap-3 p-0">
            {templates.filter((tpl) => (tpl.group ?? '') === group).map((tpl) => (
              <li key={tpl.key}>
                <button
                  type="button"
                  className="flex h-full w-full flex-col items-start gap-1 rounded-lg border bg-card p-3 text-left hover:border-primary focus-visible:outline-2 focus-visible:outline-primary disabled:opacity-60"
                  disabled={disabled}
                  onClick={() => onPick(tpl)}
                >
                  <span className="text-sm font-medium">{text(`${tpl.key}_name`, tpl.name)}</span>
                  <span className="text-xs text-muted-foreground">{text(`${tpl.key}_desc`, tpl.description)}</span>
                </button>
              </li>
            ))}
          </ul>
        </div>
      ))}
    </section>
  );
}
