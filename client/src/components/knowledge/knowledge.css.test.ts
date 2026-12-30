import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const css = readFileSync(join(__dirname, 'knowledge.css'), 'utf8');

describe('knowledge layout', () => {
  it('hides the library picker on wide screens over the picker button\'s own `.aicser-ui .flex`', () => {
    // Two classes, like `.aicser-ui .flex`, and later in the cascade: the picker stays hidden beside the list, so the
    // documents keep the wide column instead of falling under the list.
    expect(css).toMatch(/\.kb-layout \.kb-library-select \{\s*display: none;/);
    expect(css).not.toMatch(/^\.kb-library-select \{/m);
  });

  it('shows the picker instead of the list on narrow screens', () => {
    const narrow = css.slice(css.indexOf('@media (max-width: 768px)'));
    expect(narrow).toMatch(/\.kb-layout \.kb-library-list \{\s*display: none;/);
    expect(narrow).toMatch(/\.kb-layout \.kb-library-select \{\s*display: flex;/);
  });
});
