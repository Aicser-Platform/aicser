/** A phone number in a narrow place: the country shows as its flag so the number has room, and the number is focused. */
import React from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';

vi.mock('next-intl', () => ({ useLocale: () => 'en' }));

import { PhoneInput } from './phone-input';

afterEach(cleanup);

describe('PhoneInput', () => {
  it('shows the country code beside the number', () => {
    render(<PhoneInput value="+855 12345678" onChange={() => {}} aria-label="Phone" />);
    expect(screen.getByText('+855')).toBeTruthy();
    expect((screen.getByLabelText('Phone') as HTMLInputElement).value).toBe('12345678');
  });

  it('in a table cell shows only the flag, focuses the number, and keeps the country when typing', () => {
    const onChange = vi.fn();
    render(<PhoneInput value="+855 12345678" onChange={onChange} aria-label="Phone" compact autoFocus />);
    expect(screen.queryByText('+855')).toBeNull();
    const number = screen.getByLabelText('Phone') as HTMLInputElement;
    expect(document.activeElement).toBe(number);
    fireEvent.change(number, { target: { value: '12345679' } });
    expect(onChange).toHaveBeenLastCalledWith('+855 12345679');
  });
});
