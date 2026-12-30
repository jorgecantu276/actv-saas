'use client';

import { measureOperation } from '@/shared/performance';
import station from './SaleStation.module.css';
import entry from './QuickEntry.module.css';


import type { Athlete, RaceEvent } from '../event-operations/staff-types';
import React, { useState, useEffect, useRef } from 'react';
import { supabase } from '../../shared/supabase/client';
import { createStaffRecord, type StaffCreation } from '../staff-access/staff-record-create';
import { intakeIdentityKey, needsIntakeReview, reviewStaffAthlete, sameAthleteName, staffPhone, staffPhoneEntry, type IntakeReview } from '../event-operations/staff-athlete-intake';
import AthleteIdentityReview from '../event-operations/AthleteIdentityReview';
import SaleReceipt from './SaleReceipt';
import { loadSaleReceipt, type SaleReceipt as SaleReceiptData } from './sale-receipt';
import { PlusCircle, X, UserPlus, Printer, Check } from 'lucide-react';
import CajaCobros, { formatMoney, type Cart, type StaffOrder } from './CajaCobros';



type ExistingRegistration = { id: string; atleta_id: string; folio_asignado: string | null };
const emptyAthlete = {
  nombre: '', apellido: '', genero: 'Hombre', telefono: '', email: '', talla_playera: '', ciudad: 'Matamoros',
  telefono_emergencia: '', fecha_nacimiento: '', club: '',
};

const maxOrderParticipants = 20;
const quickIntakeReservation = 'quick-intake';

function orderSelectionLimit(remaining: number | null) {
  return Math.min(maxOrderParticipants, remaining ?? maxOrderParticipants);
}

function selectionLimitMessage(limit: number) {
  if (limit === 0) return 'No hay lugares disponibles para una nueva orden. Puedes consultar recibos y recuperar órdenes existentes.';
  if (limit < maxOrderParticipants) return `Quedan ${limit} ${limit === 1 ? 'lugar disponible' : 'lugares disponibles'}. Quita participantes de la selección si necesitas registrar a otros.`;
  return 'Cada orden admite hasta 20 participantes. Completa esta orden o quita un participante antes de agregar otro.';
}

