'use client';

import * as React from 'react';
import { Button } from '@/components/aicser-ui/button';

/** Pick files from the device (replaces AntD Upload's button): calls onFiles with what was chosen. */
function FileButton({ onFiles, accept, multiple, children, ...props }:
  Omit<React.ComponentProps<typeof Button>, 'onClick'> & { onFiles: (files: File[]) => void; accept?: string; multiple?: boolean }) {
  const ref = React.useRef<HTMLInputElement>(null);
  return (
    <>
      <input ref={ref} type="file" hidden accept={accept} multiple={multiple}
        onChange={(e) => { const f = Array.from(e.target.files ?? []); e.target.value = ''; if (f.length) onFiles(f); }} />
      <Button type="button" {...props} onClick={() => ref.current?.click()}>{children}</Button>
    </>
  );
}

export { FileButton };
