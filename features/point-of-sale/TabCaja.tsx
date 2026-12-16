'use client';


import type { Athlete, RaceEvent } from '@/features/event-operations/staff-types';
import React, { useState, useEffect, useRef } from 'react';
import { supabase } from '@/shared/supabase/client';
import SaleReceipt from './SaleReceipt';
import { loadSaleReceipt, type SaleReceipt as SaleReceiptData } from './sale-receipt';
import { PlusCircle, X, UserPlus, Printer } from 'lucide-react';
import CajaCobros, { formatMoney, type Cart, type StaffOrder } from './CajaCobros';



export default function TabCaja({ event, recargarDatos, userRole, userId }: {
  event: RaceEvent;
  recargarDatos: () => void;
  userRole: string | null;
  userId: string;
}) {

  const [enviando, setEnviando] = useState(false);
  const [atletasSeleccionados, setAtletasSeleccionados] = useState<Athlete[]>([]);


  const [paquetesAtletas, setPaquetesAtletas] = useState<Record<string, 1 | 2>>({});

  const [busquedaAtleta, setBusquedaAtleta] = useState('');
  const [searchResult, setSearchResult] = useState<{ query: string; rows: Athlete[]; error: boolean } | null>(null);
  const [receiptError, setReceiptError] = useState('');
  const [receiptLoading, setReceiptLoading] = useState(false);
  const [showQuickRegister, setShowQuickRegister] = useState(false);
  const [ticketReciente, setTicketReciente] = useState<SaleReceiptData | null>(null);

  const [cobroEnCurso, setCobroEnCurso] = useState(false);
  const [usedCapacity, setUsedCapacity] = useState<number | null>(null);
  const [quickRegistrationError, setQuickRegistrationError] = useState('');
  const quickDialog = useRef<HTMLDialogElement>(null);
  const participantSearch = useRef<HTMLInputElement>(null);

  const [idReimpresion, setIdReimpresion] = useState('');
  const [esRelevo, setEsRelevo] = useState(false);

  const [clubesDB, setClubesDB] = useState<string[]>([]);
  const [receiptReprint, setReceiptReprint] = useState(false);

  const [aceptoTerminos, setAceptoTerminos] = useState(false);

  const [ladaTelefono, setLadaTelefono] = useState('+52');
  const [ladaEmergencia, setLadaEmergencia] = useState('+52');



  const [formQuickAtleta, setFormQuickAtleta] = useState({
    nombre: '', apellido: '', genero: 'Hombre', telefono: '', email: '', talla_playera: '', ciudad: 'Matamoros',
    telefono_emergencia: '', fecha_nacimiento: '', club: ''
  });

  const athleteQuery = busquedaAtleta.trim();
  useEffect(() => {
    if (athleteQuery.length < 2) return;
    const request = new AbortController();
    const timer = setTimeout(() => {
      void supabase.rpc('actv_operations_athletes', {
        p_query: athleteQuery, p_offset: 0, p_limit: 20,
      }).abortSignal(request.signal).then(({ data, error }) => {
        if (request.signal.aborted) return;
        setSearchResult({ query: athleteQuery, rows: error ? [] : data.rows as Athlete[], error: Boolean(error) });
      });
    }, 180);
    return () => { clearTimeout(timer); request.abort(); };
  }, [athleteQuery]);

  useEffect(() => {
    const request = new AbortController();
    void supabase.from('clubes').select('nombre').abortSignal(request.signal).then(({ data }) => {
      if (!request.signal.aborted && data) setClubesDB(data.map(club => club.nombre));
    });
    return () => request.abort();
  }, []);

  useEffect(() => {
    const request = new AbortController();
    void supabase.rpc('actv_availability', { p_event_ids: [event.id] }).abortSignal(request.signal).then(({ data, error }) => {
      if (!request.signal.aborted) {
        const availability = data as { event_id: string; used: number }[] | null;
        setUsedCapacity(error ? null : availability?.find(row => row.event_id === event.id)?.used ?? null);
      }
    });
    return () => request.abort();
  }, [event.id, cobroEnCurso]);

  useEffect(() => {
    if (showQuickRegister && quickDialog.current && !quickDialog.current.open) quickDialog.current.showModal();
  }, [showQuickRegister]);

  const agregarAtletaLista = (atleta: Athlete) => {
    if (!atletasSeleccionados.some(a => a.id === atleta.id)) {
      setAtletasSeleccionados([...atletasSeleccionados, atleta]);
    }
    setBusquedaAtleta('');
    participantSearch.current?.focus();
  };



  const handleReimprimir = async (submission: React.FormEvent) => {
    submission.preventDefault();
    if (!idReimpresion.trim() || receiptLoading) return;
    setReceiptLoading(true);
    setReceiptError('');
    try {
      const receipt = await loadSaleReceipt({ p_event_id: event.id, p_folio: idReimpresion.trim() });
      setReceiptReprint(true);
      setTicketReciente(receipt);
    } catch (error) {
      setReceiptError(error instanceof Error ? error.message : 'Recibo no disponible. Revisa el folio.');
    } finally {
      setReceiptLoading(false);
    }
  };
  const handleSubmitQuickAtleta = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!aceptoTerminos) return;

    setEnviando(true);
    setQuickRegistrationError('');
    const telLimpioInput = formQuickAtleta.telefono.replace(/\D/g, '');
    const telefonoCompletoInput = ladaTelefono + telLimpioInput;
    const { data: duplicate, error: duplicateError } = await supabase.rpc('actv_operations_athlete_duplicate', {
      p_name: formQuickAtleta.nombre.trim(), p_surname: formQuickAtleta.apellido.trim(),
      p_phone_last4: telLimpioInput.slice(-4),
    });
    if (duplicateError || duplicate) {
      setEnviando(false);
      setQuickRegistrationError(duplicateError ? 'No se pudo verificar si el atleta existe. Consulta antes de crear otra ficha.'
        : 'Ya existe una ficha con ese nombre y contacto. Búscala en el directorio antes de crear otra.');
      return;
    }

    const datos: Record<keyof typeof formQuickAtleta, string | null> & { usuario_id?: string | null } = { ...formQuickAtleta };
    if (!datos.email || datos.email.trim() === '') datos.email = null;
    if (!datos.fecha_nacimiento || datos.fecha_nacimiento.trim() === '') datos.fecha_nacimiento = null;
    if (!datos.club || datos.club.trim() === '') datos.club = null;

    const emerLimpio = formQuickAtleta.telefono_emergencia.replace(/\D/g, '');

    datos.telefono = telefonoCompletoInput;
    datos.telefono_emergencia = `${ladaEmergencia}${emerLimpio}`;
    datos.usuario_id = userId;

    const { data, error } = await supabase.from('atletas').insert([datos]).select();
    if (error) {
      setQuickRegistrationError('No se pudo registrar al atleta. ' + error.message);
    } else if (data) {
      agregarAtletaLista(data[0]);
      quickDialog.current?.close();
      setAceptoTerminos(false);
      setFormQuickAtleta({ nombre: '', apellido: '', genero: 'Hombre', telefono: '', email: '', talla_playera: '', ciudad: 'Matamoros', telefono_emergencia: '', fecha_nacimiento: '', club: '' });
      setPaquetesAtletas({});
      if (recargarDatos) recargarDatos();
    }
    setEnviando(false);
  };

  const paquete = (athleteId: string, index: number): 1 | 2 =>
    paquetesAtletas[athleteId] ?? (esRelevo && index > 0 && event.precio_2 ? 2 : 1);
  const remainingCapacity = event.cupo_maximo != null && usedCapacity !== null ? Math.max(0, Number(event.cupo_maximo) - usedCapacity) : null;
  const soldOut = remainingCapacity === 0;
  const carrito: Cart | null = atletasSeleccionados.length ? {
    eventId: event.id,
    relay: esRelevo && atletasSeleccionados.length > 1,
    items: atletasSeleccionados.map((athlete, index) => ({
      athlete_id: athlete.id,
      package: paquete(athlete.id, index),
    })),
  } : null;
  const totalEstimado = carrito?.items.reduce((total, item) =>
    total + Math.round(Number(item.package === 2 ? event.precio_2 : event.precio_1) * 100),
  0) ?? 0;
  const mostrarRecibo = async (order: StaffOrder) => {
    if (order.state !== 'issued') return;
    const receipt = await loadSaleReceipt({ p_order_id: order.order_id });
    setReceiptReprint(false);
    setTicketReciente(receipt);
    setAtletasSeleccionados([]);

    setPaquetesAtletas({});
    setEsRelevo(false);
    if (recargarDatos) recargarDatos();
  };

  return (
    <section className="actv-reveal rounded-xl border border-[var(--actv-rule)] bg-white p-4 sm:p-6" aria-labelledby="sale-title">
      <div className="mb-5 flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 id="sale-title" className="text-xl font-bold text-slate-900">Punto de venta</h2>
          <p className="mt-1 text-sm text-slate-600">{event.nombre_carrera}{userRole ? ' · ' + userRole : ''}{remainingCapacity !== null && ' · ' + remainingCapacity + ' lugares disponibles'}</p>
          {soldOut && <p className="mt-2 text-sm font-semibold text-amber-900">Cupo agotado. Consulta órdenes existentes y recibos sin iniciar otra venta.</p>}
        </div>
        <details className="rounded-lg border border-slate-200 px-3 py-2">
          <summary className="cursor-pointer text-sm font-semibold text-slate-800">Buscar recibo por folio</summary>
          <form onSubmit={handleReimprimir} className="mt-3 flex flex-wrap items-end gap-2">
            <label className="grid gap-1 text-sm font-semibold text-slate-800">Folio original
              <input type="search" required className="actv-control"
                placeholder="Ej. ACTV-042" value={idReimpresion} onChange={e => setIdReimpresion(e.target.value)}/>
            </label>
            <button type="submit" disabled={receiptLoading} className="flex min-h-10 items-center gap-2 rounded-lg border border-slate-300 px-3 font-semibold disabled:opacity-50">
              <Printer size={16} aria-hidden="true"/>{receiptLoading ? 'Consultando…' : 'Ver recibo'}
            </button>
          </form>
          {receiptError && <p className="mt-2 text-sm text-red-900" role="alert">{receiptError}</p>}
        </details>
      </div>
      <CajaCobros eventId={event.id} userId={userId} cart={soldOut ? null : carrito} estimate={totalEstimado} onLock={setCobroEnCurso} onReceipt={mostrarRecibo}
        saleBlock={soldOut ? 'No hay lugares disponibles para una nueva orden.' : undefined}>
        <fieldset disabled={cobroEnCurso} inert={cobroEnCurso} className="min-w-0 space-y-4 rounded-xl border border-[var(--actv-rule)] p-4 disabled:opacity-60">
          <div>
            <div className="flex flex-wrap items-end gap-2">
              <label className="grid min-w-0 flex-[1_1_13rem] gap-1 text-sm font-semibold text-slate-900">Buscar y agregar participantes
                <input ref={participantSearch} type="search" maxLength={120} placeholder="Nombre, teléfono o club" value={busquedaAtleta}
                  onChange={e => setBusquedaAtleta(e.target.value)} className="actv-control"/>
              </label>
              <button type="button" onClick={() => { setLadaTelefono('+52'); setLadaEmergencia('+52'); setQuickRegistrationError(''); setShowQuickRegister(true); }}
                className="flex min-h-12 items-center gap-2 rounded-lg border border-[var(--actv-rule)] px-3 text-sm font-semibold text-slate-800">
                <UserPlus size={17} aria-hidden="true"/> Nuevo atleta
              </button>
            </div>
            {athleteQuery.length === 1 && <p className="mt-2 text-sm text-slate-600">Escribe al menos dos caracteres.</p>}
            {athleteQuery.length >= 2 && (searchResult?.query !== athleteQuery ? (
              <p role="status" className="mt-2 text-sm text-slate-600">Buscando participantes…</p>
            ) : searchResult.error ? (
              <p role="alert" className="mt-2 text-sm text-red-900">No fue posible buscar. Cambia el texto para volver a consultar.</p>
            ) : searchResult.rows.length === 0 ? (
              <p role="status" className="mt-2 text-sm text-slate-600">Prueba otro nombre o teléfono. Si no existe una ficha, selecciona Nuevo atleta.</p>
            ) : (
              <ul aria-label="Resultados de participantes" className="mt-2 max-h-60 divide-y divide-slate-100 overflow-auto rounded-lg border border-slate-200">
                {searchResult.rows.map(athlete => <li key={athlete.id}>
                  <button type="button" onClick={() => agregarAtletaLista(athlete)}
                    className="flex min-h-12 w-full items-center justify-between gap-3 px-3 py-2.5 text-left hover:bg-slate-50 focus-visible:outline-2 focus-visible:outline-offset-[-2px]">
                    <span><strong>{athlete.nombre} {athlete.apellido}</strong><small className="block text-slate-600">{athlete.telefono}</small></span>
                    <PlusCircle size={19} aria-hidden="true"/>
                  </button>
                </li>)}
              </ul>
            ))}
            {atletasSeleccionados.length > 1 && (
              <label className="actv-choice mt-3">
                <input
                  type="checkbox"
                  checked={esRelevo}
                  onChange={(e) => {
                    setEsRelevo(e.target.checked);
                    setPaquetesAtletas({});
                  }}
                />
                <span>Relevo · compartir número de folio</span>
              </label>
            )}
          </div>

          {atletasSeleccionados.length > 0 && (
            <div className="actv-reveal">
              <h3 className="mb-2 font-semibold text-slate-900" aria-live="polite">{atletasSeleccionados.length} {atletasSeleccionados.length === 1 ? 'participante seleccionado' : 'participantes seleccionados'}</h3>

              <div className="space-y-2.5">
                {atletasSeleccionados.map((a, index) => {
                  const currentPkg = paquete(a.id, index);
                  const labelRelevo = index === 0 ? 'Capitán / Titular (Costo Base)' : `Corredor ${index + 1} (Relevo Adicional)`;

                  return (
                    <div key={a.id} className="rounded-xl border border-[var(--actv-rule)] px-3 py-2">
                      <div className="flex items-center justify-between gap-2">
                        <div><p className="font-semibold text-slate-900">{a.nombre} {a.apellido}</p>
                          {esRelevo && <p className="mt-1 text-xs text-slate-600">{labelRelevo}</p>}
                        </div>
                        <button type="button" aria-label={`Quitar a ${a.nombre} ${a.apellido}`} onClick={() => {
                          setAtletasSeleccionados(rows => rows.filter(row => row.id !== a.id));
                          participantSearch.current?.focus();
                        }} className="grid size-11 place-items-center rounded-lg border border-[var(--actv-rule)] hover:bg-slate-50"><X size={18} aria-hidden="true"/></button>
                      </div>
                      {event.precio_2 ? <fieldset className="mt-2 flex flex-wrap gap-2">
                        <legend className="sr-only">Paquete de {a.nombre} {a.apellido}</legend>
                        <label className="actv-choice"><input type="radio" name={`pack-${a.id}`} checked={currentPkg === 1} onChange={() => setPaquetesAtletas(previous => ({ ...previous, [a.id]: 1 }))}/>
                          <span>{event.nombre_precio_1} · {formatMoney(Math.round(Number(event.precio_1) * 100))}</span></label>
                        <label className="actv-choice"><input type="radio" name={`pack-${a.id}`} checked={currentPkg === 2} onChange={() => setPaquetesAtletas(previous => ({ ...previous, [a.id]: 2 }))}/>
                          <span>{event.nombre_precio_2} · {formatMoney(Math.round(Number(event.precio_2) * 100))}</span></label>
                      </fieldset> : <p className="mt-2 text-sm tabular-nums text-slate-600">{event.nombre_precio_1} · {formatMoney(Math.round(Number(event.precio_1) * 100))}</p>}
                    </div>
                  );
                })}
              </div>
            </div>
          )}

        </fieldset>
      </CajaCobros>

      {showQuickRegister && (
        <dialog ref={quickDialog} aria-labelledby="quick-registration-title" onClose={() => setShowQuickRegister(false)}
          onCancel={cancel => { if (enviando) cancel.preventDefault(); }}
          className="actv-reveal m-auto max-h-[90vh] w-[calc(100%_-_2rem)] max-w-xl overflow-y-auto rounded-2xl border border-slate-200 bg-white backdrop:bg-slate-900/60">
          <div className="relative p-6 sm:p-8">
            <button type="button" disabled={enviando} aria-label="Cerrar registro rápido" onClick={() => quickDialog.current?.close()}
              className="absolute top-4 right-4 rounded-lg bg-slate-100 p-2 text-slate-700 hover:bg-slate-200"><X size={18}/></button>

            <header className="mb-5 pr-10">
              <h3 id="quick-registration-title" className="text-xl font-bold text-slate-900">Registro rápido de atleta</h3>
              <p className="mt-1 text-sm text-slate-600">Guarda la ficha y agrega al participante a esta orden.</p>
            </header>

            <form onSubmit={handleSubmitQuickAtleta} className="space-y-5" aria-busy={enviando}>
              <fieldset className="space-y-3" disabled={enviando}>
                <legend className="mb-2 font-semibold">Datos personales</legend>
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <label className="grid gap-1 text-sm font-semibold">Nombre
                    <input className="actv-control" autoComplete="off" required value={formQuickAtleta.nombre}
                      onChange={e => setFormQuickAtleta({ ...formQuickAtleta, nombre: e.target.value })}/>
                  </label>
                  <label className="grid gap-1 text-sm font-semibold">Apellido
                    <input className="actv-control" autoComplete="off" required value={formQuickAtleta.apellido}
                      onChange={e => setFormQuickAtleta({ ...formQuickAtleta, apellido: e.target.value })}/>
                  </label>
                  <label className="grid gap-1 text-sm font-semibold">Fecha de nacimiento
                    <input className="actv-control" type="date" required value={formQuickAtleta.fecha_nacimiento}
                      onChange={e => setFormQuickAtleta({ ...formQuickAtleta, fecha_nacimiento: e.target.value })}/>
                  </label>
                  <label className="grid gap-1 text-sm font-semibold">Género
                    <select className="actv-control" value={formQuickAtleta.genero}
                      onChange={e => setFormQuickAtleta({ ...formQuickAtleta, genero: e.target.value })}>
                      <option>Hombre</option><option>Mujer</option>
                    </select>
                  </label>
                  <label className="grid gap-1 text-sm font-semibold">Talla de playera
                    <select className="actv-control" required value={formQuickAtleta.talla_playera}
                      onChange={e => setFormQuickAtleta({ ...formQuickAtleta, talla_playera: e.target.value })}>
                      <option value="">Selecciona talla</option>
                      <option>XS</option><option>S</option><option>M</option><option>L</option><option>XL</option><option>XXL</option>
                    </select>
                  </label>
                  <label className="grid gap-1 text-sm font-semibold">Ciudad de residencia
                    <input className="actv-control" required value={formQuickAtleta.ciudad}
                      onChange={e => setFormQuickAtleta({ ...formQuickAtleta, ciudad: e.target.value })}/>
                  </label>
                </div>
              </fieldset>

              <fieldset className="space-y-3 border-t border-[var(--actv-rule)] pt-2" disabled={enviando}>
                <legend className="pr-2 font-semibold">Contactos</legend>
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <div className="grid gap-1 text-sm font-semibold">
                    <label htmlFor="quick-athlete-phone">Teléfono del atleta</label>
                    <div className="grid grid-cols-[5rem_minmax(0,1fr)] gap-1">
                      <select className="actv-control" aria-label="Lada del teléfono del atleta" value={ladaTelefono} onChange={e => setLadaTelefono(e.target.value)}>
                        <option value="+52">+52</option><option value="+1">+1</option>
                      </select>
                      <input id="quick-athlete-phone" className="actv-control" required type="tel" placeholder="Número" value={formQuickAtleta.telefono}
                        onChange={e => setFormQuickAtleta({ ...formQuickAtleta, telefono: e.target.value })}/>
                    </div>
                  </div>
                  <div className="grid gap-1 text-sm font-semibold">
                    <label htmlFor="quick-athlete-emergency">Teléfono de emergencia</label>
                    <div className="grid grid-cols-[5rem_minmax(0,1fr)] gap-1">
                      <select className="actv-control" aria-label="Lada del teléfono de emergencia" value={ladaEmergencia} onChange={e => setLadaEmergencia(e.target.value)}>
                        <option value="+52">+52</option><option value="+1">+1</option>
                      </select>
                      <input id="quick-athlete-emergency" className="actv-control" type="tel" required placeholder="Número" value={formQuickAtleta.telefono_emergencia}
                        onChange={e => setFormQuickAtleta({ ...formQuickAtleta, telefono_emergencia: e.target.value })}/>
                    </div>
                  </div>
                </div>
                <details className="rounded-lg border border-[var(--actv-rule)] p-3">
                  <summary className="cursor-pointer text-sm font-semibold">Club o equipo (opcional)</summary>
                  <label className="mt-2 grid gap-1 text-sm font-semibold">Club o equipo
                    <select className="actv-control" value={formQuickAtleta.club} onChange={e => setFormQuickAtleta({ ...formQuickAtleta, club: e.target.value })}>
                      <option value="">Sin club</option>
                      {clubesDB.map((club, index) => <option key={index} value={club}>{club}</option>)}
                    </select>
                  </label>
                </details>
              </fieldset>

              <div className="rounded-lg border border-[var(--actv-rule)] p-3">
                <label className="actv-choice">
                  <input type="checkbox" required disabled={enviando} checked={aceptoTerminos} onChange={e => setAceptoTerminos(e.target.checked)}/>
                  <span>Acepto Términos y Condiciones</span>
                </label>
                <p className="mt-2 text-sm text-slate-600">El corredor declara que asume los riesgos y se encuentra en condiciones óptimas.</p>
              </div>
              {quickRegistrationError && <p role="alert" className="actv-feedback rounded-lg bg-red-50 p-3 text-sm text-red-900">{quickRegistrationError}</p>}
              <button type="submit" disabled={enviando || !aceptoTerminos}
                className="min-h-12 w-full rounded-lg bg-[var(--actv-ink)] px-4 py-2 font-semibold text-white disabled:opacity-50">
                {enviando ? 'Guardando atleta…' : 'Guardar y agregar a la orden'}
              </button>
            </form>
          </div>
        </dialog>
      )}

      {/* POPUP DE CONFIRMACIÓN DE VENTA NORMAL */}
      {ticketReciente && <SaleReceipt receipt={ticketReciente} reprint={receiptReprint} onClose={() => setTicketReciente(null)} />}

    </section>
  );
}