export default function TabCaja({ event, recargarDatos, userId, onSelectionPending, onReviewFolio }: {
  event: RaceEvent;
  recargarDatos: () => void;
  userRole: string | null;
  userId: string;
  onReviewFolio?: (folio: string) => void;
  onSelectionPending?: (pending: boolean) => void;
}) {

  const athleteCreation = useRef<StaffCreation | null>(null);
  const [enviando, setEnviando] = useState(false);
  const [nextPackage, setNextPackage] = useState<1 | 2 | null>(null);
  const [atletasSeleccionados, setAtletasSeleccionados] = useState<Athlete[]>([]);
  // Refs reserve a slot synchronously before remote lookups finish. React state
  // represents the displayed selection, including all successful reservations.
  const selectedParticipants = useRef(new Set<string>());
  const selectionMaximum = useRef(maxOrderParticipants);
  const selectionGeneration = useRef(0);
  const cashLocked = useRef(false);
  const [unselectedIntake, setUnselectedIntake] = useState<{id:string;name:string} | null>(null);


  const [paquetesAtletas, setPaquetesAtletas] = useState<Record<string, 1 | 2>>({});

  const [busquedaAtleta, setBusquedaAtleta] = useState('');
  const [searchOffset, setSearchOffset] = useState(0);
  const [searchResult, setSearchResult] = useState<{ query: string; offset: number; rows: Athlete[]; total: number; error: boolean } | null>(null);
  const [receiptLoading, setReceiptLoading] = useState(false);
  const [existingFolios,setExistingFolios] = useState<ExistingRegistration[]>([]);
  const [duplicateNotice,setDuplicateNotice] = useState('');
  const checkingParticipants = useRef(new Set<string>());
  const [checkingIds,setCheckingIds] = useState<string[]>([]);
  const [showQuickRegister, setShowQuickRegister] = useState(false);
  const [ticketOpen, setTicketOpen] = useState(false);
  function resumeSearch() {
    setTicketOpen(false);
    requestAnimationFrame(() => participantSearch.current?.focus());
  }

  const [ticketReciente, setTicketReciente] = useState<SaleReceiptData | null>(null);

  const [cobroEnCurso, setCobroEnCurso] = useState(false);
  const [durableDraft, setDurableDraft] = useState(false);
  const lockSelection = React.useCallback((locked: boolean, durable = locked) => {
    if (locked && !cashLocked.current) selectionGeneration.current++;
    cashLocked.current = locked;
    setCobroEnCurso(locked);
    setDurableDraft(durable);
  }, []);
  useEffect(() => {
    onSelectionPending?.((atletasSeleccionados.length > 0 || checkingIds.length > 0 || enviando) && !durableDraft);
  }, [atletasSeleccionados.length, checkingIds.length, enviando, durableDraft, onSelectionPending]);
  const [usedCapacity, setUsedCapacity] = useState<number | null>(null);
  const remainingCapacity = event.cupo_maximo != null && usedCapacity !== null ? Math.max(0, Number(event.cupo_maximo) - usedCapacity) : null;
  const selectionLimit = orderSelectionLimit(remainingCapacity);
  const selectionAtLimit = atletasSeleccionados.length + checkingIds.length >= selectionLimit;
  const exceedsCapacity = atletasSeleccionados.length > selectionLimit;
  const currentLimitMessage = exceedsCapacity
    ? `La disponibilidad cambió. Quita ${atletasSeleccionados.length-selectionLimit} participantes para continuar.`
    : checkingIds.length && atletasSeleccionados.length < selectionLimit
      ? 'Espera a que termine la consulta de los participantes antes de agregar más.' : selectionLimitMessage(selectionLimit);
  const soldOut = remainingCapacity === 0;
  useEffect(()=>{selectionMaximum.current=selectionLimit;},[selectionLimit]);
  const [quickRegistrationError, setQuickRegistrationError] = useState('');
  const quickDialog = useRef<HTMLDialogElement>(null);
  const [quickReview, setQuickReview] = useState<IntakeReview | null>(null);
  const participantSearch = useRef<HTMLInputElement>(null);

  const [esRelevo, setEsRelevo] = useState(false);

  const [clubesDB, setClubesDB] = useState<string[]>([]);
  const [receiptReprint, setReceiptReprint] = useState(false);

  const [aceptoTerminos, setAceptoTerminos] = useState(false);

  const [ladaTelefono, setLadaTelefono] = useState('+52');
  const [ladaEmergencia, setLadaEmergencia] = useState('+52');



  const [formQuickAtleta, setFormQuickAtleta] = useState(emptyAthlete);
  const [draftSearch, setDraftSearch] = useState('');
  const [chooseDraft, setChooseDraft] = useState(false);
  const draftName = [formQuickAtleta.nombre, formQuickAtleta.apellido].join(' ').trim() || draftSearch || 'Sin nombre';

  const quickIdentity = {
    nombre: formQuickAtleta.nombre.trim(), apellido: formQuickAtleta.apellido.trim(),
    telefono: staffPhone(ladaTelefono, formQuickAtleta.telefono) ?? '',
    fecha_nacimiento: formQuickAtleta.fecha_nacimiento,
  };
  const missingField = [
    !quickIdentity.nombre && 'nombre',
    !quickIdentity.apellido && 'apellido',
    !quickIdentity.fecha_nacimiento && 'fecha de nacimiento',
    !formQuickAtleta.talla_playera && 'talla de playera',
    !formQuickAtleta.ciudad.trim() && 'ciudad',
    !quickIdentity.telefono && 'teléfono de 10 dígitos',
    !staffPhone(ladaEmergencia, formQuickAtleta.telefono_emergencia) && 'teléfono de emergencia de 10 dígitos',
    !aceptoTerminos && 'aceptar términos',
  ].find(Boolean);
  const quickReviewKey = intakeIdentityKey(quickIdentity);
  const visibleQuickReview = quickReview?.key === quickReviewKey ? quickReview : null;

  const athleteQuery = busquedaAtleta.trim();
  const phoneQuery = /^[\d+() .-]+$/.test(athleteQuery) && athleteQuery.replace(/\D/g,'').length >= 7;
  const multipleSearchResults = searchResult?.query === athleteQuery && searchResult.offset === searchOffset && searchResult.total > 1;
  const sharedContactResults = phoneQuery && multipleSearchResults;
  useEffect(() => {
    if (athleteQuery.length < 2) return;
    const started = performance.now();
    const request = new AbortController();
    const timer = setTimeout(() => {
      void supabase.rpc('actv_operations_athletes', {
        p_query: athleteQuery, p_offset: searchOffset, p_limit: 20,
      }).abortSignal(request.signal).then(({ data, error }) => {
        if (request.signal.aborted) return;
        setSearchResult({ query: athleteQuery, offset:searchOffset, rows: error ? [] : data.rows as Athlete[], total: error ? 0 : Number(data.total), error: Boolean(error) });
        measureOperation('counter-search', started, !error);
      });
    }, phoneQuery ? 70 : 120);
    return () => { clearTimeout(timer); request.abort(); };
  }, [athleteQuery,searchOffset,phoneQuery]);

  useEffect(() => {
    const request = new AbortController();
    void supabase.from('clubes').select('nombre').abortSignal(request.signal).then(({ data }) => {
      if (!request.signal.aborted && data) setClubesDB(data.map(club => club.nombre).sort((a,b) => a.localeCompare(b,'es',{numeric:true,sensitivity:'base'})));
    });
    return () => request.abort();
  }, []);

  useEffect(() => {
    const request = new AbortController();
    void supabase.rpc('actv_availability', { p_event_ids: [event.id] }).abortSignal(request.signal).then(({ data, error }) => {
      if (!request.signal.aborted) {
        const availability = data as { event_id: string; used: number }[] | null;
        const used = error ? null : availability?.find(row => row.event_id === event.id)?.used ?? null;
        selectionMaximum.current = orderSelectionLimit(event.cupo_maximo != null && used !== null ? Math.max(0, Number(event.cupo_maximo) - used) : null);
        setUsedCapacity(used);
      }
    });
    return () => request.abort();
  }, [event.id, event.cupo_maximo, cobroEnCurso]);

  useEffect(() => {
    if (showQuickRegister && quickDialog.current && !quickDialog.current.open) quickDialog.current.showModal();
  }, [showQuickRegister]);

  useEffect(() => {
    if (showQuickRegister && !chooseDraft) quickDialog.current?.querySelector('input')?.focus();
  }, [showQuickRegister, chooseDraft]);

  async function existingRegistrations(raceId: string, ids: string[]) {
    if (!ids.length) return [];
    const {data,error}=await supabase.from('inscripciones').select('id,atleta_id,folio_asignado')
      .eq('evento_id',raceId).in('atleta_id',ids).or('actv_eligible.is.null,actv_eligible.eq.true');
    if(error)throw error;
    return (data ?? []) as ExistingRegistration[];
  }

  async function reviewDuplicate(raceId: string, ids: string[]) {
    try {
      const registrations=await existingRegistrations(raceId,ids);
      setExistingFolios(registrations);
      setDuplicateNotice(registrations.length
        ? 'Encontramos inscripciones previas. Consulta sus recibos y retira de la orden a quienes ya tienen inscripción. Si hay una reserva pendiente, recupera la orden original.'
        : 'No se encontró un folio confirmado para esta selección. Puede haber una reserva pendiente. Recupera la orden original o consulta al administrador antes de cobrar.');
    } catch {
      setExistingFolios([]);
      setDuplicateNotice('No se pudieron consultar los folios existentes. Recupera la orden original o consulta al administrador antes de cobrar.');
    }
  }

  function reserveSelection(id: string) {
    if (cashLocked.current || checkingParticipants.current.has(id) || selectedParticipants.current.has(id)) return false;
    if (selectedParticipants.current.size + checkingParticipants.current.size >= selectionMaximum.current) return false;
    checkingParticipants.current.add(id);setCheckingIds([...checkingParticipants.current]);
    return true;
  }

  async function agregarAtletaLista(atleta: Athlete) {
    if(cashLocked.current || checkingParticipants.current.has(atleta.id) || selectedParticipants.current.has(atleta.id))return false;
    if(!reserveSelection(atleta.id))return false;
    const generation = selectionGeneration.current;
    try {
      const registrations=await existingRegistrations(event.id,[atleta.id]);
      if (generation !== selectionGeneration.current) return false;
      if(registrations.length){
        setExistingFolios(registrations);
        setDuplicateNotice(atleta.nombre+' '+atleta.apellido+' ya tiene una inscripción registrada en esta carrera. Consulta su folio.');
        return false;
      }
    } catch {
      if (generation !== selectionGeneration.current) return false;
      // The authoritative create-order RPC still checks duplicate registrations.
      setExistingFolios([]);
      setDuplicateNotice('No se pudo consultar el historial del atleta. La orden se validará antes de cobrar.');
    } finally {
      checkingParticipants.current.delete(atleta.id);setCheckingIds([...checkingParticipants.current]);
    }
    if (cashLocked.current || generation !== selectionGeneration.current) return false;
    if(selectedParticipants.current.size>=selectionMaximum.current)return false;
    selectedParticipants.current.add(atleta.id);
    if (nextPackage) setPaquetesAtletas(previous => ({ ...previous, [atleta.id]: nextPackage }));
    setUnselectedIntake(previous=>previous?.id===atleta.id ? null : previous);
    setAtletasSeleccionados(rows => rows.some(row => row.id === atleta.id) ? rows : [...rows, atleta]);
    // Keep matching family, club or name results available for the next participant.
    if (!multipleSearchResults) {setBusquedaAtleta('');setSearchOffset(0);}
    participantSearch.current?.focus();
    return true;
  }

  async function openExistingReceipt(registrationId: string) {
    setReceiptLoading(true);
    try {setTicketReciente(await loadSaleReceipt({p_registration_id:registrationId}));setReceiptReprint(true);}
    catch(failure){setDuplicateNotice(failure instanceof Error ? failure.message : 'No se pudo consultar el recibo.');}
    finally{setReceiptLoading(false);}
  }



  function openQuickRegistration() {
    if (selectedParticipants.current.size + checkingParticipants.current.size >= selectionMaximum.current) {
      return;
    }
    setQuickRegistrationError('');
    setQuickReview(null);
    const hasDraft = aceptoTerminos || ladaTelefono !== '+52' || ladaEmergencia !== '+52' ||
      Object.entries(emptyAthlete).some(([key, value]) => formQuickAtleta[key as keyof typeof emptyAthlete] !== value);
    if (!hasDraft) startNewAthlete();
    else setChooseDraft(draftSearch !== athleteQuery);
    setShowQuickRegister(true);
  }

  function startNewAthlete() {
    resetQuickRegistration();
    setDraftSearch(athleteQuery);
    const phone = staffPhoneEntry(athleteQuery);
    if (phone) {
      setLadaTelefono(phone.country);
      setFormQuickAtleta({ ...emptyAthlete, telefono: phone.national });
    } else if (/^[\p{L}\p{M}'’ -]+$/u.test(athleteQuery)) {
      // Both fields stay editable for compound names.
      const [nombre, ...surname] = athleteQuery.split(/\s+/);
      setFormQuickAtleta({ ...emptyAthlete, nombre, apellido: surname.join(' ') });
    }
  }

  function resetQuickRegistration() {
    setAceptoTerminos(false);
    setFormQuickAtleta(emptyAthlete);
    setChooseDraft(false);
    setDraftSearch('');
    setLadaTelefono('+52');
    setLadaEmergencia('+52');
    setQuickRegistrationError('');
    setQuickReview(null);
  }

  async function chooseExistingAthlete(athlete: Athlete) {
    setEnviando(true);
    try {
      const added = selectedParticipants.current.has(athlete.id) || await agregarAtletaLista(athlete);
      if (!added) setUnselectedIntake({ id: athlete.id, name: [athlete.nombre, athlete.apellido].filter(Boolean).join(' ') });
      quickDialog.current?.close();
      resetQuickRegistration();
    } finally {
      setEnviando(false);
      participantSearch.current?.focus();
    }
  }

  const handleSubmitQuickAtleta = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!aceptoTerminos || checkingParticipants.current.has(quickIntakeReservation)) return;
    const emergencyPhone = staffPhone(ladaEmergencia, formQuickAtleta.telefono_emergencia);
    if (!quickIdentity.telefono || !emergencyPhone) {
      setQuickRegistrationError('El teléfono del atleta y el de emergencia deben tener 10 dígitos y su propia clave de país (+52 o +1).');
      return;
    }
    if (!quickIdentity.nombre || !quickIdentity.apellido || !quickIdentity.fecha_nacimiento ||
      quickIdentity.nombre.length > 100 || quickIdentity.apellido.length > 100) {
      setQuickRegistrationError('Verifica el nombre, apellido y fecha de nacimiento del atleta.');
      return;
    }
    if (visibleQuickReview?.candidates.some(candidate => candidate.exact)) return;
    if (!reserveSelection(quickIntakeReservation)) {
      setQuickRegistrationError(selectionLimitMessage(selectionMaximum.current));
      return;
    }

    setEnviando(true);
    setQuickRegistrationError('');
    const datos: Record<keyof typeof formQuickAtleta, string | null> & { usuario_id?: string | null } = {
      ...formQuickAtleta, ...quickIdentity, telefono_emergencia: emergencyPhone, usuario_id: userId,
    };
    if (!datos.email || datos.email.trim() === '') datos.email = null;
    if (!datos.club || datos.club.trim() === '') datos.club = null;

    let reviewIntercepted = false;
    try {
      const { data, error } = await createStaffRecord<Athlete>('atletas', athleteCreation, datos, undefined, async () => {
        if (visibleQuickReview) return null;
        try {
          const review = await reviewStaffAthlete(quickIdentity);
          if (!needsIntakeReview(review)) return null;
          reviewIntercepted = true;
          setQuickReview(review);
          return 'Revisa las fichas existentes.';
        } catch (failure) {
          return failure instanceof Error ? failure.message : 'No se pudo verificar el padrón. Vuelve a intentar.';
        }
      });
      if (error && !reviewIntercepted) {
        setQuickRegistrationError(error.includes('atleta ya existe') ? error + ' Si la ficha no aparece, pide a administración que valide la inscripción.' : error);
        if (error.includes('atleta ya existe')) {
          try { setQuickReview(await reviewStaffAthlete(quickIdentity)); }
          catch { /* The server rejection remains visible. */ }
        }
      } else if (data) {
        // Release the quick-intake placeholder immediately before reserving the
        // real athlete ID, without yielding another selection a free slot.
        checkingParticipants.current.delete(quickIntakeReservation);
        setCheckingIds([...checkingParticipants.current]);
        const added = await agregarAtletaLista(data);
        if (!added) setUnselectedIntake({id:data.id,name:[data.nombre,data.apellido].filter(Boolean).join(' ')});
        quickDialog.current?.close();
        resetQuickRegistration();
        if (recargarDatos) recargarDatos();
      }
    } catch {
      setQuickRegistrationError('No se pudo confirmar el registro del atleta. Reintenta con los mismos datos.');
    } finally {
      checkingParticipants.current.delete(quickIntakeReservation);
      setCheckingIds([...checkingParticipants.current]);
      setEnviando(false);
    }
  };

  const paquete = (athleteId: string, index: number): 1 | 2 =>
    paquetesAtletas[athleteId] ?? (esRelevo && index > 0 && event.precio_2 ? 2 : 1);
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
  };

  const nuevaVenta = () => {
    setTicketOpen(false);
    setNextPackage(null);
    setBusquedaAtleta('');
    setSearchOffset(0);
    setAtletasSeleccionados([]);
    selectedParticipants.current.clear();setUnselectedIntake(null);
    setExistingFolios([]);setDuplicateNotice('');

    setPaquetesAtletas({});
    setEsRelevo(false);
    recargarDatos();
    resumeSearch();
  };

  return (
    <section className={`actv-reveal ${station.workspace}`} aria-labelledby="sale-title">
      <h2 id="sale-title" className="sr-only">Punto de venta</h2>
      <CajaCobros ticketOpen={ticketOpen} onAddParticipant={resumeSearch} eventId={event.id} userId={userId} cart={soldOut || exceedsCapacity || checkingIds.length ? null : carrito} participantNames={Object.fromEntries(atletasSeleccionados.map(athlete => [athlete.id, [athlete.nombre, athlete.apellido].filter(Boolean).join(' ')]))} estimate={totalEstimado} remainingCapacity={remainingCapacity} onLock={lockSelection} onNextSale={nuevaVenta} onReceipt={mostrarRecibo} onDuplicate={reviewDuplicate}
        ticket={<>
          {atletasSeleccionados.length > 0 && (
            <div className="actv-reveal">
              <div className={station.selectionHeading}>
                <h3 className="font-semibold" aria-live="polite">Ticket · {atletasSeleccionados.length}</h3>
                {!cobroEnCurso && atletasSeleccionados.length > 1 && <label className="actv-choice">
                  <input type="checkbox" checked={esRelevo} onChange={e => { setNextPackage(null); setEsRelevo(e.target.checked); setPaquetesAtletas({}); }}/>
                  <span>Relevo</span>
                </label>}
              </div>

              <div className={station.participantList}>
                {atletasSeleccionados.map((a, index) => {
                  const currentPkg = paquete(a.id, index);
                  const labelRelevo = index === 0 ? 'Capitán del relevo' : `Integrante ${index + 1} del relevo`;

                  return (
                    <div key={a.id} className={station.participantRow}>
                      <div className="flex items-center justify-between gap-2">
                        <div><p className="font-semibold text-slate-900">{a.nombre} {a.apellido}</p><p className="text-sm text-slate-600">{[a.talla_playera && "Talla " + a.talla_playera,a.telefono].filter(Boolean).join(" · ")}</p>
                          {esRelevo && <p className="mt-1 text-xs text-slate-600">{labelRelevo}</p>}
                        </div>
                        {!cobroEnCurso && <button data-actv-command="danger" data-actv-icon type="button" aria-label={`Quitar a ${a.nombre} ${a.apellido}`} onClick={() => {
                          selectedParticipants.current.delete(a.id);
                          setAtletasSeleccionados(rows => rows.filter(row => row.id !== a.id));
                          setPaquetesAtletas(previous => {
                            const next = {...previous};
                            delete next[a.id];
                            return next;
                          });
                          if (atletasSeleccionados.length <= 2) setEsRelevo(false);
                          if (atletasSeleccionados.length === 1) {
                            setNextPackage(null);
                            resumeSearch();
                          }
                        }}><X size={18} aria-hidden="true"/></button>}
                      </div>
                      {event.precio_2 && !cobroEnCurso ? <fieldset className={station.packOptions}>
                        <legend className="sr-only">Paquete de {a.nombre} {a.apellido}</legend>
                        <label className="actv-choice"><input type="radio" name={`pack-${a.id}`} checked={currentPkg === 1} onChange={() => setPaquetesAtletas(previous => ({ ...previous, [a.id]: 1 }))}/>
                          <span>{event.nombre_precio_1} · {formatMoney(Math.round(Number(event.precio_1) * 100))}</span></label>
                        <label className="actv-choice"><input type="radio" name={`pack-${a.id}`} checked={currentPkg === 2} onChange={() => setPaquetesAtletas(previous => ({ ...previous, [a.id]: 2 }))}/>
                          <span>{event.nombre_precio_2} · {formatMoney(Math.round(Number(event.precio_2) * 100))}</span></label>
                      </fieldset> : <p className="mt-2 text-sm tabular-nums text-slate-600">{currentPkg === 2 ? event.nombre_precio_2 : event.nombre_precio_1} · {formatMoney(Math.round(Number(currentPkg === 2 ? event.precio_2 : event.precio_1) * 100))}</p>}
                    </div>
                  );
                })}
              </div>
            </div>
          )}
        </>}
        saleBlock={exceedsCapacity ? `La disponibilidad cambió. Quita ${atletasSeleccionados.length-selectionLimit} participantes para continuar.` : soldOut ? 'No hay lugares disponibles para una nueva orden.' : checkingIds.length ? 'Consultando inscripciones existentes…' : undefined}
        onReprint={receipt => { setReceiptReprint(true); setTicketReciente(receipt); }}>
        <fieldset disabled={cobroEnCurso || soldOut && !atletasSeleccionados.length} className={`min-w-0 space-y-4 ${station.participants}`}>
          <div hidden={cobroEnCurso}>
            <fieldset hidden={!event.precio_2 && atletasSeleccionados.length > 0} className={station.catalog} disabled={soldOut || selectionAtLimit || Boolean(checkingIds.length)}>
              <legend>Paquete para agregar</legend>
              {([1, 2] as const).map(number => {
                if (number === 2 && !event.precio_2) return null;
                const label = number === 1 ? event.nombre_precio_1 : event.nombre_precio_2;
                const price = number === 1 ? event.precio_1 : event.precio_2;
                const selected = (nextPackage ?? (esRelevo && event.precio_2 ? 2 : 1)) === number;
                return <button type="button" key={number} aria-pressed={selected} onClick={() => {
                  setNextPackage(number);
                  participantSearch.current?.focus();
                }}>
                  <span>{label || 'Paquete ' + number}{selected && <Check size={18} aria-hidden="true"/>}</span>
                  <strong>{formatMoney(Math.round(Number(price) * 100))}</strong>
                </button>;
              })}
            </fieldset>
            <div className="flex flex-wrap items-end gap-2">
              <label className="grid min-w-0 flex-[1_1_13rem] gap-1 text-sm font-semibold text-slate-900">Agregar al ticket
                <input ref={participantSearch} type="search" aria-label="Buscar y agregar participantes" maxLength={120} placeholder="Nombre, teléfono o club" value={busquedaAtleta}
                  onKeyDown={e => {
                    if (e.key !== 'Enter' || e.nativeEvent.isComposing) return;
                    e.preventDefault();
                    if (e.repeat || selectionAtLimit || searchResult?.query !== athleteQuery || searchResult.total !== 1) return;
                    const match = searchResult.rows[0];
                    if (match && !selectedParticipants.current.has(match.id)) void agregarAtletaLista(match);
                  }}
                  onChange={e => {setBusquedaAtleta(e.target.value);setSearchOffset(0);}} className="actv-control"/>
              </label>
              <button data-actv-command="secondary" type="button" onClick={openQuickRegistration} disabled={selectionAtLimit}
               >
                <UserPlus size={17} aria-hidden="true"/> Nuevo atleta
              </button>
            </div>
            {unselectedIntake && <p role="status" className="mt-2 text-sm text-slate-700">La ficha de {unselectedIntake.name} está guardada en el padrón y no se agregó a la orden. Búscala para agregarla cuando haya espacio.</p>}
            {selectionAtLimit && <p role="status" className="mt-2 text-sm text-slate-700">{currentLimitMessage}</p>}
            {athleteQuery.length === 1 && <p className="mt-2 text-sm text-slate-600">Escribe al menos dos caracteres.</p>}
            {athleteQuery.length >= 2 && (searchResult?.query !== athleteQuery || searchResult.offset !== searchOffset ? (
              <p role="status" className="mt-2 text-sm text-slate-600">Buscando participantes…</p>
            ) : searchResult.error ? (
              <p role="alert" className="mt-2 text-sm text-red-900">No fue posible buscar. Cambia el texto para volver a consultar.</p>
            ) : searchResult.rows.length === 0 ? (
              <p role="status" className="mt-2 text-sm text-slate-600">Sin coincidencias.</p>
            ) : (
              <div className="mt-2">
                {sharedContactResults && <p data-console-shared-contact role="status"><strong>{searchResult.total} perfiles encontrados con ese teléfono</strong><span>Un teléfono puede pertenecer a una familia o equipo. Comprueba quién es cada participante y agrega los que necesitas.</span></p>}
              <ul aria-label="Resultados de participantes" className={station.searchResults}>
                {searchResult.rows.map(athlete => {
                  const added = atletasSeleccionados.some(selected => selected.id === athlete.id);
                  return <li key={athlete.id}>
                    <button data-actv-command="row" type="button" disabled={added || checkingIds.includes(athlete.id) || selectionAtLimit} onClick={() => void agregarAtletaLista(athlete)} className={station.searchResult}>
                      <span className={station.searchIdentity}><strong>{athlete.nombre} {athlete.apellido}</strong><small>{[athlete.telefono, athlete.talla_playera && 'Talla ' + athlete.talla_playera, athlete.club].filter(Boolean).join(' · ')}</small>{searchResult.rows.some(other => other.id !== athlete.id && sameAthleteName(other, athlete)) && athlete.fecha_nacimiento && <small>Nacimiento {athlete.fecha_nacimiento}</small>}</span>
                      {added ? <span className={station.searchAction}><Check size={18} aria-hidden="true"/>Agregado</span> : <span className={station.searchAction}><PlusCircle size={19} aria-hidden="true"/>{checkingIds.includes(athlete.id)?'Consultando…':'Agregar'}</span>}
                    </button>
                  </li>;
                })}
              </ul>
              {searchResult.total>20 && <div className={station.searchPager}>
                <button data-actv-command="text" type="button" disabled={searchOffset===0} onClick={()=>setSearchOffset(previous=>Math.max(0,previous-20))}>Anterior</button>
                <span>{searchOffset+1}–{Math.min(searchOffset+20,searchResult.total)} de {searchResult.total}</span>
                <button data-actv-command="text" type="button" disabled={searchOffset+20>=searchResult.total} onClick={()=>setSearchOffset(previous=>previous+20)}>Siguiente</button>
              </div>}
              </div>
            ))}
          </div>

          {duplicateNotice && <section className={station.duplicateNotice} aria-label="Inscripciones existentes">
            <p role="status">{duplicateNotice}</p>
            {existingFolios.length>0 && <ul>{existingFolios.map(registration=><li key={registration.id}>
              <strong>{registration.folio_asignado || 'Registro sin folio asignado'}</strong>
              {registration.folio_asignado && <button data-actv-command="secondary" type="button" disabled={receiptLoading} onClick={()=>void openExistingReceipt(registration.id)}><Printer size={16} aria-hidden="true" /> Ver recibo</button>}
            </li>)}</ul>}
            <button data-actv-command="text" type="button" onClick={()=>{setDuplicateNotice('');setExistingFolios([]);}}>Cerrar aviso</button>
          </section>}

          {atletasSeleccionados.length > 0 && <button data-actv-command="primary" className={station.goToPayment} type="button"
            aria-controls="caja-payment-panel" onClick={() => {
              setTicketOpen(true);
              requestAnimationFrame(() => document.getElementById('caja-payment-panel')?.focus());
            }}>
            <span>Ticket · {atletasSeleccionados.length}</span><span>{formatMoney(totalEstimado)} →</span>
          </button>}
        </fieldset>
      </CajaCobros>

      {showQuickRegister && (
        <dialog data-actv-window data-console-dialog="quick" ref={quickDialog} aria-labelledby="quick-registration-title" onClose={() => setShowQuickRegister(false)}
          onCancel={cancel => { if (enviando) cancel.preventDefault(); }}
          className={entry.dialog}>
          <header data-console-dialog-heading><div data-console-dialog-title><UserPlus size={23} aria-hidden="true" /><div><h3 id="quick-registration-title">Registro rápido de atleta</h3></div></div><button data-actv-command="secondary" data-console-dialog-close type="button" disabled={enviando} aria-label="Cerrar registro rápido" onClick={() => quickDialog.current?.close()}><X size={18} aria-hidden="true" /> Cerrar</button></header>
          {chooseDraft ? <div data-console-dialog-body className={station.draftChoice}>
              <h4>¿Qué ficha quieres abrir?</h4>
              <button type="button" data-actv-command="primary" onClick={startNewAthlete}>
                Empezar de cero
              </button>
              <p>{athleteQuery ? 'Nueva búsqueda: ' + athleteQuery : 'Ficha en blanco'}</p>
              <button type="button" data-actv-command="secondary" onClick={() => { setChooseDraft(false); setDraftSearch(athleteQuery); }}>
                Retomar
              </button>
              <p>Borrador de {draftName}</p>
            </div> : <form onSubmit={handleSubmitQuickAtleta} className={entry.form} aria-busy={enviando}>
            <div data-console-dialog-body className={entry.fields}>
              <fieldset disabled={enviando}>
                <legend className="sr-only">Datos personales</legend>
                <div className={entry.identity}>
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

              <fieldset disabled={enviando}>
                <legend className="sr-only">Contactos</legend>
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <div className="grid gap-1 text-sm font-semibold">
                    <label htmlFor="quick-athlete-phone">Teléfono del atleta</label>
                    <div className="grid grid-cols-[5rem_minmax(0,1fr)] gap-1">
                      <select className="actv-control" aria-label="Lada del teléfono del atleta" value={ladaTelefono} onChange={e => setLadaTelefono(e.target.value)}>
                        <option value="+52">+52</option><option value="+1">+1</option>
                      </select>
                      <input id="quick-athlete-phone" className="actv-control" required type="tel" inputMode="tel" autoComplete="tel-national" placeholder="10 dígitos" value={formQuickAtleta.telefono}
                        onChange={e => setFormQuickAtleta({ ...formQuickAtleta, telefono: e.target.value })}/>
                    </div>
                  </div>
                  <div className="grid gap-1 text-sm font-semibold">
                    <label htmlFor="quick-athlete-emergency">Teléfono de emergencia</label>
                    <div className="grid grid-cols-[5rem_minmax(0,1fr)] gap-1">
                      <select className="actv-control" aria-label="Lada del teléfono de emergencia" value={ladaEmergencia} onChange={e => setLadaEmergencia(e.target.value)}>
                        <option value="+52">+52</option><option value="+1">+1</option>
                      </select>
                      <input id="quick-athlete-emergency" className="actv-control" type="tel" inputMode="tel" required placeholder="10 dígitos" value={formQuickAtleta.telefono_emergencia}
                        onChange={e => setFormQuickAtleta({ ...formQuickAtleta, telefono_emergencia: e.target.value })}/>
                    </div>
                  </div>
                </div>
              </fieldset>

              <fieldset disabled={enviando}>
                <details data-console-disclosure>
                  <summary data-actv-disclosure>Club o equipo (opcional)</summary>
                  <label data-console-disclosure-body className="grid gap-1 text-sm font-semibold">Club o equipo
                    <select className="actv-control" value={formQuickAtleta.club} onChange={e => setFormQuickAtleta({ ...formQuickAtleta, club: e.target.value })}>
                      <option value="">Sin club</option>
                      {clubesDB.map((club, index) => <option key={index} value={club}>{club}</option>)}
                    </select>
                  </label>
                </details>
              </fieldset>

              <div className={entry.terms}>
                <label className="actv-choice">
                  <input type="checkbox" required disabled={enviando} checked={aceptoTerminos} onChange={e => setAceptoTerminos(e.target.checked)}/>
                  <span>Acepto Términos y Condiciones</span>
                </label>
                <p className="mt-2 text-sm text-slate-600">El corredor declara que asume los riesgos y se encuentra en condiciones óptimas.</p>
                <a href="/privacidad" target="_blank" rel="noopener noreferrer" className="underline underline-offset-2">Aviso de privacidad y derechos ARCO</a>
              </div>
              {visibleQuickReview && <AthleteIdentityReview review={visibleQuickReview} busy={enviando}
                onUse={athlete => void chooseExistingAthlete(athlete)}
                onSearchDirectory={() => {
                  setBusquedaAtleta(quickIdentity.nombre + ' ' + quickIdentity.apellido);
                  setSearchOffset(0);
                  quickDialog.current?.close();
                  participantSearch.current?.focus();
                }} searchLabel="Buscar por nombre" />}
              {quickRegistrationError && <p role="alert" className="actv-feedback rounded-lg bg-red-50 p-3 text-sm text-red-900">{quickRegistrationError}</p>}
              {!enviando && selectionAtLimit && <p role="status" className="text-sm text-slate-700">{selectionLimitMessage(selectionLimit)}</p>}
            </div>
            <footer className={entry.footer}>
              <span role="status">{enviando ? 'Validando…' : visibleQuickReview ? 'Revisa las coincidencias' : missingField ? 'Falta: ' + missingField : 'Datos completos'}</span>
              <button data-actv-command="primary" type="submit" disabled={enviando || !aceptoTerminos || selectionAtLimit || Boolean(visibleQuickReview?.candidates.some(candidate => candidate.exact))}
                className="w-full">
                {enviando ? 'Guardando atleta…' : visibleQuickReview && !visibleQuickReview.candidates.some(candidate => candidate.exact) ? 'Guardar como persona distinta' : 'Guardar y agregar a la orden'}
              </button>
            </footer>
          </form>}
        </dialog>
      )}

      {/* POPUP DE CONFIRMACIÓN DE VENTA NORMAL */}
      {ticketReciente && <SaleReceipt receipt={ticketReciente}
        onReviewFolio={ticketReciente.event_id === event.id && onReviewFolio ? folio => {
          setTicketReciente(null);
          onReviewFolio(folio);
        } : undefined} reprint={receiptReprint} onClose={() => {
          setTicketReciente(null);
          if (receiptReprint) resumeSearch();
        }} />}

    </section>
  );
}
