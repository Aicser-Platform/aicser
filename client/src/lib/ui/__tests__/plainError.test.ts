import { afterEach, describe, expect, it } from 'vitest';
import { ApiError } from '@/utils/api';
import { isPlain, plainError } from '../plainError';

describe('plain words for failures', () => {
  afterEach(() => { document.documentElement.lang = 'en'; });

  it("keeps the server's own sentence and hides anything that reads like a system", () => {
    expect(plainError(new ApiError(403, 'Only owners can change billing.'))).toBe('Only owners can change billing.');
    expect(plainError(new ApiError(422, [{ loc: ['body', 'title'], msg: 'String should have at least 1 character' }])))
      .toBe("Some details aren't right. Check them and try again.");
    expect(plainError(new ApiError(500, 'psycopg.errors.UndefinedColumn: column x does not exist')))
      .toBe('Something went wrong on our side. Try again in a moment.');
    expect(plainError(new TypeError('Failed to fetch'))).toBe("Can't reach Aicser. Check the connection and try again.");
    expect(plainError(new Error("Cannot read properties of undefined (reading 'id')"))).toBe("That didn't work. Try again.");
    expect(plainError(new ApiError(404, undefined))).toBe("This isn't there any more.");
  });

  it('speaks the page language and lets a caller word its own fallback', () => {
    document.documentElement.lang = 'km';
    expect(plainError(new ApiError(0, undefined))).toBe('មិនអាចភ្ជាប់ទៅ Aicser បានទេ។ ពិនិត្យការតភ្ជាប់ ហើយសាកម្តងទៀត។');
    expect(plainError(new Error('{"detail":"x"}'), 'Not saved.')).toBe('Not saved.');
    expect(isPlain('Request failed (500)')).toBe(false);
  });
});
