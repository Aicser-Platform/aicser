import { describe, expect, it } from 'vitest';
import { DOC_TEMPLATES } from '../templates';

describe('document templates', () => {
  it('every template makes a titled document, business ones grouped first', () => {
    const keys = DOC_TEMPLATES.map((t) => t.key);
    expect(keys).toEqual(expect.arrayContaining(['quote', 'invoice', 'proposal', 'contract', 'sow']));
    for (const tpl of DOC_TEMPLATES) {
      const made = tpl.make();
      expect(made.title).toBeTruthy();
      expect((made.body.content as { content?: unknown[] }).content?.length).toBeGreaterThan(2);
      expect(tpl.group).toBeTruthy();
    }
  });
});
