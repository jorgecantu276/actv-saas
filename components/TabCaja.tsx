'use client';


import type { Athlete, RaceEvent } from '../lib/legacy-types';
import React, { useState, useEffect, useRef } from 'react';
import { supabase } from '../lib/supabase';
import SaleReceipt from './SaleReceipt';
import { loadSaleReceipt, type SaleReceipt as SaleReceiptData } from '../lib/sale-receipt';
import { Search, PlusCircle, X, UserPlus, Printer, ChevronDown } from 'lucide-react';
import CajaCobros, { type Cart, type StaffOrder } from './CajaCobros';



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
    <section className="actv-reveal rounded-xl border border-slate-200 bg-white p-4 sm:p-6">
      <div className="mb-5 flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-xl font-bold text-slate-900">Punto de venta</h2>
          <p className="text-sm text-slate-600">{event.nombre_carrera}{userRole ? ' · ' + userRole : ''}{remainingCapacity !== null && ' · ' + remainingCapacity + ' lugares disponibles'}</p>
          {soldOut && <p className="mt-2 text-sm font-semibold text-amber-900">Cupo agotado. Consulta órdenes existentes y recibos sin iniciar otra venta.</p>}
        </div>
        <details className="rounded-lg border border-slate-200 px-3 py-2">
          <summary className="cursor-pointer text-sm font-semibold text-slate-800">Buscar recibo por folio</summary>
          <form onSubmit={handleReimprimir} className="mt-3 flex flex-wrap items-end gap-2">
            <label className="grid gap-1 text-sm font-semibold text-slate-800">Folio original
              <input type="search" required className="min-h-10 rounded-lg border border-slate-300 px-3"
                placeholder="Ej. ACTV-042" value={idReimpresion} onChange={e => setIdReimpresion(e.target.value)}/>
            </label>
            <button type="submit" disabled={receiptLoading} className="flex min-h-10 items-center gap-2 rounded-lg border border-slate-300 px-3 font-semibold disabled:opacity-50">
              <Printer size={16} aria-hidden="true"/>{receiptLoading ? 'Consultando…' : 'Ver recibo'}
            </button>
          </form>
          {receiptError && <p className="mt-2 text-sm text-red-900" role="alert">{receiptError}</p>}
        </details>
      </div>
      <CajaCobros userId={userId} cart={soldOut ? null : carrito} estimate={totalEstimado} onLock={setCobroEnCurso} onReceipt={mostrarRecibo} saleBlock={soldOut ? 'No hay lugares disponibles para una nueva orden.' : undefined}>
        <fieldset disabled={cobroEnCurso} inert={cobroEnCurso} className="space-y-8 disabled:opacity-60">

          <div>
            <div className="flex flex-wrap items-end justify-between gap-3">
              <label className="grid min-w-52 flex-1 gap-1 text-sm font-semibold text-slate-900">Buscar y agregar participantes
                <span className="relative block">
                  <Search className="pointer-events-none absolute left-3 top-3.5 h-4 w-4 text-slate-500" aria-hidden="true"/>
                  <input ref={participantSearch} type="search" maxLength={120} placeholder="Nombre, teléfono o club" value={busquedaAtleta}
                    onChange={e => setBusquedaAtleta(e.target.value)}
                    className="w-full rounded-lg border border-slate-300 bg-white py-3 pr-3 pl-9"/>
                </span>
              </label>
              <button type="button" onClick={() => { setLadaTelefono('+52'); setLadaEmergencia('+52'); setQuickRegistrationError(''); setShowQuickRegister(true); }}
                className="flex min-h-11 items-center gap-2 rounded-lg border border-slate-300 px-3 text-sm font-semibold text-slate-800">
                <UserPlus size={17} aria-hidden="true"/> Nuevo atleta
              </button>
            </div>
            {athleteQuery.length === 1 && <p className="mt-2 text-sm text-slate-600">Escribe al menos dos caracteres.</p>}
            {athleteQuery.length >= 2 && (searchResult?.query !== athleteQuery ? (
              <p role="status" className="mt-2 text-sm text-slate-600">Buscando participantes…</p>
            ) : searchResult.error ? (
              <p role="alert" className="mt-2 text-sm text-red-900">No fue posible buscar. Cambia el texto para volver a consultar.</p>
            ) : searchResult.rows.length === 0 ? (
              <p role="status" className="mt-2 text-sm text-slate-600">No encontramos participantes. Comprueba el nombre o teléfono.</p>
            ) : (
              <ul aria-label="Resultados de participantes" className="mt-2 max-h-60 divide-y divide-slate-100 overflow-auto rounded-lg border border-slate-200">
                {searchResult.rows.map(athlete => <li key={athlete.id}>
                  <button type="button" onClick={() => agregarAtletaLista(athlete)}
                    className="flex w-full items-center justify-between gap-3 px-3 py-2.5 text-left hover:bg-slate-50 focus-visible:outline-2 focus-visible:outline-offset-[-2px]">
                    <span><strong>{athlete.nombre} {athlete.apellido}</strong><small className="block text-slate-600">{athlete.telefono}</small></span>
                    <PlusCircle size={19} aria-hidden="true"/>
                  </button>
                </li>)}
              </ul>
            ))}
            <div className="mt-3 flex flex-wrap gap-2">
              {atletasSeleccionados.map(a => (
                <span key={a.id} className="bg-slate-900 text-white text-xs font-medium px-3.5 py-1.5 rounded-lg flex items-center gap-2 shadow-sm animate-in fade-in zoom-in duration-150">
                  {a.nombre} {a.apellido}
                  <button type="button" aria-label={`Quitar a ${a.nombre} ${a.apellido}`} onClick={() => setAtletasSeleccionados(rows => rows.filter(row => row.id !== a.id))}
                    className="grid size-6 place-items-center rounded hover:bg-slate-700"><X size={16} aria-hidden="true"/></button>
                </span>
              ))}
            </div>

            {/* SWITCH PARA RELEVOS */}
            {atletasSeleccionados.length > 1 && (
              <div className="mt-4 flex items-center bg-slate-50 border border-slate-200/80 p-4 rounded-xl animate-in fade-in duration-200">
                <input
                  type="checkbox"
                  id="toggleRelevo"
                  checked={esRelevo}
                  onChange={(e) => {
                    setEsRelevo(e.target.checked);
                    setPaquetesAtletas({});
                  }}
                  className="w-4 h-4 text-slate-900 bg-white border-slate-300 rounded focus:ring-slate-900 cursor-pointer"
                />
                <label htmlFor="toggleRelevo" className="ml-3 text-[11px] font-bold text-slate-700 uppercase tracking-wider cursor-pointer select-none">
                  Modo Relevos / Equipo (Compartir mismo número base con letras A, B, C)
                </label>
              </div>
            )}
          </div>

          {atletasSeleccionados.length > 0 && (
            <div className="bg-slate-50 p-5 rounded-2xl border border-slate-200 animate-in fade-in slide-in-from-bottom-2 duration-200">
              <h3 className="mb-3 font-semibold text-slate-900">Paquetes por participante</h3>

              <div className="space-y-2.5">
                {atletasSeleccionados.map((a, index) => {
                  const currentPkg = paquete(a.id, index);
                  const labelRelevo = index === 0 ? 'Capitán / Titular (Costo Base)' : `Corredor ${index + 1} (Relevo Adicional)`;

                  return (
                    <div key={a.id} className="flex flex-col sm:flex-row justify-between items-start sm:items-center bg-white p-4 rounded-xl border border-slate-200 shadow-sm gap-3 transition-all hover:border-slate-300">
                      <div>
                        <p className="font-bold text-slate-900 text-sm tracking-tight">{a.nombre} {a.apellido}</p>
                        <p className="text-[10px] text-slate-400 font-bold uppercase tracking-widest mt-1">{esRelevo ? labelRelevo : `Corredor ${index + 1}`}</p>
                      </div>

                      <div className="relative w-full sm:w-auto">
                        <select
                          aria-label={`Paquete de ${a.nombre} ${a.apellido}`}
                          value={currentPkg}
                          onChange={(e) => {
                            setPaquetesAtletas({
                              ...paquetesAtletas,
                              [a.id]: e.target.value === '2' ? 2 : 1,
                            });
                          }}
                          className="w-full sm:w-64 bg-slate-50 border border-slate-200 text-slate-900 text-xs font-bold rounded-lg px-3 py-2.5 outline-none focus:border-slate-400 transition-all cursor-pointer appearance-none pr-8"
                        >
                          <option value={1}>{event.nombre_precio_1} - ${event.precio_1}</option>
                          {event.precio_2 && (
                            <option value={2}>{event.nombre_precio_2} - ${event.precio_2}</option>
                          )}
                        </select>
                        <ChevronDown className="absolute right-3 top-1/2 -translate-y-1/2 w-4 h-4 text-slate-400 pointer-events-none" />
                      </div>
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

            <div className="text-center mb-6">
              <div className="bg-slate-50 border border-slate-100 w-12 h-12 rounded-xl flex items-center justify-center mx-auto mb-3">
                <UserPlus className="w-6 h-6 text-slate-900"/>
              </div>
              <h3 id="quick-registration-title" className="text-xl font-bold text-slate-900">Registro rápido de atleta</h3>
              <p className="text-xs font-medium text-slate-400 mt-1">Añade un nuevo atleta al padrón instantáneamente.</p>
            </div>

            <form onSubmit={handleSubmitQuickAtleta} className="space-y-5">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div className="space-y-1.5">
                  <label className="text-[10px] font-bold text-slate-400 uppercase tracking-wider pl-1">Nombre(s) *</label>
                  <input required value={formQuickAtleta.nombre} onChange={(e) => setFormQuickAtleta({...formQuickAtleta, nombre: e.target.value})} className="w-full bg-slate-50 border border-slate-200 p-3 rounded-xl outline-none text-slate-900 focus:border-slate-400 focus:ring-4 focus:ring-slate-900/5 transition-all text-sm font-medium" />
                </div>
                <div className="space-y-1.5">
                  <label className="text-[10px] font-bold text-slate-400 uppercase tracking-wider pl-1">Apellido(s) *</label>
                  <input required value={formQuickAtleta.apellido} onChange={(e) => setFormQuickAtleta({...formQuickAtleta, apellido: e.target.value})} className="w-full bg-slate-50 border border-slate-200 p-3 rounded-xl outline-none text-slate-900 focus:border-slate-400 focus:ring-4 focus:ring-slate-900/5 transition-all text-sm font-medium" />
                </div>

                <div className="space-y-1.5">
                  <label className="text-[10px] font-bold text-slate-400 uppercase tracking-wider pl-1">Género</label>
                  <select value={formQuickAtleta.genero} onChange={(e) => setFormQuickAtleta({...formQuickAtleta, genero: e.target.value})} className="w-full bg-slate-50 border border-slate-200 p-3 rounded-xl outline-none text-slate-900 focus:border-slate-400 transition-all text-sm font-semibold appearance-none bg-[url('data:image/svg+xml;charset=UTF-8,%3Csvg%20xmlns%3D%22http%3A%2F%2Fwww.w3.org%2F2000%2Fsvg%22%20width%3D%2224%22%20height%3D%2224%22%20viewBox%3D%220%200%2024%2024%22%20fill%3D%22none%22%20stroke%3D%22%2394a3b8%22%20stroke-width%3D%222%22%20stroke-linecap%3D%22round%22%20stroke-linejoin%3D%22round%22%3E%3Cpolyline%20points%3D%226%209%2012%2015%2018%209%22%3E%3C%2Fpolyline%3E%3C%2Fsvg%3E')] bg-no-repeat bg-[right_12px_center] bg-[length:16px_16px] pr-8 cursor-pointer">
                    <option>Hombre</option><option>Mujer</option>
                  </select>
                </div>
                <div className="space-y-1.5">
                  <label className="text-[10px] font-bold text-slate-400 uppercase tracking-wider pl-1">Talla Playera *</label>
                  <select required value={formQuickAtleta.talla_playera} onChange={(e) => setFormQuickAtleta({...formQuickAtleta, talla_playera: e.target.value})} className="w-full bg-slate-50 border border-slate-200 p-3 rounded-xl outline-none text-slate-900 focus:border-slate-400 transition-all text-sm font-semibold appearance-none bg-[url('data:image/svg+xml;charset=UTF-8,%3Csvg%20xmlns%3D%22http%3A%2F%2Fwww.w3.org%2F2000%2Fsvg%22%20width%3D%2224%22%20height%3D%2224%22%20viewBox%3D%220%200%2024%2024%22%20fill%3D%22none%22%20stroke%3D%22%2394a3b8%22%20stroke-width%3D%222%22%20stroke-linecap%3D%22round%22%20stroke-linejoin%3D%22round%22%3E%3Cpolyline%20points%3D%226%209%2012%2015%2018%209%22%3E%3C%2Fpolyline%3E%3C%2Fsvg%3E')] bg-no-repeat bg-[right_12px_center] bg-[length:16px_16px] pr-8 cursor-pointer">
                    <option value="">Seleccionar...</option>
                    <option>XS</option><option>S</option><option>M</option><option>L</option><option>XL</option><option>XXL</option>
                  </select>
                </div>

                <div className="space-y-1.5">
                  <label className="text-[10px] font-bold text-slate-400 uppercase tracking-wider pl-1">Club / Equipo</label>
                  <select value={formQuickAtleta.club} onChange={(e) => setFormQuickAtleta({...formQuickAtleta, club: e.target.value})} className="w-full bg-slate-50 border border-slate-200 p-3 rounded-xl outline-none text-slate-900 focus:border-slate-400 transition-all text-sm font-semibold appearance-none bg-[url('data:image/svg+xml;charset=UTF-8,%3Csvg%20xmlns%3D%22http%3A%2F%2Fwww.w3.org%2F2000%2Fsvg%22%20width%3D%2224%22%20height%3D%2224%22%20viewBox%3D%220%200%2024%2024%22%20fill%3D%22none%22%20stroke%3D%22%2394a3b8%22%20stroke-width%3D%222%22%20stroke-linecap%3D%22round%22%20stroke-linejoin%3D%22round%22%3E%3Cpolyline%20points%3D%226%209%2012%2015%2018%209%22%3E%3C%2Fpolyline%3E%3C%2Fsvg%3E')] bg-no-repeat bg-[right_12px_center] bg-[length:16px_16px] pr-8 cursor-pointer">
                    <option value="">Libre (Opcional)</option>
                    {clubesDB.map((club, idx: number) => (
                      <option key={idx} value={club}>{club}</option>
                    ))}
                  </select>
                </div>
                <div className="space-y-1.5">
                  <label className="text-[10px] font-bold text-slate-400 uppercase tracking-wider pl-1">Fecha Nacimiento *</label>
                  <input type="date" required value={formQuickAtleta.fecha_nacimiento} onChange={(e) => setFormQuickAtleta({...formQuickAtleta, fecha_nacimiento: e.target.value})} className="w-full bg-slate-50 border border-slate-200 p-3 rounded-xl outline-none text-slate-900 focus:border-slate-400 transition-all text-sm font-medium" />
                </div>

                <div className="space-y-1.5">
                  <label className="text-[10px] font-bold text-slate-400 uppercase tracking-wider pl-1">Celular *</label>
                  <div className="flex bg-slate-50 border border-slate-200 rounded-xl overflow-hidden focus-within:border-slate-400 focus-within:ring-4 focus-within:ring-slate-900/5 transition-all">
                    <select
                      value={ladaTelefono}
                      onChange={(e) => setLadaTelefono(e.target.value)}
                      className="bg-slate-100 border-r border-slate-200 text-xs font-bold px-3 py-3 outline-none text-slate-700 cursor-pointer"
                    >
                      <option value="+52">🇲🇽 +52</option>
                      <option value="+1">🇺🇸 +1</option>
                    </select>
                    <input required type="tel" placeholder="10 dígitos" value={formQuickAtleta.telefono} onChange={(e) => setFormQuickAtleta({...formQuickAtleta, telefono: e.target.value})} className="w-full bg-transparent p-3 outline-none text-slate-900 text-sm font-medium" />
                  </div>
                </div>

                <div className="space-y-1.5">
                  <label className="text-[10px] font-bold text-slate-400 uppercase tracking-wider pl-1 text-red-500">Emergencia *</label>
                  <div className="flex bg-red-50/30 border border-red-200 rounded-xl overflow-hidden focus-within:border-red-400 focus-within:ring-4 focus-within:ring-red-900/5 transition-all">
                    <select
                      value={ladaEmergencia}
                      onChange={(e) => setLadaEmergencia(e.target.value)}
                      className="bg-red-100/40 border-r border-red-200 text-xs font-bold px-3 py-3 outline-none text-slate-700 cursor-pointer"
                    >
                      <option value="+52">🇲🇽 +52</option>
                      <option value="+1">🇺🇸 +1</option>
                    </select>
                    <input type="tel" required placeholder="10 dígitos" value={formQuickAtleta.telefono_emergencia} onChange={(e) => setFormQuickAtleta({...formQuickAtleta, telefono_emergencia: e.target.value})} className="w-full bg-transparent p-3 outline-none text-slate-900 text-sm font-medium" />
                  </div>
                </div>

                <div className="sm:col-span-2 space-y-1.5">
                  <label className="text-[10px] font-bold text-slate-400 uppercase tracking-wider pl-1">Ciudad Residencia *</label>
                  <input required value={formQuickAtleta.ciudad} className="w-full bg-slate-50 border border-slate-200 p-3 rounded-xl outline-none text-slate-900 focus:border-slate-400 transition-all text-sm font-medium" onChange={(e) => setFormQuickAtleta({...formQuickAtleta, ciudad: e.target.value})} />
                </div>
              </div>

              <div className="bg-slate-50 p-4 rounded-xl border border-slate-200 mt-6">
                <div className="flex items-start">
                  <div className="flex items-center h-5">
                    <input id="terminos" type="checkbox" required checked={aceptoTerminos} onChange={(e) => setAceptoTerminos(e.target.checked)} className="h-4 w-4 border-slate-300 rounded text-slate-900 focus:ring-slate-900" />
                  </div>
                  <div className="ml-3 text-sm">
                    <label htmlFor="terminos" className="font-bold text-slate-800 cursor-pointer select-none">Acepto Términos y Condiciones *</label>
                    <p className="text-[10px] font-medium text-slate-500 mt-0.5 leading-tight">El corredor declara que asume los riesgos y se encuentra en condiciones óptimas.</p>
                  </div>
                </div>
              </div>

              {quickRegistrationError && <p role="alert" className="rounded-lg bg-red-50 p-3 text-sm text-red-900">{quickRegistrationError}</p>}
              <button type="submit" disabled={enviando || !aceptoTerminos} className={`w-full text-white py-3.5 rounded-xl font-bold text-sm shadow-sm transition-all active:scale-[0.98] mt-2 ${aceptoTerminos ? 'bg-slate-900 hover:bg-black' : 'bg-slate-300 cursor-not-allowed'}`}>
                {enviando ? 'Registrando...' : 'Confirmar y Agregar'}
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
