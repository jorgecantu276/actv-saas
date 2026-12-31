'use client';

import { useRef, useState } from 'react';
import { supabase } from '@/shared/supabase/client';

type Application = {
  id: string;
  name: string;
  email: string | null;
  submitted_at: string;
  own: boolean;
};

const pageSize = 10;

export function OrganizerApplications() {
  const [requests, setRequests] = useState<Application[]>([]);
  const [offset, setOffset] = useState(0);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [confirm, setConfirm] = useState<{ id: string; approve: boolean }>();
  const inFlight = useRef(false);

  async function refresh(start: number, decision?: { request: Application; approve: boolean }) {
    if (inFlight.current) return;
    inFlight.current = true;
    setBusy(true);
    setConfirm(undefined);
    setRequests([]);
    setMessage('');
    try {
      if (decision) {
        const { request, approve } = decision;
        const result = await supabase.rpc('actv_review_organizer', {
          p_request: request.id, p_email: request.email ?? '', p_approve: approve,
        });
        if (result.error) throw result.error;
        setMessage(approve ? 'Se aprobó el acceso de organizador.' : 'Se rechazó la solicitud.');
      }
      const { data, error } = await supabase.rpc('actv_organizer_applications', { p_offset: start });
      if (error || !Array.isArray(data)) throw error;
      setRequests(data as Application[]);
      setOffset(start);
    } catch {
      setMessage('No se pudo verificar el estado. Actualiza la lista antes de tomar otra decisión.');
    } finally {
      setBusy(false);
      inFlight.current = false;
    }
  }

  return <details className="mb-5 border-b border-slate-200 pb-3"
    onToggle={event => {
      if (event.currentTarget.open) void refresh(0);
      else { setRequests([]); setConfirm(undefined); }
    }}>
    <summary className="cursor-pointer text-sm font-bold">Solicitudes de organizadores</summary>
    <p className="my-2 text-sm">Verifica la identidad y el correo. Aprobar crea una organización con permisos para gestionar cobros, sin acceso al personal del PDV.</p>
    <p role="status" className="text-sm">{busy ? 'Consultando…' : message}</p>
    {!busy && !requests.length && !message && <p>Sin solicitudes pendientes.</p>}
    {requests.slice(0, pageSize).map(request => (
      <section key={request.id} className="flex flex-wrap items-center gap-3 border-b border-slate-200 py-3 text-sm">
        <div className="mr-auto min-w-0 break-words">
          <strong>{request.name}</strong>
          <p>{request.email ?? 'Correo sin verificar'}</p>
          <time dateTime={request.submitted_at}>{new Date(request.submitted_at).toLocaleDateString('es-MX')}</time>
        </div>
        {request.own ? <p>Otro administrador debe revisar tu solicitud.</p>
          : confirm?.id === request.id ? <>
            <button data-actv-command="primary" type="button" onClick={() => void refresh(0, { request, approve: confirm.approve })}>
              {confirm.approve ? 'Confirmar aprobación' : 'Confirmar rechazo'}</button>
            <button data-actv-command="text" type="button" onClick={() => setConfirm(undefined)}>Volver</button>
          </> : <>
            <button data-actv-command="secondary" type="button" disabled={!request.email}
              onClick={() => setConfirm({ id: request.id, approve: true })}>Aprobar</button>
            <button data-actv-command="text" type="button"
              onClick={() => setConfirm({ id: request.id, approve: false })}>Rechazar</button>
          </>}
      </section>
    ))}
    <div className="mt-2 flex flex-wrap gap-2">
      <button type="button" data-actv-command="text" disabled={busy} onClick={() => void refresh(0)}>Actualizar solicitudes</button>
      {offset > 0 && <button type="button" data-actv-command="secondary" disabled={busy}
        onClick={() => void refresh(offset - pageSize)}>Anteriores</button>}
      {requests.length > pageSize && <button type="button" data-actv-command="secondary" disabled={busy}
        onClick={() => void refresh(offset + pageSize)}>Siguientes</button>}
    </div>
  </details>;
}
