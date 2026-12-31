'use client';

import QRCode from 'react-qr-code';
import type { Session } from '@supabase/supabase-js';
import { ArrowLeft, ArrowRight, ArrowUpRight, CalendarDays, ChevronDown, ClipboardList, Globe, LayoutDashboard, LogOut, Menu, Plus, RefreshCw, Search, Settings, UserRound, WalletCards } from 'lucide-react';
import Link, { announceRouteNavigation } from '@/shared/ui/RouteLink';
import { useRouter } from 'next/navigation';
import { useEffect, useRef, useState, useSyncExternalStore, type FormEvent, type KeyboardEvent } from 'react';
import { AccountEntry } from '@/shared/auth/account-entry';
import RaceOwnerField from '@/features/event-operations/RaceOwnerField';
import { supabase } from '@/shared/supabase/client';
import { operationsStationPath } from '@/features/payments/actv-payment-paths';
import { raceConfigurationError, raceDateBounds, racePriceLimits, raceSlug, raceSlugPattern } from '@/features/event-operations/race-configuration';
import { goToStripe, paymentFunction, PaymentsError, type Race } from '../payments/payment-api';
import { registrationFromEvent } from '../registration/public-registration-policy';
import { ActvMasthead } from '../../shared/ui/actv-masthead';
import { actvDisplay } from '../../shared/ui/public-type';
import { PaymentAlert } from '../payments/payment-alert';
import styles from './organizers.module.css';
import { organizerNavigationEvent, organizerPaneFromHash, organizerPaneHashes, type OrganizerPane, type PublicationPane } from './organizer-panes';

const paymentInput = `actv-control ${styles.paymentInput}`;

type ConnectionState = {
  accountId?: string | null;
  onboardingUrl?: string;
  chargesEnabled?: boolean;
  payoutsEnabled?: boolean;
  detailsSubmitted?: boolean;
  onlineEnabled?: boolean;
  ready?: boolean;
  slug?: string | null;
  eventName?: string;
};
type PaymentProvider = 'stripe' | 'mercadopago';
type ProviderChange = {
  eventId: string;
  selected: PaymentProvider;
  previous: PaymentProvider | null;
  affected: { id: string; name: string; date: string; live_mode: boolean }[];
};
type OrganizerPaymentStatus = { is_payment_owner: boolean; provider_locked: boolean; provider: PaymentProvider | null; ready: boolean;
  online_enabled: boolean; live_mode: boolean };
function subscribeOrganizerPane(update: () => void) {
  window.addEventListener('hashchange', update);
  window.addEventListener('popstate', update);
  window.addEventListener(organizerNavigationEvent, update);
  return () => {
    window.removeEventListener('hashchange', update);
    window.removeEventListener('popstate', update);
    window.removeEventListener(organizerNavigationEvent, update);
  };
}

function subscribeMobilePaneLayout(update: () => void) {
  const mobile = window.matchMedia('(max-width: 800px)');
  mobile.addEventListener('change', update);
  return () => mobile.removeEventListener('change', update);
}

const isEventUuid = (value: string) => /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(value);
const raceDateFormat = new Intl.DateTimeFormat('es-MX', { dateStyle: 'medium', timeZone: 'UTC' });
function formatRaceDate(date: string | null) {
  if (!date) return 'Sin fecha';
  const value = new Date(date + 'T12:00:00Z');
  return Number.isNaN(value.valueOf()) ? 'Sin fecha' : raceDateFormat.format(value);
}
const searchable = (value: string) => value.normalize('NFD').replace(/\p{M}/gu, '').toLocaleLowerCase('es-MX');
const invalidOrganizerName = 'Escribe un nombre de organizador de 3 a 100 caracteres.';

type OrganizerEvent = { organizer_id: string; organizer_name: string; event_id: string; name: string; slug: string | null; date: string | null };
type RaceDetails = {
  venue: string | null;
  start_time: string | null;
  pickup_details: string | null;
  phase: 'scheduled' | 'postponed' | 'cancelled';
  sales_paused: boolean;
  image_url?: string | null;
};
type EventDetail = {
  can_publish: boolean;
  organizer_name: string;
  account_id?: string | null;
  event_name: string;
  online_enabled: boolean;
  ready: boolean;
  slug: string;
  date: string | null;
  distance: string | null;
  capacity: number | null;
  live_mode: boolean;
  public_details?: RaceDetails;
  online_relay_size?: number | null;
  relay_configuration_locked?: boolean;
};
type OrganizerHomeData = {
  application?: { name: string; status: 'pending' | 'declined' } | null;
  organizer_id: string | null;
  organizer_name: string | null;
  events: OrganizerEvent[];
};

function organizerHomeError(message: string, code: string | undefined) {
  if (code === '23505') return 'Esa dirección ya pertenece a otra carrera.';
  if (code === '42501') return 'Tu cuenta no tiene permiso para realizar este cambio.';
  return message;
}

function pendingRaceIdentity(key: string) {
  try {
    const value = sessionStorage.getItem(key);
    return value && isEventUuid(value) ? value : null;
  } catch { return null; }
}

function RegistrationLink({ slug }: { slug: string }) {
  const [message, setMessage] = useState('');
  const [address, setAddress] = useState('');
  return <details className={styles.registrationLink} onToggle={e => {
    if (e.currentTarget.open) setAddress(new URL('/carreras/' + encodeURIComponent(slug) + '#registration-options', window.location.origin).href);
    setMessage('');
  }}>
    <summary>QR de inscripción</summary>
    {address && <>
      <div role="img" aria-label="QR de inscripción pública"><QRCode size={172} value={address} /></div>
      <a href={address} target="_blank" rel="noopener noreferrer">Abrir inscripción ↗</a>
      <button data-actv-command="secondary" type="button" onClick={async () => {
        try {
          await navigator.clipboard.writeText(address);
          setMessage('Enlace copiado.');
        } catch {
          setMessage('No se pudo copiar. Abre la inscripción para copiar la dirección.');
        }
      }}>Copiar enlace</button>
      <span role="status">{message}</span>
    </>}
  </details>;
}

