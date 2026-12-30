import type { Metadata } from 'next';
import '@/app/globals.css';
import { PhoneScanner } from './PhoneScanner';

// The token is a key: keep the page out of search engines and referrers.
export const metadata: Metadata = {
  title: 'Counter scanner',
  robots: { index: false, follow: false },
  referrer: 'no-referrer',
};

/** A phone as a shop counter's barcode scanner (Aicser Apps). */
export default function Page() {
  return <PhoneScanner />;
}
