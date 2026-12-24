import { describe, it, expect } from 'vitest';
import { formatCurrency, formatDate, formatNumber, toEChartsLocale, toIntlLocale } from '../localeFormat';

describe('localeFormat', () => {
  it('maps app locales to Intl and ECharts locales', () => {
    expect(toIntlLocale('en')).toBe('en-US');
    expect(toIntlLocale('id')).toBe('id-ID');
    expect(toEChartsLocale('en')).toBe('EN');
    expect(toEChartsLocale('id')).toBe('ID');
  });

  it('formats numbers for en and id', () => {
    expect(formatNumber(1234.56, { minimumFractionDigits: 2, maximumFractionDigits: 2 }, 'en')).toBe('1,234.56');
    expect(formatNumber(1234.56, { minimumFractionDigits: 2, maximumFractionDigits: 2 }, 'id')).toBe('1.234,56');
  });

  it('formats currency with Rp in id and $ in en', () => {
    const en = formatCurrency(1234.56, undefined, undefined, 'en');
    const id = formatCurrency(1234.56, undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 }, 'id');
    expect(en).toContain('$');
    expect(en).toContain('1,234.56');
    expect(id).toMatch(/Rp/);
    expect(id).toContain('1.234,56');
  });

  it('formats dates with Indonesian month names in id', () => {
    const d = new Date('2026-08-17T00:00:00Z');
    const idDate = formatDate(d, { year: 'numeric', month: 'long', day: 'numeric', timeZone: 'UTC' }, 'id');
    const enDate = formatDate(d, { year: 'numeric', month: 'long', day: 'numeric', timeZone: 'UTC' }, 'en');
    expect(idDate).toContain('Agustus');
    expect(enDate).toContain('August');
  });
});
