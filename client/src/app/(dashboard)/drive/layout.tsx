import type { ReactNode } from 'react';
import { OfficeShell } from '@/components/office/OfficeShell';

/** The Drive is on Aicser UI, like Docs and Slides. */
export default function DriveLayout({ children }: Readonly<{ children: ReactNode }>) {
  return <OfficeShell>{children}</OfficeShell>;
}
