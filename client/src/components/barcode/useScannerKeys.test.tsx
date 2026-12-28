// @vitest-environment jsdom
import { fireEvent, render } from '@testing-library/react';
import { useState } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { useScannerKeys } from './useScannerKeys';

let now = 0;
/** Presses each key ``gap`` ms after the one before, typing into a box as a browser does. */
function type(el: HTMLElement, text: string, gap: number) {
  for (const key of [...text, 'Enter']) {
    now += gap;
    const e = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true });
    Object.defineProperty(e, 'timeStamp', { value: now });
    fireEvent(el, e);
    if (el instanceof HTMLInputElement && key.length === 1) fireEvent.change(el, { target: { value: el.value + key } });
  }
}

function Counter({ onCode, listens = true }: { onCode: (code: string) => void; listens?: boolean }) {
  const [quantity, setQuantity] = useState('2');
  useScannerKeys(onCode, () => listens);
  return <input aria-label="quantity" value={quantity} onChange={(e) => setQuantity(e.target.value)} />;
}

describe('a scanner that types', () => {
  afterEach(() => {
    now += 5000;
  });

  it('is heard anywhere, and a quantity it typed into is put back', () => {
    const onCode = vi.fn();
    const { getByLabelText } = render(<Counter onCode={onCode} />);
    const box = getByLabelText('quantity') as HTMLInputElement;
    type(box, '4006381333931', 10);
    expect(onCode).toHaveBeenLastCalledWith('4006381333931');
    expect(box.value).toBe('2');
    type(document.body, 'TEE-1', 10);
    expect(onCode).toHaveBeenLastCalledWith('TEE-1');
  });

  it('leaves a person typing alone', () => {
    const onCode = vi.fn();
    const { getByLabelText } = render(<Counter onCode={onCode} />);
    type(getByLabelText('quantity'), '15000', 150);
    expect(onCode).not.toHaveBeenCalled();
    expect((getByLabelText('quantity') as HTMLInputElement).value).toBe('215000');
  });

  it('leaves what is scanned into another box there', () => {
    const onCode = vi.fn();
    const { getByLabelText } = render(<Counter onCode={onCode} listens={false} />);
    type(getByLabelText('quantity'), '12345', 10);
    expect(onCode).not.toHaveBeenCalled();
    expect((getByLabelText('quantity') as HTMLInputElement).value).toBe('212345');
  });
});
