'use client';


import type { Athlete, StaffScreenProps } from './staff-types';
import React, { useState, useRef } from 'react';
import { createStaffRecord, type StaffCreation } from '../staff-access/staff-record-create';
import { intakeIdentityKey, needsIntakeReview, reviewStaffAthlete, staffPhone, type IntakeReview } from './staff-athlete-intake';
import AthleteIdentityReview from './AthleteIdentityReview';
import { Calendar, MapPin, Phone, Mail, ShieldCheck, Timer, Award, Search } from 'lucide-react';

export default function TabAtletas({ recargarDatos, clubes = [], userId, onBackToDirectory }: Pick<StaffScreenProps, 'recargarDatos' | 'clubes' | 'userId'> & { onBackToDirectory?: (query?: string) => void }) {
  const athleteCreation = useRef<StaffCreation | null>(null);
  const [athleteReview, setAthleteReview] = useState<IntakeReview | null>(null);
  const [enviando, setEnviando] = useState(false);
  const [feedback, setFeedback] = useState<{text: string; error: boolean} | null>(null);
  const [codigoPaisTel, setCodigoPaisTel] = useState('+52');
  const [codigoPaisEme, setCodigoPaisEme] = useState('+52');
  const [aceptoTerminos, setAceptoTerminos] = useState(false);

  const [duplicateCheck, setDuplicateCheck] = useState<{ key: string; state: 'checking' | 'match' | 'clear' | 'error' } | null>(null);

  const [form, setForm] = useState({
    nombre: '',
    apellido: '',
    fecha_nacimiento: '',
    club: 'Libre',
    genero: 'Hombre',
    talla_playera: '',
    telefono: '',
    telefono_emergencia: '',
    ciudad: '',
    email: '',
    pr_5k: '',
    pr_10k: '',
    pr_21k: '',
    pr_42k: ''
  });

  const identity = {
    nombre: form.nombre.trim(), apellido: form.apellido.trim(),
    telefono: staffPhone(codigoPaisTel, form.telefono) ?? '', fecha_nacimiento: form.fecha_nacimiento,
  };
  const duplicateKey = intakeIdentityKey(identity);
  const canCheck = Boolean(identity.nombre && identity.apellido && identity.telefono &&
    identity.nombre.length <= 100 && identity.apellido.length <= 100);
  const currentCheck = duplicateCheck?.key === duplicateKey ? duplicateCheck.state : null;
  const visibleReview = athleteReview?.key === duplicateKey ? athleteReview : null;

  async function checkExistingAthlete() {
    setDuplicateCheck({ key: duplicateKey, state: 'checking' });
    try {
      const review = await reviewStaffAthlete(identity);
      const found = needsIntakeReview(review);
      setAthleteReview(found ? review : null);
      setDuplicateCheck({ key: duplicateKey, state: found ? 'match' : 'clear' });
    } catch {
      setDuplicateCheck({ key: duplicateKey, state: 'error' });
    }
  }

  const handleChange = (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => {
    const { name, value } = e.target;
    setForm(current => ({ ...current, [name]: value }));
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (enviando) return;
    setFeedback(null);

    if (!aceptoTerminos) {
      setFeedback({text: "Por favor, acepta los términos y condiciones para continuar.", error: true});
      return;
    }

    const emergencyPhone = staffPhone(codigoPaisEme, form.telefono_emergencia);
    if (!identity.telefono || !emergencyPhone) {
      setFeedback({ text: 'El celular y el número de emergencia deben tener 10 dígitos, además de su propia clave de país (+52 o +1).', error: true });
      return;
    }
    if (!canCheck || !identity.fecha_nacimiento) {
      setFeedback({ text: 'Verifica el nombre, apellido y fecha de nacimiento del atleta.', error: true });
      return;
    }
    if (visibleReview?.candidates.some(candidate => candidate.exact)) return;
    setEnviando(true);

    const datosParaEnviar: Record<keyof typeof form, string | null> & { usuario_id: string | null } = {
      ...form, ...identity, telefono_emergencia: emergencyPhone, usuario_id: userId,
    };

    // Limpiamos campos opcionales vacíos para evitar errores de tipo en Supabase
    if (!datosParaEnviar.email || datosParaEnviar.email.trim() === '') datosParaEnviar.email = null;
    if (!datosParaEnviar.pr_5k || datosParaEnviar.pr_5k.trim() === '') datosParaEnviar.pr_5k = null;
    if (!datosParaEnviar.pr_10k || datosParaEnviar.pr_10k.trim() === '') datosParaEnviar.pr_10k = null;
    if (!datosParaEnviar.pr_21k || datosParaEnviar.pr_21k.trim() === '') datosParaEnviar.pr_21k = null;
    if (!datosParaEnviar.pr_42k || datosParaEnviar.pr_42k.trim() === '') datosParaEnviar.pr_42k = null;

    let reviewIntercepted = false;
    const { error } = await createStaffRecord<Athlete>('atletas', athleteCreation, datosParaEnviar, undefined, async () => {
      if (visibleReview) return null;
      try {
        const review = await reviewStaffAthlete(identity);
        if (!needsIntakeReview(review)) return null;
        reviewIntercepted = true;
        setAthleteReview(review);
        setDuplicateCheck({ key: duplicateKey, state: 'match' });
        return 'Revisa las fichas existentes.';
      } catch (failure) {
        return failure instanceof Error ? failure.message : 'No se pudo verificar el padrón. Vuelve a intentar.';
      }
    });

    if (error) {
      if (!reviewIntercepted) setFeedback({text: error.includes('atleta ya existe') ? error + ' Si la ficha no aparece, pide a administración que la valide.' : error, error: true});
      if (error.includes('atleta ya existe')) {
        try {
          setAthleteReview(await reviewStaffAthlete(identity));
          setDuplicateCheck({ key: duplicateKey, state: 'match' });
        } catch { /* The server rejection remains visible. */ }
      }
    } else {
      setFeedback({text: "Atleta registrado con éxito.", error: false});
      setForm({
        nombre: '',
        apellido: '',
        fecha_nacimiento: '',
        club: 'Libre',
        genero: 'Hombre',
        talla_playera: '',
        telefono: '',
        telefono_emergencia: '',
        ciudad: '',
        email: '',
        pr_5k: '',
        pr_10k: '',
        pr_21k: '',
        pr_42k: ''
      });
      setAceptoTerminos(false);
      setDuplicateCheck(null);
      setAthleteReview(null);
      setCodigoPaisTel('+52');
      setCodigoPaisEme('+52');
      if (recargarDatos) recargarDatos();
    }
    setEnviando(false);
  };

  // =========================================================================
  // FIX BLINDADO: Ordenamiento inteligente de la A a la Z incluyendo números
  // =========================================================================
  const listaClubesFinal = [...clubes].sort((a, b) => {
    const nombreA = String(a?.nombre || '').trim();
    const nombreB = String(b?.nombre || '').trim();
    return nombreA.localeCompare(nombreB, 'es', { numeric: true, sensitivity: 'base' });
  });

  return (
    <section data-actv-directory="intake" className="space-y-5" aria-label="Registro de atleta">
      <div className="max-w-5xl">

        <div className="mb-6 flex flex-wrap items-center justify-between gap-3">
          <p className="max-w-xl text-sm text-slate-700">Si el corredor ya participó, consulta su perfil en el padrón antes de registrar uno nuevo.</p>
          {onBackToDirectory && <button data-actv-command="secondary" type="button" onClick={() => onBackToDirectory()}>Volver a atletas</button>}
        </div>
        <form onSubmit={handleSubmit} className="space-y-6">
          <p className="text-sm text-slate-700"><a href="/privacidad" target="_blank" rel="noopener noreferrer" className="underline underline-offset-2">Aviso de privacidad y derechos ARCO</a></p>
          {/* ==========================================
              DATOS PRINCIPALES
          ========================================== */}
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-5">
            <div className="space-y-1.5">
              <label htmlFor="intake-nombre" className="block text-sm font-semibold text-[var(--actv-ink)]">Nombre(s) *</label>
              <input data-actv-field type="text" name="nombre" id="intake-nombre" required value={form.nombre} onChange={handleChange} placeholder="Ej. Juan Carlos" className="actv-control w-full" />
            </div>

            <div className="space-y-1.5">
              <label htmlFor="intake-apellido" className="block text-sm font-semibold text-[var(--actv-ink)]">Apellido(s) *</label>
              <input data-actv-field type="text" name="apellido" id="intake-apellido" required value={form.apellido} onChange={handleChange} placeholder="Ej. Pérez Gómez" className="actv-control w-full" />
            </div>

            {/* CASILLA DE TELÉFONO CON LADA */}
            <div className="space-y-1.5">
              <label htmlFor="intake-telefono" className="block text-sm font-semibold text-[var(--actv-ink)] flex items-center"><Phone className="w-3.5 h-3.5 mr-1.5"/> Celular *</label>
              <div className="grid grid-cols-[5rem_minmax(0,1fr)] gap-1">
                <select data-actv-field aria-label="Lada de celular" value={codigoPaisTel} onChange={(e) => setCodigoPaisTel(e.target.value)} className="actv-control">
                  <option value="+52">+52</option>
                  <option value="+1">+1</option>
                </select>
                <input data-actv-field type="tel" name="telefono" id="intake-telefono" required value={form.telefono} onChange={handleChange} inputMode="tel" autoComplete="tel-national" placeholder="10 dígitos" className="actv-control min-w-0 w-full" />
              </div>
            </div>

            <div className="md:col-span-2 lg:col-span-3 flex flex-col items-start sm:flex-row sm:flex-wrap sm:items-center gap-3 border-b border-slate-200 pb-4">
              <button type="button" data-actv-command="secondary" disabled={!canCheck || currentCheck === 'checking' || enviando} onClick={() => void checkExistingAthlete()}>
                <Search size={16} aria-hidden="true" /> {currentCheck === 'checking' ? 'Verificando…' : 'Verificar si ya existe'}
              </button>
              <div role="status" className="text-sm sm:flex-1 sm:min-w-28">
                {currentCheck === 'clear' && 'No se encontró una coincidencia con esos datos.'}
                {currentCheck === 'error' && 'No se pudo verificar. Puedes consultar el padrón directamente.'}
              </div>
              {visibleReview && <div className="basis-full w-full">
                <AthleteIdentityReview review={visibleReview} busy={enviando} onSearchDirectory={onBackToDirectory ? () => onBackToDirectory(identity.telefono.slice(-10)) : undefined} />
              </div>}
            </div>

            <div className="space-y-1.5">
              <label htmlFor="intake-fecha_nacimiento" className="block text-sm font-semibold text-[var(--actv-ink)] flex items-center"><Calendar className="w-3.5 h-3.5 mr-1.5"/> Fecha de nacimiento *</label>
              <input data-actv-field type="date" name="fecha_nacimiento" id="intake-fecha_nacimiento" required value={form.fecha_nacimiento} onChange={handleChange} className="actv-control w-full" />
            </div>

            {/* MENÚ DE CLUBES DINÁMICO */}
            <div className="space-y-1.5">
              <label htmlFor="intake-club" className="block text-sm font-semibold text-[var(--actv-ink)] flex items-center"><Award className="w-3.5 h-3.5 mr-1.5"/> Club / Equipo *</label>
              <select data-actv-field name="club" id="intake-club" required value={form.club} onChange={handleChange} className="actv-control w-full">
                <option value="Libre">Libre</option>
                {listaClubesFinal.map((c) => (
                  <option key={c.id} value={c.nombre}>{c.nombre}</option>
                ))}
              </select>
            </div>

            <div className="space-y-1.5">
              <label htmlFor="intake-genero" className="block text-sm font-semibold text-[var(--actv-ink)]">Género *</label>
              <select data-actv-field name="genero" id="intake-genero" required value={form.genero} onChange={handleChange} className="actv-control w-full">
                <option value="Hombre">Hombre</option>
                <option value="Mujer">Mujer</option>
              </select>
            </div>

            <div className="space-y-1.5">
              <label htmlFor="intake-talla_playera" className="block text-sm font-semibold text-[var(--actv-ink)]">Talla Playera *</label>
              <select data-actv-field name="talla_playera" id="intake-talla_playera" required value={form.talla_playera} onChange={handleChange} className="actv-control w-full">
                <option value="" disabled>Seleccionar talla...</option>
                <option value="XS">XS</option>
                <option value="S">S</option>
                <option value="M">M</option>
                <option value="L">L</option>
                <option value="XL">XL</option>
                <option value="XXL">XXL</option>
              </select>
            </div>

            {/* CASILLA DE EMERGENCIA CON LADA */}
            <div className="space-y-1.5">
              <label htmlFor="intake-telefono_emergencia" className="block text-sm font-semibold text-[var(--actv-ink)] flex items-center"><Phone className="w-3.5 h-3.5 mr-1.5"/> Teléfono de emergencia *</label>
              <div className="grid grid-cols-[5rem_minmax(0,1fr)] gap-1">
                <select data-actv-field aria-label="Lada de emergencia" value={codigoPaisEme} onChange={(e) => setCodigoPaisEme(e.target.value)} className="actv-control">
                  <option value="+52">+52</option>
                  <option value="+1">+1</option>
                </select>
                <input data-actv-field type="tel" name="telefono_emergencia" id="intake-telefono_emergencia" required value={form.telefono_emergencia} onChange={handleChange} inputMode="tel" placeholder="10 dígitos" className="actv-control min-w-0 w-full" />
              </div>
            </div>

            <div className="space-y-1.5">
              <label htmlFor="intake-ciudad" className="block text-sm font-semibold text-[var(--actv-ink)] flex items-center"><MapPin className="w-3.5 h-3.5 mr-1.5"/> Ciudad de residencia *</label>
              <input data-actv-field type="text" name="ciudad" id="intake-ciudad" required value={form.ciudad} onChange={handleChange} placeholder="Ej. Matamoros, Tamaulipas" className="actv-control w-full" />
            </div>

            <div className="md:col-span-2 lg:col-span-3 space-y-1.5">
              <label htmlFor="intake-email" className="block text-sm font-semibold text-[var(--actv-ink)] flex items-center"><Mail className="w-3.5 h-3.5 mr-1.5"/> Correo electrónico</label>
              <input data-actv-field type="email" name="email" id="intake-email" value={form.email} onChange={handleChange} placeholder="correo@ejemplo.com (Opcional)" className="actv-control w-full" />
            </div>
          </div>

          {/* ==========================================
              OTROS DATOS: RÉCORDS PERSONALES
          ========================================== */}
          <details data-actv-task>
            <summary data-actv-disclosure><Timer size={17} aria-hidden="true" /> Récords personales (opcional)</summary>
            <div className="grid grid-cols-2 md:grid-cols-4 gap-3 pt-3">
              <div className="space-y-1.5">
                <label htmlFor="intake-pr_5k" className="block text-sm font-semibold text-[var(--actv-ink)]">5K (Tiempo)</label>
                <input data-actv-field type="text" name="pr_5k" id="intake-pr_5k" value={form.pr_5k} onChange={handleChange} placeholder="Ej. 00:25:30" className="actv-control w-full tabular-nums" />
              </div>
              <div className="space-y-1.5">
                <label htmlFor="intake-pr_10k" className="block text-sm font-semibold text-[var(--actv-ink)]">10K (Tiempo)</label>
                <input data-actv-field type="text" name="pr_10k" id="intake-pr_10k" value={form.pr_10k} onChange={handleChange} placeholder="Ej. 00:52:15" className="actv-control w-full tabular-nums" />
              </div>
              <div className="space-y-1.5">
                <label htmlFor="intake-pr_21k" className="block text-sm font-semibold text-[var(--actv-ink)]">21K (Tiempo)</label>
                <input data-actv-field type="text" name="pr_21k" id="intake-pr_21k" value={form.pr_21k} onChange={handleChange} placeholder="Ej. 01:55:00" className="actv-control w-full tabular-nums" />
              </div>
              <div className="space-y-1.5">
                <label htmlFor="intake-pr_42k" className="block text-sm font-semibold text-[var(--actv-ink)]">42K (Tiempo)</label>
                <input data-actv-field type="text" name="pr_42k" id="intake-pr_42k" value={form.pr_42k} onChange={handleChange} placeholder="Ej. 03:45:10" className="actv-control w-full tabular-nums" />
              </div>
            </div>
          </details>

          {/* ==========================================
              TÉRMINOS Y BOTÓN DE ENVÍO
          ========================================== */}
          <div className="border-t border-[var(--actv-rule)] pt-4">
            <div className="flex items-start">
              <div className="flex items-center h-6">
                <input
                  id="terminos"
                  name="terminos"
                  type="checkbox"
                  required
                  checked={aceptoTerminos}
                  onChange={(e) => setAceptoTerminos(e.target.checked)}
                  className="h-5 w-5 rounded border-slate-300 text-slate-900 focus:ring-slate-900 cursor-pointer transition-all"
                />
              </div>
              <div className="ml-4 text-sm">
                <label htmlFor="terminos" className="font-bold text-slate-800 flex items-center cursor-pointer select-none">
                  <ShieldCheck className="w-4 h-4 mr-1.5 text-slate-700"/> Acepto los Términos y Condiciones *
                </label>
                <p className="text-sm text-slate-600 mt-1 leading-relaxed">
                  Declaro que el corredor se encuentra en condiciones físicas óptimas y libero a ACTV y organizadores de cualquier responsabilidad por accidentes durante el evento. Autorizo el uso de imagen para fines publicitarios. Mis datos están protegidos por ley.
                </p>
              </div>
            </div>
          </div>

          {feedback && <p role={feedback.error ? "alert" : "status"} className="actv-feedback" data-console-feedback={feedback.error ? "error" : "success"}>{feedback.text}</p>}
          <button data-actv-command="primary"
            type="submit"
            disabled={enviando || !aceptoTerminos || Boolean(visibleReview?.candidates.some(candidate=>candidate.exact))}
            className="w-full sm:w-auto"
          >
            {aceptoTerminos ? (enviando ? 'Guardando...' : visibleReview && !visibleReview.candidates.some(candidate=>candidate.exact) ? 'Registrar como persona distinta' : 'Confirmar y Registrar Atleta') : 'Acepta los términos para registrar'}
          </button>

        </form>
      </div>
    </section>
  );
}
