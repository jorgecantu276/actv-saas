'use client';

import { useEffect, useRef, useId, useState, type ReactNode } from 'react';
import { X, ShieldAlert, type LucideIcon } from 'lucide-react';

export default function OperationsDialog({ label, subtitle, icon: Icon, closeLabel, busy, wide, error, onDismiss, children }: {
  label: string;
  subtitle?: ReactNode;
  icon?: LucideIcon;
  closeLabel?: string;
  busy?: boolean;
  wide?: boolean;
  error?: string;
  onDismiss: () => void;
  children: ReactNode;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const headingId = useId();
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

  return <dialog ref={dialog} data-actv-december data-actv-motion data-actv-window data-actv-task-window data-console-dialog data-console-modal
    aria-labelledby={headingId} aria-busy={busy} className={wide ? 'no-print' : 'no-print max-w-sm'}
    onCancel={event => { event.preventDefault(); if (!busy) onDismiss(); }}>
    <header data-console-dialog-heading>
      <div data-console-dialog-title>
        {Icon && <Icon size={23} aria-hidden="true" />}
        <div><h2 id={headingId}>{label}</h2>{subtitle && <p>{subtitle}</p>}</div>
      </div>
      <button data-actv-command="secondary" data-console-dialog-close type="button" disabled={busy} aria-label={closeLabel ?? 'Cerrar'} onClick={onDismiss}><X size={18} aria-hidden="true" /> Cerrar</button>
    </header>
    <div data-console-dialog-body>
      {error && <p role="alert" className="mb-3 actv-feedback">{error}</p>}
      {children}
    </div>
  </dialog>;
}

/** Keep irreversible actions in an explicit, cancellable task window. */
export function OperationsConfirm({ label, description, action, onDismiss, onConfirm }: {
  label: string;
  description: string;
  action: string;
  onDismiss: () => void;
  onConfirm: () => Promise<void>;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const confirming = useRef(false);
  async function confirm() {
    if (confirming.current) return;
    confirming.current = true;
    setBusy(true);
    setError('');
    try {
      await onConfirm();
      onDismiss();
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : 'No se pudo completar la operación.');
    } finally {
      confirming.current = false;
      setBusy(false);
    }
  }
  return <OperationsDialog label={label} icon={ShieldAlert} busy={busy} error={error} onDismiss={onDismiss}>
    <p>{description}</p>
    <div data-console-dialog-actions className="mt-5">
      <button data-actv-command="secondary" type="button" disabled={busy} onClick={onDismiss}>Cancelar</button>
      <button data-actv-command="confirm-danger" type="button" disabled={busy} onClick={() => void confirm()}>{busy ? 'Procesando…' : action}</button>
    </div>
  </OperationsDialog>;
}
