'use client';

import { useEffect, useState, type FormEvent } from 'react';
import { supabase } from '@/shared/supabase/client';
import Link from '@/shared/ui/RouteLink';

type Row = { id: string; email: string; race_name: string; purchase_date: string; amount_minor: number; provider: string };
const money = new Intl.NumberFormat('es-MX', { style: 'currency', currency: 'MXN' });
export function GuestRecoveryDesk() {
  const [rows, setRows] = useState<Row[]>([]);
  const [offset, setOffset] = useState(0);
  const [refresh, setRefresh] = useState(0);
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    const abort = new AbortController();
    void supabase.rpc('actv_guest_recovery_inbox', { p_offset: offset }).abortSignal(abort.signal).then(({ data, error }) => {
      if (abort.signal.aborted) return;
      if (error || !Array.isArray(data)) { setRows([]); setMessage('No pudimos consultar la bandeja.'); }
      else setRows(data as Row[]);
    });
    return () => abort.abort();
  }, [offset, refresh]);
  async function close(event: FormEvent<HTMLFormElement>, id: string) {
    event.preventDefault();
    if (busy) return;
    setBusy(true); setMessage('');
    try {
      const { error } = await supabase.rpc('actv_complete_guest_recovery', {
        p_request: id, p_reason: String(new FormData(event.currentTarget).get('reason')),
      });
      if (error) throw error;
      setMessage('Revisión registrada.');
      setOffset(0); setRefresh(x => x + 1);
    } catch { setMessage('No pudimos registrar el cierre. Vuelve a consultar.'); }
    finally { setBusy(false); }
  }
  return <details className="rounded-xl border border-slate-200 p-4">
    <summary className="font-semibold">Solicitudes para recuperar pedidos</summary>
    <p className="text-sm text-slate-600 my-2">Comprueba el recibo o la compra original antes de usar la recuperación de titularidad del pedido. Recibir una solicitud no acredita la identidad del comprador.</p>
    <Link href="/pdv/finanzas" className="underline text-sm">Buscar un pedido en Finanzas</Link>
    <button type="button" className="underline text-sm ml-4" onClick={() => setRefresh(x => x + 1)}>Actualizar</button>
    {message && <p role="status">{message}</p>}
    {!rows.length && <p className="text-sm">No hay solicitudes pendientes en esta página.</p>}
    <ul className="space-y-3 my-3">{rows.slice(0,20).map(row => <li key={row.id} className="border-t pt-3">
      <strong>{row.race_name}</strong><p className="text-sm">{row.email} · {row.purchase_date} · {money.format(row.amount_minor / 100)} · {row.provider}</p>
      <form className="space-y-2" onSubmit={event => void close(event, row.id)}>
        <label className="block">Resultado de la revisión<textarea className="actv-control w-full" name="reason" minLength={15} maxLength={500} required /></label>
        <button type="submit" disabled={busy} className="underline">Registrar cierre de solicitud</button>
      </form>
    </li>)}</ul>
    {offset > 0 && <button className="underline mr-3" type="button" onClick={() => setOffset(n => Math.max(0,n-20))}>Anterior</button>}
    {rows.length>20 && <button className="underline" type="button" onClick={() => setOffset(n=>n+20)}>Siguiente</button>}
  </details>;
}
