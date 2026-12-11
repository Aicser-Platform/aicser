import { describe, expect, it } from 'vitest';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { COUNTRIES, joinPhone, splitPhone } from './countries';

describe('phone numbers', () => {
  it('stores the country code and the number, without a local leading 0', () => {
    expect(joinPhone('KH', '012 345 678')).toBe('+855 12 345 678');
    expect(joinPhone('TH', '0812345678')).toBe('+66 812345678');
    expect(joinPhone('KH', '')).toBe('');
    expect(joinPhone('KH', '0')).toBe('');
  });

  it('reads a stored number back as its country and the rest', () => {
    expect(splitPhone('+855 12 345 678', 'US')).toEqual({ country: 'KH', national: '12 345 678' });
    expect(splitPhone('+85512345678', 'US')).toEqual({ country: 'KH', national: '12345678' });
    expect(splitPhone('+1684 7331234', 'KH')).toEqual({ country: 'AS', national: '7331234' });
  });

  it('keeps a number typed before country codes as it is', () => {
    expect(splitPhone('02948434', 'KH')).toEqual({ country: 'KH', national: '02948434' });
    expect(splitPhone('', 'KH')).toEqual({ country: 'KH', national: '' });
  });

  it('gives a shared code to its main country, unless another one was picked', () => {
    expect(splitPhone('+1 2015550123', 'KH').country).toBe('US');
    expect(splitPhone('+1 4165550123', 'KH', 'CA').country).toBe('CA');
    expect(splitPhone('+44 7400123456', 'KH').country).toBe('GB');
  });

  it('knows every country once, each with a flag-icons picture', () => {
    const codes = COUNTRIES.map((c) => c.code);
    expect(new Set(codes).size).toBe(codes.length);
    const flags = join(process.cwd(), 'node_modules/flag-icons/flags/4x3');
    expect(codes.filter((c) => !existsSync(join(flags, `${c.toLowerCase()}.svg`)))).toEqual([]);
    expect(COUNTRIES.every((c) => /^\d{1,4}$/.test(c.dial))).toBe(true);
  });
});
