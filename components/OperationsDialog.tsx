'use client';

import { useEffect, useRef, type ReactNode } from 'react';

export default function OperationsDialog({ label, busy, wide, error, onDismiss, children }: {
  label: string;
  busy?: boolean;
  wide?: boolean;
  error?: string;
  onDismiss: () => void;
  children: ReactNode;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const element = dialog.current;
    if (!element) return;
    const opener = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    element.showModal();
    return () => {
      if (element.open) element.close();
      if (opener?.isConnected) {
        opener.focus({ preventScroll: true });
        requestAnimationFrame(() => { if (!element.open) opener.focus({ preventScroll: true }); });
      }
    };
  }, []);

  return <dialog ref={dialog} data-actv-december data-actv-motion data-actv-window data-actv-task-window
    aria-label={label} aria-busy={busy} className={wide ? 'no-print' : 'no-print max-w-sm'}
    onCancel={event => { event.preventDefault(); if (!busy) onDismiss(); }}>
    {error && <p role="alert" className="mb-3 rounded-lg bg-red-50 px-3 py-2 text-sm text-red-800">{error}</p>}
    {children}
  </dialog>;
}