function OrganizerHome({ userId }: { userId: string }) {
  const router = useRouter();
  const attemptKey = `actv-organizer-draft:${userId}`;
  const [pendingId, setPendingId] = useState(() => pendingRaceIdentity(attemptKey));
  const createIdentity = useRef(pendingId ?? '');
  const submitting = useRef(false);
  const [canPublishDraft, setCanPublishDraft] = useState(false);
  const [profile, setProfile] = useState<OrganizerHomeData | null>(null);
  const [organizerName, setOrganizerName] = useState('');
  const [eventName, setEventName] = useState('');
  const [createOpen, setCreateOpen] = useState(Boolean(pendingId));
  const [raceQuery, setRaceQuery] = useState('');
  const raceNameField = useRef<HTMLInputElement>(null);
  const [eventSlug, setEventSlug] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [refresh, setRefresh] = useState(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const { min: earliestRaceDate, max: latestRaceDate } = raceDateBounds();
  const savedDraft = profile?.events.find(race => race.event_id === pendingId);
  const showCreate = !savedDraft && (createOpen || profile?.events.length === 0);
  const search = searchable(raceQuery.trim());
  const races = (profile?.events ?? []).filter(race => searchable([race.name, race.organizer_name, race.date, formatRaceDate(race.date)].join(' ')).includes(search)).sort((a,b) => {
    const dateA = a.date ?? '';
    const dateB = b.date ?? '';
    const upcomingA = dateA >= earliestRaceDate;
    const upcomingB = dateB >= earliestRaceDate;
    return upcomingA === upcomingB ? (upcomingA ? dateA.localeCompare(dateB) : dateB.localeCompare(dateA)) : upcomingA ? -1 : 1;
  });

  const raceGroups = new Map<string, OrganizerEvent[]>();
  for (const race of races) {
    const date = race.date ?? '';
    const group = raceGroups.get(date) ?? [];
    group.push(race);
    raceGroups.set(date, group);
  }
  const dateGroups = [
    { label: 'Próximas carreras', groups: [...raceGroups].filter(([date]) => date >= earliestRaceDate) },
    { label: 'Carreras anteriores', archive: true, groups: [...raceGroups].filter(([date]) => date < earliestRaceDate) },
  ];

  useEffect(() => {
    if (createOpen) raceNameField.current?.focus();
  }, [createOpen]);

  useEffect(() => {
    const controller = new AbortController();
    async function load() {
      try {
        const { data, error } = await supabase.rpc('actv_organizer_events').abortSignal(controller.signal);
        if (controller.signal.aborted) return;
        if (error || !data) {
          setProfile(null);
          setError('No se pudieron cargar tus eventos.');
          return;
        }
        setProfile(data as OrganizerHomeData);
      } catch {
        if (!controller.signal.aborted) {
          setProfile(null);
          setError('No se pudieron cargar tus eventos.');
        }
      } finally {
        if (!controller.signal.aborted) setLoading(false);
      }
    }
    void load();
    return () => controller.abort();
  }, [refresh]);

  function reload() {
    setError('');
    setLoading(true);
    setRefresh((value) => value + 1);
  }

  function openDraft(id: string) {
    try {
      if (pendingRaceIdentity(attemptKey) === id) sessionStorage.removeItem(attemptKey);
    } catch { /* The same request remains available in memory. */ }
    createIdentity.current = '';
    setPendingId(null);
    const destination = '/organizadores?evento=' + encodeURIComponent(id);
    announceRouteNavigation(destination);
    router.push(destination);
  }

  async function signup(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (submitting.current) return;
    const name = organizerName.trim();
    if (name.length < 3 || name.length > 100) {
      setError(invalidOrganizerName);
      return;
    }
    submitting.current = true;
    setBusy(true);
    setError('');
    try {
      const { data, error } = await supabase.rpc('actv_organizer_signup', { p_name: name });
      if (error || !data) {
        if (error?.code === '42501') setError('Confirma tu correo para continuar.');
        else if (error?.code === '22023') setError(invalidOrganizerName);
        else setError('No se pudo guardar el perfil de organizador.');
        return;
      }
      setNotice('');
      reload();
    } catch {
      setError('No se pudo guardar el perfil de organizador.');
    } finally {
      submitting.current = false;
      setBusy(false);
    }
  }

  async function createEvent(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (submitting.current) return;
    const form = new FormData(event.currentTarget);
    const name = eventName.trim();
    const slug = (eventSlug ?? raceSlug(name)).trim();
    const date = String(form.get('date'));
    const price = Number(form.get('price'));
    const capacity = Number(form.get('capacity'));
    const distance = String(form.get('distance') ?? '').trim() || 'Por confirmar';
    const mode = canPublishDraft ? String(form.get('mode') ?? '') : 'test';
    const values = {name,date,slug,price,capacity,distance,package_name:'Individual',mode,online_enabled:false,folio_start:1};
    const validation = raceConfigurationError(values,true);
    if (validation) { setError(validation); return; }

    submitting.current = true;
    createIdentity.current ||= crypto.randomUUID();
    setPendingId(createIdentity.current);
    try { sessionStorage.setItem(attemptKey, createIdentity.current); }
    catch { /* Preserve the request in memory when session storage is unavailable. */ }
    setBusy(true);
    setError('');
    try {
      const { data, error } = await supabase.rpc('actv_create_race_draft_once', {
        p_event_id: createIdentity.current,
        p_values: { organizer_id: String(form.get('organizer_id')), name, date, slug, price, capacity, distance, package_name: values.package_name,
          live_mode: mode === 'live', online_enabled: false, folio_start: 1 },
      });
      const saved = data as {event_id?: string; created?: boolean} | null;
      const eventId = saved?.event_id;
      if (error || !eventId || !isEventUuid(eventId) || eventId !== createIdentity.current) {
        setError(organizerHomeError('No pudimos confirmar el borrador. Consulta el guardado anterior o corrige los datos para volver a intentar.', error?.code));
        return;
      }
      if (saved?.created === false) {
        // The existing values win when a committed response was lost.
        reload();
        return;
      }
      openDraft(eventId);
    } catch {
      setError('No pudimos confirmar el borrador. Puedes consultar el guardado anterior.');
    } finally {
      submitting.current = false;
      setBusy(false);
    }
  }

  return (
    <div className={styles.workspace} aria-busy={loading}>
      {loading && <p role="status">Cargando tus carreras…</p>}
      {error && (
        <>
          <PaymentAlert>{error}</PaymentAlert>
          {!profile && <button data-actv-command="text" type="button" onClick={reload}>Reintentar</button>}
        </>
      )}
      {notice && <p role="status" className={styles.notice}>{notice}</p>}
      {profile && !profile.organizer_id && profile.application?.status === 'pending' && (
        <section className={styles.signup} aria-labelledby="application-title">
          <h2 id="application-title" className={styles.heading}>Solicitud en revisión</h2>
          <p className={styles.muted}>ACTV revisará el acceso para {profile.application.name}. Podrás crear carreras cuando se apruebe.</p>
          <button data-actv-command="secondary" type="button" disabled={loading} onClick={reload}>Consultar estado</button>
        </section>
      )}
      {profile && !profile.organizer_id && profile.application?.status !== 'pending' && (
        <section className={styles.signup} data-editorial-reveal aria-labelledby="organizer-profile-title">
          <form onSubmit={signup} className={styles.fields}>
            <div>
              <h2 id="organizer-profile-title" className={styles.heading} data-editorial-enter>Solicita acceso de organizador</h2>
              <p className={styles.muted}>{profile.application?.status === 'declined' ? 'ACTV no aprobó la solicitud anterior. Revisa los datos antes de volver a enviarla.' : 'ACTV revisará la solicitud antes de habilitar tus carreras y cobros.'}</p>
            </div>
            <label>Nombre del equipo, club u organizador
              <input className={paymentInput} autoComplete="organization" value={organizerName} minLength={3} maxLength={100}
                onChange={(event) => setOrganizerName(event.target.value)} required disabled={busy || loading} />
            </label>
            <button data-actv-command="primary" type="submit" disabled={busy || loading}>
              {busy ? 'Guardando…' : 'Enviar solicitud a ACTV'} <ArrowRight size={16} aria-hidden="true" />
            </button>
          </form>
        </section>
      )}
      {profile?.organizer_id && (
        <>
        {pendingId && <div className={styles.notice} role="status">
          {savedDraft ? <>
            <p>El borrador de {savedDraft.name} ya se guardó.</p>
            <p>Se conservó la versión anterior. Revisa sus datos antes de publicar.</p>
            <button data-actv-command="primary" type="button" onClick={() => openDraft(savedDraft.event_id)}>Abrir carrera <ArrowRight size={16} aria-hidden="true" /></button>
          </> : <>
            <p>Hay un borrador pendiente de confirmar. Consulta el guardado anterior antes de preparar otra carrera.</p>
            <button data-actv-command="secondary" type="button" disabled={busy || loading} onClick={reload}>Consultar guardado <RefreshCw size={16} aria-hidden="true" /></button>
          </>}
        </div>}
        <div className={styles.homeGrid} data-create-open={showCreate}>
          <section aria-labelledby="organizer-events-title" className={styles.list} data-editorial-reveal>
            <div className={styles.listHeading}>
              <div>
                <h2 id="organizer-events-title" className={styles.heading} data-editorial-enter>Carreras registradas</h2>
              </div>
              {profile.events.length > 0 && !savedDraft && <button type="button" data-actv-command={showCreate ? 'text' : 'primary'}
                aria-expanded={showCreate} aria-controls="nueva-carrera" disabled={busy || loading} onClick={() => setCreateOpen(open => !open)}>
                {!showCreate && <Plus size={16} aria-hidden="true" />}{showCreate ? 'Cerrar formulario' : 'Nueva carrera'}
              </button>}
            </div>
            {profile.events.length === 0 ? (
              <p className={styles.empty}>Todavía no has creado carreras.</p>
            ) : (
              <>
                {profile.events.length > 1 && <label className={styles.raceSearch}>
                  <Search size={18} aria-hidden="true" />
                  <input className={paymentInput} type="search" placeholder="Buscar carrera o fecha" aria-label="Buscar carrera o fecha"
                    value={raceQuery} onChange={event => setRaceQuery(event.target.value)} maxLength={120} />
                </label>}
                {races.length === 0 && <p className={styles.empty}>No encontramos carreras con esa búsqueda.</p>}
                {dateGroups.filter(period => period.groups.length > 0).map(period => {
                  const count = period.groups.reduce((total, [, entries]) => total + entries.length, 0);
                  const content = <>
                    {period.groups.map(([date, entries]) => (
                      <div className={styles.raceDateGroup} key={date}>
                        <div className={styles.raceDateHeading}>
                          {date ? <time dateTime={date}>{formatRaceDate(date)}</time> : <span>Sin fecha</span>}
                          {entries.length > 1 && <span>{entries.length} registros de carrera</span>}
                        </div>
                        <ul className={styles.groupedRaces} role="list">
                          {entries.map(race => (
                            <li key={race.event_id}>
                              <Link href={'/organizadores?evento=' + encodeURIComponent(race.event_id)} className={styles.raceNameLink}
                                aria-label={race.name} aria-describedby={'race-team-' + race.event_id}>
                                <span><span>{race.name}</span>{race.organizer_name && <small id={'race-team-' + race.event_id} className={styles.muted}> · {race.organizer_name}</small>}</span><ArrowUpRight size={16} aria-hidden="true" />
                              </Link>
                              <Link data-actv-command="secondary" href={operationsStationPath(race.event_id)}
                                aria-label={'Folios de ' + race.name}><ClipboardList size={16} aria-hidden="true" /> Folios</Link>
                            </li>
                          ))}
                        </ul>
                      </div>
                    ))}
                  </>;
                  return period.archive ? (
                    <details key={search} className={styles.racePeriod} open={Boolean(search)}>
                      <summary>{period.label} <span>{count}</span></summary>
                      {content}
                    </details>
                  ) : (
                    <section className={styles.racePeriod} key={period.label} aria-label={period.label}>
                      <h3>{period.label} <span>{count}</span></h3>
                      {content}
                    </section>
                  );
                })}
              </>
            )}
          </section>
          <form onSubmit={createEvent} className={styles.createForm + ' ' + styles.fields} id="nueva-carrera" hidden={!showCreate}
            onInvalid={event => {
              const disclosure = (event.target as HTMLElement).closest('details');
              if (disclosure) disclosure.open = true;
            }}>
            <div>
              <h2 className={styles.heading}>{profile.events.length ? 'Nueva carrera' : 'Crea tu primera carrera'}</h2>
              <p className={styles.muted}>{pendingId ? 'Vuelve a introducir los datos del borrador pendiente para confirmar la misma carrera.' : 'Guarda el borrador antes de abrir las inscripciones.'}</p>
            </div>
            <RaceOwnerField onPublishChange={setCanPublishDraft} />
            <label>Nombre de la carrera
              <input ref={raceNameField} className={paymentInput} value={eventName} onChange={(event) => setEventName(event.target.value)}
                minLength={3} maxLength={100} required disabled={busy || loading} />
            </label>
            <div className={styles.fieldGrid}>
              <label>Fecha del evento
                <input className={paymentInput} name="date" type="date" min={earliestRaceDate} max={latestRaceDate} required disabled={busy || loading} />
              </label>
              <label>Distancia (opcional)
                <input className={paymentInput} name="distance" placeholder="Ej. 5 km" maxLength={45} disabled={busy || loading} />
              </label>
              <label>Precio por folio (MXN)
                <input className={paymentInput} name="price" type="number" min={racePriceLimits.min} max={racePriceLimits.max} step="0.01"
                  inputMode="decimal" required disabled={busy || loading} />
              </label>
              <label>Cupo de personas
                <input className={paymentInput} name="capacity" type="number" min="1" max="20000" step="1"
                  inputMode="numeric" required disabled={busy || loading} />
              </label>
            </div>
            {canPublishDraft ? (
            <fieldset disabled={busy || loading}>
              <legend>Entorno de cobro</legend>
              <p className={styles.muted}>Usa Pruebas para preparar y verificar la carrera sin cobros reales.</p>
              <div data-console-radio-group>
                <label><input type="radio" name="mode" value="test" required /> Pruebas</label>
                <label><input type="radio" name="mode" value="live" /> Real</label>
              </div>
            </fieldset>
            ) : <p className={styles.muted}>El borrador se guardará en pruebas, con las inscripciones cerradas.</p>}
            <details className={styles.address} data-console-disclosure>
              <summary data-actv-disclosure><Globe size={19} aria-hidden="true" /> Editar dirección de inscripción</summary>
              <label data-console-disclosure-body>Enlace público de la carrera
                <input className={paymentInput} value={eventSlug ?? raceSlug(eventName)}
                  onChange={(event) => setEventSlug(event.target.value)} placeholder="mi-carrera"
                  autoCapitalize="none" spellCheck={false} minLength={2} maxLength={80} disabled={busy || loading}
                  aria-describedby="race-link-hint" />
                <span id="race-link-hint" className={styles.muted}>/carreras/{eventSlug || raceSlug(eventName) || 'mi-carrera'}</span>
              </label>
            </details>
            <button data-actv-command="primary" type="submit" disabled={busy || loading}>
              {busy ? 'Guardando…' : pendingId ? 'Confirmar borrador' : 'Crear borrador'} <ArrowRight size={17} aria-hidden="true" />
            </button>
          </form>
        </div>
        </>
      )}
    </div>
  );
}

export default function Organizers({ initialEventId, shouldResume, mercadoPagoReturn, linkFailed, initialPublication, initialSection }: {
  initialEventId: string;
  shouldResume: boolean;
  initialPublication?: boolean;
  initialSection?: string;
  mercadoPagoReturn?: 'conectado' | 'error';
  linkFailed?: boolean;
}) {
  const [session, setSession] = useState<Session | null | undefined>(undefined);
  const activeUser = useRef<string | null>(null);
  const eventId = initialEventId;
  const [slug, setSlug] = useState('');
  const [connection, setConnection] = useState<ConnectionState | null>(null);
  const [paymentStatus, setPaymentStatus] = useState<OrganizerPaymentStatus | null>(null);
  const [providerDraft, setProviderDraft] = useState<PaymentProvider | null>(null);
  const [providerChange, setProviderChange] = useState<ProviderChange | null>(null);
  const [providerLoading, setProviderLoading] = useState(true);
  const [providerError, setProviderError] = useState(false);
  const [detail, setDetail] = useState<EventDetail | null>(null);
  const [relayDraft, setRelayDraft] = useState('');
  const relayBaseline = useRef<{ size: string; locked: EventDetail['relay_configuration_locked'] } | null>(null);
  const [detailError, setDetailError] = useState('');
  const [detailRefresh, setDetailRefresh] = useState(0);
  const [busy, setBusy] = useState(false);
  const [signingOut, setSigningOut] = useState(false);
  const [error, setError] = useState('');
  const [feedback, setFeedback] = useState<{ target: 'logistics' | 'stripe' | 'registration' | 'provider'; text: string; error?: boolean } | null>(null);
  const viewingEvent = isEventUuid(initialEventId);
  const [editingLogistics, setEditingLogistics] = useState(false);
  const [logisticsBaseline, setLogisticsBaseline] = useState<RaceDetails>();
  const [logisticsDraft, setLogisticsDraft] = useState({ venue: '', start_time: '', pickup_details: '' });
  const [editingAddress, setEditingAddress] = useState(false);
  const [registrationChange, setRegistrationChange] = useState<'open' | 'close' | null>(null);
  const [mobileMenu, setMobileMenu] = useState(false);
  const paneHash = useSyncExternalStore(subscribeOrganizerPane, () => window.location.hash, () => '');
  const legacyPane = mercadoPagoReturn || shouldResume ? 'stripe' : initialPublication ? 'publish' : 'summary';
  const fallbackPane = organizerPaneFromHash(initialSection ? '#' + initialSection : '', legacyPane);
  const editorial = detail?.can_publish !== true;
  const requestedPane = organizerPaneFromHash(paneHash, fallbackPane);
  const selectedPane = editorial && (requestedPane === 'publish' || requestedPane === 'stripe') ? 'summary' : requestedPane;
  const publicationPane = selectedPane === 'summary' ? null : selectedPane;
  const mobilePaneLayout = useSyncExternalStore(subscribeMobilePaneLayout, () => window.matchMedia('(max-width: 800px)').matches, () => false);
  const horizontalPaneLayout = mobilePaneLayout && !mobileMenu;
  const paneButtons = useRef<Partial<Record<OrganizerPane, HTMLButtonElement | null>>>({});
  const paneBack = useRef<HTMLButtonElement>(null);
  const overviewHeading = useRef<HTMLHeadingElement>(null);
  const logisticsButton = useRef<HTMLButtonElement>(null);
  const venueField = useRef<HTMLInputElement>(null);
  const addressButton = useRef<HTMLButtonElement>(null);
  const addressField = useRef<HTMLInputElement>(null);
  const registrationButton = useRef<HTMLButtonElement>(null);
  const confirmationTitle = useRef<HTMLHeadingElement>(null);
  const feedbackAlert = useRef<HTMLParagraphElement>(null);
  const returnParams = new URLSearchParams();
  if (viewingEvent) returnParams.set('evento', initialEventId);
  if (shouldResume) returnParams.set('reanudar', '1');
  if (initialPublication) returnParams.set('inscripcion', '1');
  if (mercadoPagoReturn) returnParams.set('mercadopago', mercadoPagoReturn);
  if (viewingEvent && (paneHash === organizerPaneHashes[selectedPane] || initialSection)) returnParams.set('seccion', organizerPaneHashes[selectedPane].slice(1));
  const returnPath = returnParams.size ? '/organizadores?' + returnParams : '/organizadores';

  useEffect(() => {
    const { data } = supabase.auth.onAuthStateChange((_event, current) => {
      const nextUser = current?.user.id ?? null;
      if (activeUser.current !== nextUser) {
        activeUser.current = nextUser;
        setDetail(null);
        setConnection(null);
        setPaymentStatus(null);
        setProviderDraft(null);
        setProviderChange(null);
        setDetailError('');
        setProviderError(false);
        setProviderLoading(true);
        setFeedback(null);
        setError('');
        setEditingLogistics(false);
        setLogisticsDraft({ venue: '', start_time: '', pickup_details: '' });
        setLogisticsBaseline(undefined);
        relayBaseline.current = null;
        setRelayDraft('');
        setEditingAddress(false);
        setRegistrationChange(null);
      }
      setSession(current);
    });
    return () => data.subscription.unsubscribe();
  }, []);

  useEffect(() => {
    if (!session?.user.id || !isEventUuid(initialEventId)) return;
    const controller = new AbortController();
    async function load() {
      try {
        // Both reads enforce event access. Only publish provider data after the detail confirms publishing rights.
        const provider = Promise.resolve(supabase.rpc('actv_organizer_payment_status', { p_event_id: initialEventId })
          .abortSignal(controller.signal)).catch(() => null);
        const { data, error } = await supabase.rpc('actv_organizer_event_detail', { p_event_id: initialEventId }).abortSignal(controller.signal);
        if (controller.signal.aborted) return;
        if (error || !data) {
          setDetail(null);
          setConnection(null);
          setPaymentStatus(null);
          setProviderLoading(false);
          setDetailError(error?.code === '42501' ? 'Tu cuenta no tiene acceso a esta carrera.' : 'No se pudo cargar esta carrera.');
          if (error?.code === '42501' || (!data && !error)) {
            setEditingLogistics(false);
            setLogisticsDraft({ venue: '', start_time: '', pickup_details: '' });
            setLogisticsBaseline(undefined);
            setEditingAddress(false);
            setSlug('');
            setRegistrationChange(null);
            setProviderChange(null);
            setProviderDraft(null);
            setFeedback(null);
            relayBaseline.current = null;
            setRelayDraft('');
          }
          return;
        }
        const result = data as EventDetail;
        setDetail(result);
        const nextRelay = { size: result.online_relay_size?.toString() ?? '', locked: result.relay_configuration_locked };
        if (!relayBaseline.current || relayBaseline.current.size !== nextRelay.size || relayBaseline.current.locked !== nextRelay.locked) {
          setRelayDraft(nextRelay.size);
          relayBaseline.current = nextRelay;
        } else {
          setRelayDraft(current => current && Number(current) > Math.min(20, result.capacity ?? 20) ? nextRelay.size : current);
        }
        if (result.can_publish !== true) {
          setConnection(null);
          setProviderDraft(null);
          setProviderChange(null);
          setRegistrationChange(null);
          setEditingAddress(false);
          setPaymentStatus(null);
          setProviderLoading(false);
          setProviderError(false);
          setDetailError('');
          return;
        }
        setConnection({
          accountId: result.account_id, ready: result.ready,
          onlineEnabled: result.online_enabled, slug: result.slug, eventName: result.event_name,
        });
        setDetailError('');
        try {
          const resultProvider = await provider;
          if (controller.signal.aborted) return;
          const status = resultProvider?.data as OrganizerPaymentStatus | null;
          const valid = resultProvider && !resultProvider.error && status && [null, 'stripe', 'mercadopago'].includes(status.provider)
            && typeof status.is_payment_owner === 'boolean' && typeof status.provider_locked === 'boolean'
            && typeof status.ready === 'boolean' && typeof status.online_enabled === 'boolean'
            && status.live_mode === result.live_mode;
          setPaymentStatus(valid ? status : null);
          setProviderDraft(valid ? status.provider : null);
          setProviderChange(null);
          setProviderError(!valid);
        } catch {
          if (controller.signal.aborted) return;
          setPaymentStatus(null);
          setProviderError(true);
        } finally {
          if (!controller.signal.aborted) setProviderLoading(false);
        }
      } catch {
        if (controller.signal.aborted) return;
        setDetail(null);
        setConnection(null);
        setPaymentStatus(null);
        setProviderLoading(false);
        setDetailError('No se pudo cargar esta carrera.');
      }
    }
    void load();
    return () => controller.abort();
  }, [detailRefresh, initialEventId, session?.user.id]);

  useEffect(() => { if (editingLogistics) venueField.current?.focus(); }, [editingLogistics]);
  useEffect(() => { if (editingAddress) addressField.current?.focus(); }, [editingAddress]);
  useEffect(() => { if (registrationChange) confirmationTitle.current?.focus(); }, [registrationChange]);
  useEffect(() => { if (feedback?.error) feedbackAlert.current?.focus(); }, [feedback]);

  function organizerError(cause: unknown) {
    return cause instanceof PaymentsError && (cause.status === 403 || cause.status === 404)
      ? 'Tu cuenta no tiene acceso a este evento o el evento no existe.'
      : 'No se pudo actualizar la información. Intenta de nuevo.';
  }

  async function signOut() {
    setSigningOut(true);
    setError('');
    setFeedback(null);
    try {
      const { error } = await supabase.auth.signOut({ scope: 'local' });
      if (error) throw error;
      setSession(null);
      setConnection(null);
      setPaymentStatus(null);
      setProviderLoading(true);
      setProviderError(false);
      setDetail(null);
      setDetailError('');
      setSlug('');
      setEditingLogistics(false);
      setLogisticsDraft({ venue: '', start_time: '', pickup_details: '' });
      setLogisticsBaseline(undefined);
      relayBaseline.current = null;
      setRelayDraft('');
      setEditingAddress(false);
      setRegistrationChange(null);
    } catch {
      setError('No se pudo cerrar la sesión. Intenta de nuevo.');
    } finally {
      setSigningOut(false);
    }
  }

  async function stripeAction(action: 'status' | 'onboard') {
    if (!providerVerified || !paymentStatus.is_payment_owner || paymentStatus.provider !== 'stripe' || busy || signingOut) return;
    if (!isEventUuid(eventId.trim())) { setError('Escribe el ID del evento.'); return; }
    setBusy(true);
    setFeedback(null);
    try {
      const result = await paymentFunction<ConnectionState>('actv-organizer-connect', { action, eventId: eventId.trim() });
      if (action === 'onboard' && result.onboardingUrl) goToStripe(result.onboardingUrl, 'onboarding');
      setConnection(result);
      if (action === 'status') setFeedback({ target: 'stripe', text: result.ready ? 'Conexión verificada.' : 'Stripe todavía requiere información.' });
    } catch (cause) {
      setFeedback({ target: 'stripe', text: organizerError(cause), error: true });
    } finally {
      setBusy(false);
    }
  }

  async function chooseProvider(provider: PaymentProvider, confirmation?: ProviderChange) {
    if (!providerVerified || !paymentStatus.is_payment_owner || paymentStatus.provider_locked || busy || signingOut) return;
    setBusy(true); setError(''); setFeedback(null);
    setRegistrationChange(null);
    try {
      let change = confirmation;
      if (!change) {
        const { data, error } = await supabase.rpc('actv_preview_organizer_payment_provider', {
          p_event_id: eventId, p_provider: provider,
        });
        if (error || !data) throw error ?? new Error('Missing provider preview');
        change = { eventId, selected: provider, previous: data.provider, affected: data.affected_races };
        if (change.affected.length) {
          setProviderChange(change);
          return;
        }
      }
      if (change.eventId !== eventId || change.selected !== provider) {
        setProviderChange(null);
        return;
      }
      const { error } = await supabase.rpc('actv_set_organizer_payment_provider_guarded', {
        p_event_id: eventId, p_provider: provider, p_expected_provider: change.previous,
        p_confirm_unavailable: change.affected.map(race => race.id),
      });
      if (error) throw error;
      setProviderChange(null);
      setFeedback({ target: 'provider', text: 'Proveedor actualizado para esta carrera. Consultando la conexión.' });
      reloadProvider();
    } catch {
      setProviderChange(null);
      setError('No se confirmó el cambio. Revisa los pagos de esta carrera y la conexión antes de reintentar.');
      reloadProvider();
    } finally { setBusy(false); }
  }


  async function connectMercadoPago() {
    if (!session?.access_token || !providerVerified || !paymentStatus.is_payment_owner || !usesMercadoPago || busy || signingOut) return;
    setBusy(true); setError('');
    try {
      const response = await fetch('/api/mercadopago/start', { method: 'POST',
        headers: { authorization: `Bearer ${session.access_token}`, 'content-type': 'application/json' },
        body: JSON.stringify({ eventId }), cache: 'no-store' });
      if (!response.ok) throw new Error('connection_failed');
      const data = await response.json();
      const url = typeof data.authorizationUrl === 'string' ? URL.parse(data.authorizationUrl) : null;
      if (url?.origin !== 'https://auth.mercadopago.com.mx' || url.pathname !== '/authorization') throw new Error('invalid_redirect');
      window.location.assign(url.href);
    } catch { setError('No se pudo iniciar la conexión con Mercado Pago.'); setBusy(false); }
  }

  async function configureRegistration(onlineEnabled: boolean | null, address?: string) {
    if (busy || signingOut || (onlineEnabled !== null && !providerVerified)) return;
    setBusy(true);
    setFeedback(null);
    try {
      if (usesMercadoPago && onlineEnabled !== null) {
        const { data, error } = await supabase.rpc('actv_mp_configure_event', { p_event_id: eventId, p_enabled: onlineEnabled });
        if (error || !data) throw error ?? new Error('Missing registration status');
        setPaymentStatus(data as OrganizerPaymentStatus);
        setFeedback({ target: 'registration', text: onlineEnabled ? 'Se abrieron las inscripciones de prueba.' : 'Se cerraron las inscripciones en línea.' });
        setRegistrationChange(null);
        reloadProvider();
        requestAnimationFrame(() => registrationButton.current?.focus());
        return;
      }
      const { data, error: configError } = await supabase.rpc('actv_configure_event', {
        p_event_id: eventId, p_online_enabled: onlineEnabled,
        ...(address ? { p_slug: address } : {}),
      });
      if (configError || !data) {
        setFeedback({ target: 'registration', error: true, text: configError?.code === '23505' ? 'Esa dirección ya pertenece a otra carrera.'
          : configError?.message === 'La edición ya tiene obligaciones; conserva nombre, fecha, dirección y entorno' ? 'La dirección ya no se puede cambiar porque esta carrera tiene pedidos o inscripciones.'
          : 'No se confirmó el cambio. Revisa la conexión y el estado de la carrera antes de reintentar.' });
        if (onlineEnabled !== null) {
          setRegistrationChange(null);
          reloadProvider();
        }
        return;
      }
      setConnection((current) => ({
        ...current, onlineEnabled: data.online_enabled, slug: data.slug ?? current?.slug,
        ready: data.ready ?? current?.ready, eventName: data.event_name ?? current?.eventName,
      }));
      setFeedback({ target: 'registration', text: address ? 'Dirección guardada.' : data.online_enabled
        ? (detail?.live_mode ? 'Se abrieron las inscripciones en línea.' : 'Se abrieron las inscripciones de prueba.')
        : 'Se cerraron las inscripciones en línea.' });
      if (address) {
        setEditingAddress(false);
        requestAnimationFrame(() => addressButton.current?.focus());
      } else {
        setRegistrationChange(null);
        reloadProvider();
        requestAnimationFrame(() => registrationButton.current?.focus());
      }
    } catch {
      setFeedback({ target: 'registration', text: 'No se confirmó el cambio. Vuelve a consultar el estado antes de reintentar.', error: true });
      if (onlineEnabled !== null) {
        setRegistrationChange(null);
        reloadProvider();
      }
    } finally {
      setBusy(false);
    }
  }

  function saveAddress(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const address = slug.trim();
    if (address.length < 2 || address.length > 80 || isEventUuid(address) || !raceSlugPattern.test(address)) {
      setFeedback({ target: 'registration', text: 'Usa de 2 a 80 caracteres con letras minúsculas, números y guiones.', error: true });
      return;
    }
    void configureRegistration(null, address);
  }

  async function saveLogistics(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy || !logisticsBaseline) return;
    const form = new FormData(event.currentTarget);
    setBusy(true);
    setFeedback(null);
    try {
      const { data, error: saveError } = await supabase.rpc('actv_save_race_logistics_guarded', {
        p_expected: {venue:logisticsBaseline.venue,start_time:logisticsBaseline.start_time,pickup_details:logisticsBaseline.pickup_details},
        p_event_id: eventId,
        p_venue: String(form.get('venue') ?? ''),
        p_start_time: String(form.get('start_time') ?? ''),
        p_pickup_details: String(form.get('pickup_details') ?? ''),
      });
      if (saveError?.code==='PT409') {
        setEditingLogistics(false);
        setFeedback({target:'logistics',text:'Otra sesión cambió los datos. Consulta la información actualizada antes de volver a editar.',error:true});
        reloadProvider();
        return;
      }
      if (saveError || !data) throw saveError ?? new Error('Missing race details');
      setDetail(current => current && { ...current, public_details: data as RaceDetails });
      setFeedback({ target: 'logistics', text: 'Datos guardados.' });
      setEditingLogistics(false);
      requestAnimationFrame(() => logisticsButton.current?.focus());
    } catch {
      setFeedback({ target: 'logistics', text: 'No se guardaron los datos. Revisa el lugar, la hora y la entrega de kits.', error: true });
    } finally {
      setBusy(false);
    }
  }

  async function saveRelay(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!detail || detail.relay_configuration_locked !== false || !providerVerified || busy || signingOut) return;
    setBusy(true);
    setFeedback(null);
    try {
      const { data, error } = await supabase.rpc('actv_set_online_relay', {
        p_event_id: eventId, p_team_size: relayDraft === '' ? null : Number(relayDraft),
      });
      if (error || !data) throw error ?? new Error('Missing race details');
      const result = data as EventDetail;
      setDetail(result);
      setRelayDraft(result.online_relay_size?.toString() ?? '');
      relayBaseline.current = { size: result.online_relay_size?.toString() ?? '', locked: result.relay_configuration_locked };
      setFeedback({target: 'registration', text: 'Modalidad de inscripción guardada.'});
    } catch {
      setFeedback({target: 'registration', text: 'No se pudo confirmar la modalidad. Consulta el estado actualizado de la carrera.', error: true});
      reloadProvider();
    } finally {
      setBusy(false);
    }
  }

  const usesMercadoPago = paymentStatus?.provider === 'mercadopago';
  const providerVerified = detail?.can_publish === true && !providerLoading && !providerError && paymentStatus !== null;
  const providerName = usesMercadoPago ? 'Mercado Pago' : 'Stripe';
  const ready = providerVerified && (usesMercadoPago ? Boolean(paymentStatus.ready) : connection?.ready ?? Boolean(connection?.chargesEnabled && connection.payoutsEnabled));
  const publicDetails = detail?.public_details;
  const listed = providerVerified && Boolean(usesMercadoPago ? paymentStatus.online_enabled : connection?.onlineEnabled);
  const paused = Boolean(publicDetails?.sales_paused);
  const postponed = publicDetails?.phase === 'postponed';
  const cancelled = publicDetails?.phase === 'cancelled';
  const logisticsReady = Boolean(publicDetails?.venue && publicDetails.start_time && publicDetails.pickup_details);
  const [availabilityRefresh, setAvailabilityRefresh] = useState(0);
  const [publicCheck, setPublicCheck] = useState<{key:string; open:boolean; blocker:string; remaining?:number}>();
  const checkKey = JSON.stringify([eventId,detail?.slug,detail?.date,detail?.online_relay_size,listed,ready,paused,postponed,cancelled,detailRefresh,availabilityRefresh]);
  useEffect(() => {
    if (!listed || !ready || paused || postponed || cancelled || !detail?.slug || !detail.date) return;
    const controller = new AbortController();
    const expected = { eventId, slug: detail.slug, date: detail.date };
    void paymentFunction<{event:Race}>('actv-checkout',{action:'event',slug:detail.slug},controller.signal).then(({event}) => {
      if (controller.signal.aborted) return;
      const checked = registrationFromEvent(event, expected);
      const blocker = checked.verificationUnavailable ? 'Disponibilidad sin verificar'
        : event.available !== null && event.available < (event.onlineRelaySize ?? 1) ? 'No hay lugares suficientes para la modalidad'
        : 'Inscripción no disponible';
      setPublicCheck({key:checkKey,open:Boolean(checked.purchaseUrl),blocker,remaining:checked.verificationUnavailable ? undefined : event.available ?? undefined});
    }).catch(() => {
      if (!controller.signal.aborted) setPublicCheck({key:checkKey,open:false,blocker:'Disponibilidad sin verificar'});
    });
    return () => controller.abort();
  },[checkKey,eventId,detail?.slug,detail?.date,listed,ready,paused,postponed,cancelled]);
  const verification = publicCheck?.key === checkKey ? publicCheck : null;
  const available = Boolean(listed && ready && !paused && !cancelled && !postponed && verification?.open);
  const openingBlocker = cancelled ? 'La carrera está cancelada.' : postponed ? 'Confirma la nueva fecha desde Operaciones.' : paused ? 'Las ventas se pausaron en Operaciones.'
    : !providerVerified ? 'Consulta el estado del proveedor antes de cambiar las inscripciones.'
    : !paymentStatus.provider && !listed ? 'El propietario debe elegir un proveedor en Cobros.'
    : listed && !ready ? 'Cobro en línea detenido. Solicita a ACTV que revise la conexión.'
    : !ready ? `Completa la conexión con ${providerName} para abrir las inscripciones.` : null;
  const registrationStatus = cancelled ? 'Carrera cancelada' : postponed ? 'Carrera aplazada' : paused ? 'Ventas pausadas'
    : !providerVerified ? 'Estado de inscripción sin verificar'
    : listed && ready ? (available ? (detail?.live_mode ? 'Inscripciones abiertas' : 'Inscripciones de prueba abiertas') : verification?.blocker ?? 'Comprobando disponibilidad…')
    : listed ? `Cobros bloqueados por ${providerName}` : 'Inscripciones cerradas';
  const savedAddress = connection?.slug || eventId;
  const registrationLabel = listed ? 'Cerrar inscripciones' : detail?.live_mode ? 'Abrir inscripciones' : 'Abrir inscripciones de prueba';
  const activePane = publicationPane;
  const allPanes = [
    { id: 'summary', title: 'Resumen', status: null, tone: null, icon: LayoutDashboard },
    { id: 'details', title: 'Datos para participantes', status: logisticsReady ? 'Completo' : 'Datos pendientes', tone: logisticsReady ? 'good' : 'pending', icon: CalendarDays },
    { id: 'publish', title: 'Inscripción en línea', status: cancelled ? 'Cancelada' : postponed ? 'Aplazada' : paused ? 'Pausada' : !providerVerified ? 'Sin verificar' : available ? 'Abierta' : listed && ready ? verification?.blocker ?? 'Comprobando' : listed ? 'Cobros bloqueados' : 'Cerrada', tone: available ? 'good' : 'pending', icon: ClipboardList },
    { id: 'stripe', title: 'Cobros', status: !providerVerified ? 'Sin verificar' : ready ? 'Conectado' : 'Sin conectar', tone: ready ? 'good' : 'pending', icon: WalletCards },
  ] as const;

  const panes = editorial ? allPanes.filter(({ id }) => id === 'summary' || id === 'details') : allPanes;

  function reloadProvider() {
    setProviderLoading(true);
    setProviderError(false);
    setPaymentStatus(null);
    setDetailRefresh(value => value + 1);
  }

  function providerReadNotice() {
    if (providerVerified) return null;
    return <div className={styles.fields}>
      {providerLoading ? <p className={styles.muted} role="status">Consultando el estado de cobros…</p>
        : <><p className={styles.fieldError} role="alert">No se pudo consultar el proveedor de pago. El estado de inscripción puede haber cambiado.</p>
          <button data-actv-command="secondary" type="button" disabled={busy || signingOut} onClick={reloadProvider}><RefreshCw size={15} aria-hidden="true" /> Reintentar consulta</button></>}
    </div>;
  }

  function selectPane(pane: OrganizerPane, focus: 'tab' | 'panel', collapseMenu = true) {
    if (busy || signingOut || !panes.some(option => option.id === pane)) return;
    const hash = organizerPaneHashes[pane];
    if (window.location.hash !== hash) {
      window.history.pushState(window.history.state, '', hash);
      window.dispatchEvent(new Event(organizerNavigationEvent));
    }
    if (collapseMenu) setMobileMenu(false);
    requestAnimationFrame(() => {
      window.scrollTo({ top: 0 });
      if (focus === 'tab') paneButtons.current[pane]?.focus();
      else if (pane === 'summary') overviewHeading.current?.focus({ preventScroll: true });
      else paneBack.current?.focus({ preventScroll: true });
    });
  }

  function openPane(pane: PublicationPane) {
    selectPane(pane, 'panel');
  }

  function closePane() {
    if (!publicationPane) return;
    selectPane('summary', 'panel');
  }

  function paneKey(event: KeyboardEvent<HTMLButtonElement>, index: number) {
    const count = panes.length;
    const horizontal = window.matchMedia('(max-width: 800px)').matches && !mobileMenu;
    const next = event.key === 'Home' ? 0 : event.key === 'End' ? count - 1
      : event.key === (horizontal ? 'ArrowRight' : 'ArrowDown') ? (index + 1) % count
        : event.key === (horizontal ? 'ArrowLeft' : 'ArrowUp') ? (index + count - 1) % count : null;
    if (next === null) return;
    event.preventDefault();
    selectPane(panes[next].id, 'tab', false);
  }

  function showFeedback(target: NonNullable<typeof feedback>['target']) {
    if (feedback?.target !== target) return null;
    return feedback.error
      ? <p ref={feedbackAlert} id={`${target}-error`} role="alert" tabIndex={-1} className={styles.fieldError}>{feedback.text}</p>
      : <p role="status" className={`${styles.savedFeedback} actv-feedback`}>{feedback.text}</p>;
  }

  if (session === null) return <AccountEntry audience="organizer" returnPath={returnPath} linkFailed={linkFailed} />;

  return (
    <div className={actvDisplay.variable} data-actv-page-shell data-actv-december data-actv-motion data-actv-console="organizer">
      <ActvMasthead suite="Organizadores" href="/organizadores" skipTo="contenido-organizadores" actions={session ?
      <button data-actv-command="text" type="button" className={styles.signOut} onClick={() => void signOut()} disabled={busy || signingOut}>
        <LogOut size={15} aria-hidden /> {signingOut ? 'Cerrando…' : 'Cerrar sesión'}
      </button> : undefined} />
      <main id="contenido-organizadores" tabIndex={-1} data-actv-entry>
      {session === undefined && <div className={styles.page} aria-busy="true"><h1 className={styles.title}>{viewingEvent ? 'Gestionar carrera' : 'Organizadores'}</h1><p role="status">Cargando tu sesión…</p></div>}
        {session && (
          <div data-console-layout>
            <aside data-console-sidebar data-mobile-open={mobileMenu} aria-label="Navegación de organizadores" onKeyDown={event => {
              if (event.key === 'Escape' && mobileMenu) {
                setMobileMenu(false);
                event.currentTarget.querySelector<HTMLButtonElement>('[data-console-menu]')?.focus();
              }
            }}>
              <div data-console-identity><span data-console-avatar><UserRound size={20} aria-hidden="true" /></span><div><strong>Organizador</strong><span>{session.user.email}</span></div></div>
              <button data-console-menu type="button" aria-expanded={mobileMenu} onClick={() => setMobileMenu(value => !value)}><span><Menu size={20} aria-hidden="true" /> Menú de organizadores</span><ChevronDown size={18} aria-hidden="true" /></button>
              <nav data-console-nav aria-label="Mis carreras">
                <Link href="/organizadores" data-actv-nav-item="rail" aria-current={!viewingEvent ? 'page' : undefined}><CalendarDays size={20} aria-hidden="true" />Mis carreras</Link>
                {!viewingEvent && <Link href="/pdv" data-actv-nav-item="rail"><LayoutDashboard size={20} aria-hidden="true" />Operaciones</Link>}
              </nav>
              {viewingEvent && detail && <nav className={styles.publicationRail} data-console-nav data-console-stations aria-label="Configuración de la inscripción">
                  <h2 data-console-mobile-extra>Gestión de carrera</h2>
                  <p data-console-mobile-extra className={styles.muted}>{detail.organizer_name}</p>
                  <div className={styles.paneTabs} role="tablist" aria-label="Secciones de la carrera" aria-orientation={horizontalPaneLayout ? 'horizontal' : 'vertical'}>
                  {panes.map(({ id, title, status, tone, icon: Icon }, index) => (
                    <button key={id} id={'organizer-tab-' + id} ref={node => { paneButtons.current[id] = node; }} type="button" data-actv-nav-item="rail" role="tab"
                      aria-label={horizontalPaneLayout ? [title, ({summary: 'Resumen', details: 'Datos', publish: 'Inscripción', stripe: 'Cobros'})[id], status].filter((value, position, all) => value && all.indexOf(value) === position).join(' · ') : undefined} aria-selected={selectedPane === id} data-active={selectedPane === id}
                      aria-controls={'organizer-pane-' + id} tabIndex={selectedPane === id ? 0 : -1}
                      aria-disabled={busy || signingOut} onClick={() => selectPane(id, 'tab')} onKeyDown={event => paneKey(event, index)}>
                      <Icon size={20} aria-hidden="true" />
                      <span className={styles.paneLabel} data-console-desktop-label><strong>{title}</strong>{status && <small data-tone={tone}>{status}</small>}</span><span data-console-mobile-label aria-hidden="true">{id === 'stripe' ? 'Cobros' : id === 'publish' ? 'Inscripción' : id === 'details' ? 'Datos' : 'Resumen'}</span>
                    </button>
                  ))}
                  </div>
                  <Link data-actv-nav-item="rail" data-console-mobile-extra href={operationsStationPath(eventId)}><ClipboardList size={20} aria-hidden="true" /> Folios y asistencia</Link>
                  <Link data-actv-nav-item="rail" data-console-mobile-extra href={operationsStationPath(eventId, 'settings')}><Settings size={20} aria-hidden="true" /> Configuración</Link>
                </nav>}
              <details data-console-secondary>
                <summary><Globe size={19} aria-hidden="true" /><span>Otros accesos</span><ChevronDown size={16} data-actv-chevron aria-hidden="true" /></summary>
                <nav data-console-nav aria-label="Otros portales">
                <Link href="/mi-actv" data-actv-nav-item="rail"><UserRound size={20} aria-hidden="true" />Mi ACTV</Link>
                <Link href="/inicio" data-actv-nav-item="rail"><Globe size={20} aria-hidden="true" />Sitio público</Link>
                </nav>
              </details>
            </aside>
            <div data-console-content>
            <header className={styles.header} data-window-heading data-console-heading>
              <div className={styles.banner}>
              <div>
              <h1 className={styles.title}>{viewingEvent ? <ClipboardList data-console-section-icon size={25} aria-hidden="true" /> : <CalendarDays data-console-section-icon size={25} aria-hidden="true" />}<span>{viewingEvent ? detail?.event_name || 'Gestionar carrera' : 'Mis carreras'}</span></h1>
              {detail && (
                <>
                  <p className={styles.raceMeta}>
                    {detail.date ? <time dateTime={detail.date}>{formatRaceDate(detail.date)}</time> : <span>Sin fecha</span>}
                    {detail.distance && detail.distance !== 'Por confirmar' && <span>{detail.distance}</span>}
                    <span>{detail.capacity == null ? 'Cupo por definir' : detail.capacity.toLocaleString('es-MX') + ' lugares de cupo'}</span>
                  </p>
                  <p className={styles.statusLine}>
                    <strong data-tone={available ? 'good' : 'pending'}>{editorial ? 'Edición de carrera' : registrationStatus}</strong>
                    <span className={styles.environment} data-test={!detail.live_mode}>{detail.live_mode ? 'Entorno real' : 'Entorno de pruebas'}</span>
                  </p>
                </>
              )}
              </div>
              </div>
            </header>
            <div className={styles.page}>
            {mercadoPagoReturn === 'error' && <p className={styles.fieldError} role="alert">
              No se confirmó la vinculación con Mercado Pago. Abre la carrera y consulta Cobros antes de volver a vincular.
            </p>}
            {error && <div className={styles.notice}><PaymentAlert>{error}</PaymentAlert></div>}
            {!viewingEvent && <OrganizerHome key={session.user.id} userId={session.user.id} />}
            {viewingEvent && !detail && (detailError
              ? <div className={styles.notice}>
                <p role="alert">{detailError}</p>
                <button data-actv-command="text" type="button" onClick={() => { setDetailError(''); reloadProvider(); }}>Reintentar</button>
              </div>
              : <p className={styles.notice} role="status">Cargando la carrera…</p>)}
            {viewingEvent && detail && (
              <div className={styles.publicationDesk} data-pane-open={Boolean(publicationPane)}>
                <div id="publication-panel" className={styles.publicationPanel}>
                  <button data-actv-nav-item="back" type="button" ref={paneBack} onClick={closePane} className={styles.paneBack} data-organizer-overview-back hidden={!publicationPane} disabled={busy || signingOut}>
                    <ArrowLeft size={17} aria-hidden="true" /> Volver a la carrera
                  </button>
                  <section id="organizer-pane-summary" role="tabpanel" aria-labelledby="organizer-tab-summary" tabIndex={0} className={styles.overview} data-organizer-overview hidden={Boolean(activePane)}>
                    <h2 ref={overviewHeading} tabIndex={-1} className={styles.heading}>Resumen de la carrera</h2>
                    <div data-organizer-operation>
                      <div>
                        <h2 className={styles.operationTitle}><ClipboardList aria-hidden="true" size={21} /> Inscripciones y folios</h2>
                        {listed && ready && !paused && !postponed && !cancelled && detail.slug && detail.date && <div className={styles.liveCapacity}>
                          <p role="status">{!verification ? 'Consultando cupo…' : verification.remaining == null ? 'Cupo disponible sin confirmar'
                            : <><strong>{verification.remaining.toLocaleString('es-MX')}</strong> {verification.remaining === 1 ? 'lugar disponible' : 'lugares disponibles'}</>}</p>
                          <button type="button" data-actv-command="text" disabled={!verification}
                            onClick={() => setAvailabilityRefresh(value => value + 1)}>Actualizar cupo</button>
                        </div>}
                        {available && detail.live_mode && detail.slug && <RegistrationLink key={detail.slug} slug={detail.slug}/>}
                      </div>
                      <Link data-actv-command="primary" href={operationsStationPath(eventId)}><ClipboardList size={18} aria-hidden="true" /> Consultar folios <ArrowRight size={17} aria-hidden="true" /></Link>
                    </div>
                    <div data-organizer-operation>
                      <div><h2 className={styles.operationTitle}><CalendarDays aria-hidden="true" size={21} /> Información de la carrera</h2>
                        <dl data-organizer-logistics className={styles.logisticsList}>
                          <div><dt>Lugar de salida</dt><dd data-missing={!publicDetails?.venue}>{publicDetails?.venue || 'Pendiente'}</dd></div>
                          <div><dt>Hora de salida</dt><dd data-missing={!publicDetails?.start_time}>{publicDetails?.start_time?.slice(0,5) || 'Pendiente'}</dd></div>
                          <div><dt>Entrega de kits</dt><dd data-missing={!publicDetails?.pickup_details}>{publicDetails?.pickup_details || 'Pendiente'}</dd></div>
                        </dl>
                      </div>
                      <button data-actv-command="secondary" type="button" onClick={() => openPane('details')}><CalendarDays size={18} aria-hidden="true" /> {logisticsReady ? 'Editar datos' : 'Completar datos'}</button>
                    </div>
                    <div data-organizer-operation>
                      <div><h2 className={styles.operationTitle}><Settings aria-hidden="true" size={21} /> Configuración de carrera</h2>
                        <p>{editorial ? 'Fecha, cupo y datos de la carrera.' : 'Fecha, cupo, precios, paquetes, contenido y estado de la carrera.'}</p>
                      </div>
                      <Link data-actv-command="secondary" href={operationsStationPath(eventId, 'settings')}>Configurar carrera <ArrowRight size={16} aria-hidden="true" /></Link>
                    </div>
                    {editorial ? <p className={styles.muted}>El responsable de cobros administra los precios y la inscripción en línea.</p> : (
                    <div data-organizer-operation>
                      <div>
                        <h2 className={styles.operationTitle}><WalletCards aria-hidden="true" size={21} /> Inscripción en línea</h2>
                        <p className={styles.paymentState}><strong>{registrationStatus}</strong></p>
                        <p>{!providerVerified ? 'Consulta el estado de cobros.' : ready ? 'Cuenta de cobro conectada.' : 'Configura los cobros si contrataste la venta de folios en línea.'}</p>
                      </div>
                      <div data-organizer-operation-actions>
                        <button data-actv-command="secondary" type="button" onClick={() => openPane('publish')}>Gestionar inscripción</button>
                        <button data-actv-command="text" type="button" onClick={() => openPane('stripe')}><WalletCards size={18} aria-hidden="true" /> {ready || !providerVerified ? 'Consultar cobros' : 'Configurar cobros'}</button>
                      </div>
                    </div>
                    )}
                  </section>
                  {!editorial && (
                    <div id="organizer-pane-stripe" role="tabpanel" aria-labelledby="organizer-tab-stripe" tabIndex={0} className={styles.paneSlot} data-actv-pane hidden={activePane !== 'stripe'}>
                  {providerReadNotice()}
                  {providerVerified && <>
                  {mercadoPagoReturn === 'conectado' && paymentStatus && <p className={styles.savedFeedback} role="status">
                    {paymentStatus.ready ? 'Cuenta de Mercado Pago vinculada y verificada.' : 'La cuenta de Mercado Pago todavía no está lista para cobrar.'}
                  </p>}
                  {paymentStatus && <section className={styles.fields} aria-label="Proveedor de pago">
                    <h3>Proveedor de pago de esta carrera</h3>
                    <p className={styles.muted}>Las demás carreras conservan su proveedor. La cuenta vinculada pertenece al organizador.</p>
                    {!paymentStatus.is_payment_owner && <p className={styles.muted}>Solo el propietario puede elegir proveedor y vincular cuentas. Si falta asignarlo, solicita la verificación de ACTV.</p>}
                    {paymentStatus.provider_locked && <p className={styles.muted}>El proveedor está bloqueado porque hay pagos registrados o pedidos en curso.</p>}
                    {listed && !ready && <p role="status">Cobro en línea detenido. Solicita a ACTV que revise la conexión.</p>}
                    <form className={styles.fields} onSubmit={event => { event.preventDefault(); if (providerDraft && providerDraft !== paymentStatus.provider) void chooseProvider(providerDraft, providerChange ?? undefined); }}>
                      <fieldset data-console-radio-group aria-label="Elegir proveedor de pago" disabled={!paymentStatus.is_payment_owner || paymentStatus.provider_locked || busy || signingOut}>
                        <label><input type="radio" name="payment-provider" value="stripe" checked={providerDraft === 'stripe'} onChange={() => { setProviderDraft('stripe'); setProviderChange(null); }} /> Stripe</label>
                        <label><input type="radio" name="payment-provider" value="mercadopago" checked={providerDraft === 'mercadopago'} disabled={paymentStatus.live_mode} onChange={() => { setProviderDraft('mercadopago'); setProviderChange(null); }} /> Mercado Pago de prueba</label>
                      </fieldset>
                      {providerChange && providerChange.eventId === eventId && providerChange.selected === providerDraft && (
                        <section className={styles.fields} aria-live="polite">
                          <h4>Se cerrará la inscripción en línea de esta carrera</h4>
                          <p>Verifica la conexión y vuelve a abrir las inscripciones cuando estés listo.</p>
                          <ul>
                            {providerChange.affected.map(race => <li key={race.id}>
                              <strong>{race.name}</strong> · {formatRaceDate(race.date)} · {race.live_mode ? 'Real' : 'Pruebas'}
                            </li>)}
                          </ul>
                        </section>
                      )}
                      {providerDraft !== paymentStatus.provider && <div className={styles.actions}>
                        <button data-actv-command="primary" type="submit" disabled={!providerDraft || busy || signingOut}>
                          {providerChange?.affected.length ? 'Confirmar cambio para esta carrera' : 'Revisar cambio'}
                        </button>
                        <button data-actv-command="text" type="button" onClick={() => { setProviderDraft(paymentStatus.provider); setProviderChange(null); }} disabled={busy || signingOut}>Cancelar cambio</button>
                      </div>}
                    </form>
                  </section>}
                  {showFeedback('provider')}
                  {paymentStatus?.is_payment_owner && paymentStatus.provider && providerDraft === paymentStatus.provider && (usesMercadoPago ? <section className={styles.fields} aria-labelledby="mercado-pago-title">
                     <h2 id="mercado-pago-title">Cobros con Mercado Pago de prueba</h2>
                     {paymentStatus?.ready ? <p className={styles.muted}>Cuenta vinculada.</p>
                       : <p className={styles.muted}>Inicia sesión con el vendedor de prueba antes de autorizar la conexión.</p>}
                     <a data-actv-command="secondary" href="https://www.mercadopago.com.mx/developers/panel/app" target="_blank" rel="noopener noreferrer">
                       Abrir Mercado Pago <ArrowUpRight size={16} aria-hidden="true" />
                     </a>
                     <button data-actv-command="primary" type="button" disabled={busy || signingOut} onClick={connectMercadoPago}>
                       {paymentStatus?.ready ? 'Volver a vincular' : 'Conectar Mercado Pago'} <ArrowUpRight size={16} aria-hidden="true" />
                     </button>
                   </section> : <section className={styles.fields} aria-labelledby="stripe-title">
                    <h2 id="stripe-title">Cobros con Stripe</h2>
                    {shouldResume && !ready && connection?.accountId && <p className={styles.muted}>Continúa en Stripe para completar o renovar la conexión.</p>}
                    {connection && (
                      <p className={styles.muted} role="status">
                        {ready ? 'La cuenta puede cobrar y recibir depósitos.' : 'Conecta una cuenta para abrir las inscripciones.'}
                      </p>
                    )}
                    <div className={styles.actions}>
                      {!ready && <button data-actv-command="primary" type="button" disabled={busy || signingOut} onClick={() => stripeAction('onboard')}>
                        {connection?.accountId ? 'Continuar en Stripe' : 'Conectar Stripe'} <ArrowUpRight size={16} aria-hidden="true" />
                      </button>}
                      <button data-actv-command="text" type="button" disabled={busy || signingOut} onClick={() => stripeAction('status')}><RefreshCw size={15} aria-hidden="true" /> Consultar conexión</button>
                    </div>
                    {showFeedback('stripe')}
                  </section>)}
                  </>}
                  </div>
                  )}
                  <div id="organizer-pane-details" role="tabpanel" aria-labelledby="organizer-tab-details" tabIndex={0} className={styles.paneSlot} data-actv-pane hidden={activePane !== 'details'}>
                  <section className={styles.fields} aria-labelledby="public-race-data">
                    <h2 id="public-race-data">Datos para participantes</h2>
                    {editingLogistics ? <form onSubmit={saveLogistics} className={`${styles.fields} actv-reveal`}>
                    <label>Lugar de salida
                      <input ref={venueField} className={paymentInput} name="venue" maxLength={180} value={logisticsDraft.venue} onChange={event => setLogisticsDraft(current => ({ ...current, venue: event.target.value }))} disabled={busy || signingOut} />
                    </label>
                    <label>Hora de salida en Matamoros
                      <input className={paymentInput} name="start_time" type="time" value={logisticsDraft.start_time} onChange={event => setLogisticsDraft(current => ({ ...current, start_time: event.target.value }))} disabled={busy || signingOut} />
                    </label>
                    <label>Dónde y cuándo recoger el kit
                      <textarea className={paymentInput} name="pickup_details" rows={3} maxLength={500} value={logisticsDraft.pickup_details} onChange={event => setLogisticsDraft(current => ({ ...current, pickup_details: event.target.value }))} disabled={busy || signingOut} />
                    </label>
                    <div className={styles.actions}>
                      <button data-actv-command="primary" type="submit" disabled={busy || signingOut}>{busy ? 'Guardando…' : 'Guardar datos de la carrera'}</button>
                      <button data-actv-command="text" type="button" className={styles.textLink} disabled={busy || signingOut} onClick={() => { setFeedback(null); setEditingLogistics(false); requestAnimationFrame(() => logisticsButton.current?.focus()); }}>Cancelar</button>
                    </div>
                    </form> : <>
                      <dl className={styles.savedValues}>
                        <div><dt>Lugar de salida</dt><dd>{publicDetails?.venue || 'Pendiente'}</dd></div>
                        <div><dt>Hora de salida en Matamoros</dt><dd>{publicDetails?.start_time?.slice(0, 5) || 'Pendiente'}</dd></div>
                        <div><dt>Entrega de kits</dt><dd>{publicDetails?.pickup_details || 'Pendiente'}</dd></div>
                      </dl>
                      <button data-actv-command="secondary" ref={logisticsButton} type="button" disabled={busy || signingOut || providerLoading || !publicDetails} onClick={() => { setFeedback(null); setLogisticsBaseline(publicDetails); setLogisticsDraft({ venue: publicDetails?.venue ?? '', start_time: publicDetails?.start_time ?? '', pickup_details: publicDetails?.pickup_details ?? '' }); setEditingLogistics(true); }}>
                        {publicDetails?.venue || publicDetails?.start_time || publicDetails?.pickup_details ? 'Editar datos' : 'Agregar datos'} <ArrowRight size={16} aria-hidden="true" />
                      </button>
                    </>}
                    {showFeedback('logistics')}
                  </section>
                  </div>
                  {!editorial && (
                    <div id="organizer-pane-publish" role="tabpanel" aria-labelledby="organizer-tab-publish" tabIndex={0} className={styles.paneSlot} data-actv-pane hidden={activePane !== 'publish'}>
                  <section className={styles.fields} aria-labelledby="registration-page-title">
                    <h2 id="registration-page-title">Página de inscripción</h2>
                    {providerReadNotice()}
                    {editingAddress ? <form className={`${styles.fields} actv-reveal`} onSubmit={saveAddress}>
                      <label>Dirección de inscripción
                        <input ref={addressField} disabled={busy || signingOut} value={slug} onChange={(event) => setSlug(event.target.value)}
                          className={paymentInput} required minLength={2} maxLength={80} autoCapitalize="none" spellCheck={false}
                          aria-invalid={feedback?.target === 'registration' && feedback.error ? true : undefined}
                          aria-describedby={feedback?.target === 'registration' && feedback.error ? 'public-link-preview registration-error' : 'public-link-preview'} />
                      </label>
                      <p id="public-link-preview" className={styles.savedAddress}>/carreras/{slug || 'mi-carrera'}</p>
                      {listed && <p className={styles.muted}>Al cambiar la dirección, los enlaces que ya compartiste dejarán de abrir la inscripción.</p>}
                      <p className={styles.muted}>La dirección queda fija cuando la carrera recibe pedidos o inscripciones.</p>
                      <div className={styles.actions}>
                        <button data-actv-command="primary" type="submit" disabled={busy || signingOut || slug.trim() === savedAddress}>Guardar dirección</button>
                        <button data-actv-command="text" type="button" className={styles.textLink} disabled={busy || signingOut} onClick={() => {
                          setFeedback(null); setEditingAddress(false); requestAnimationFrame(() => addressButton.current?.focus());
                        }}>Cancelar</button>
                      </div>
                    </form> : <>
                      <dl className={styles.savedValues}><div><dt>Dirección guardada</dt><dd className={styles.savedAddress}>/carreras/{savedAddress}</dd></div></dl>
                      <div className={styles.actions}>
                        <button data-actv-command="text" ref={addressButton} type="button" className={styles.textLink} disabled={busy || signingOut || Boolean(registrationChange)} onClick={() => {
                          setFeedback(null); setSlug(savedAddress === eventId ? '' : savedAddress); setEditingAddress(true);
                        }}>Editar dirección</button>
                        {listed && !openingBlocker && <Link data-actv-nav-item="tabs" className={styles.textLink} href={`/carreras/${encodeURIComponent(savedAddress)}`}>
                          Ver inscripción <ArrowUpRight size={15} aria-hidden="true" />
                        </Link>}
                      </div>
                    </>}
                    {detail?.relay_configuration_locked !== undefined && <section className={styles.fields} aria-labelledby="relay-configuration-title">
                      <h3 id="relay-configuration-title">Modalidad de inscripción en línea</h3>
                      <p className={styles.muted}>Los relevos usan un folio base compartido y una letra por integrante. El cupo y el precio se cuentan por corredor.</p>
                      {detail.relay_configuration_locked ? <>
                        <p>{detail.online_relay_size ? `Relevo de ${detail.online_relay_size} integrantes` : 'Folios individuales, también en compras grupales'}</p>
                        <p className={styles.muted}>La modalidad puede modificarse con las inscripciones cerradas y antes del primer pedido en línea.</p>
                      </> : <form onSubmit={saveRelay} className={styles.fields}>
                        <label>Tipo de pedido
                          <select className={paymentInput} value={relayDraft} onChange={event => setRelayDraft(event.target.value)} disabled={!providerVerified || busy || signingOut}>
                            <option value="">Folios individuales</option>
                            {Array.from({length: Math.min(20, detail.capacity ?? 20)-1}, (_, index) => index+2).map(size => <option key={size} value={size}>Relevo de {size} integrantes</option>)}
                          </select>
                        </label>
                        <button data-actv-command="secondary" type="submit" disabled={!providerVerified || busy || signingOut || relayDraft === (detail.online_relay_size?.toString() ?? '')}>Guardar modalidad</button>
                      </form>}
                    </section>}
                    <div className={styles.registrationControls}>
                      {openingBlocker && <div className={styles.blocker}><p>{openingBlocker}</p>{providerVerified && !ready && !cancelled && !paused && <button data-actv-command="text" type="button" disabled={busy || signingOut} onClick={() => openPane('stripe')}>Ir a Cobros <ArrowRight size={16} aria-hidden="true" /></button>}</div>}
                      {!registrationChange ? <button data-actv-command={listed ? 'danger' : 'primary'} ref={registrationButton} type="button"
                        disabled={!providerVerified || busy || signingOut || editingAddress || (!listed && Boolean(openingBlocker))} onClick={() => {
                          setFeedback(null); setRegistrationChange(listed ? 'close' : 'open');
                        }}>{registrationLabel}</button> : <form onSubmit={(event) => {
                          event.preventDefault();
                          if (providerVerified && (registrationChange === 'close' || !openingBlocker)) void configureRegistration(registrationChange === 'open');
                        }} className={`${styles.registrationReview} actv-reveal`} aria-labelledby="registration-confirmation">
                          <h4 id="registration-confirmation" ref={confirmationTitle} tabIndex={-1}>Confirmar {registrationChange === 'open' ? 'apertura' : 'cierre'}</h4>
                          <p>{registrationChange === 'open' ? (detail.live_mode ? 'La carrera aceptará nuevas inscripciones y cobros reales.'
                            : 'La carrera aceptará nuevas inscripciones de prueba.') : 'Se detendrán las nuevas inscripciones en línea. Los pedidos existentes se conservarán.'}</p>
                          <div className={styles.actions}>
                            <button data-actv-command={registrationChange === 'close' ? 'confirm-danger' : 'primary'} type="submit"
                              disabled={!providerVerified || busy || signingOut || (registrationChange === 'open' && Boolean(openingBlocker))}>{busy ? 'Confirmando…'
                                : registrationChange === 'open' ? registrationLabel : 'Confirmar cierre'}</button>
                            <button data-actv-command="text" type="button" className={styles.textLink} disabled={busy || signingOut} onClick={() => {
                              setFeedback(null); setRegistrationChange(null); requestAnimationFrame(() => registrationButton.current?.focus());
                            }}>Volver</button>
                          </div>
                        </form>}
                    </div>
                    {showFeedback('registration')}
                  </section>
                  </div>
                  )}
                </div>

              </div>
            )}
            </div>
            </div>
          </div>
        )}
      </main>
    </div>
  );
}
