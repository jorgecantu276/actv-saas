'use client';


import { OrganizerApplications } from './OrganizerApplications';
import { OperationsConfirm } from '../../shared/ui/OperationsDialog';
import { useClientReady } from '../../shared/ui/use-client-ready';
import type { StaffProfile, StaffScreenProps } from '../event-operations/staff-types';
import { crearAccesoUsuario, vincularAccesoExistente, actualizarAccesoUsuario, desactivarAccesoUsuario } from './staff-actions';
import React, { useState, useEffect, useCallback, useRef } from 'react';
import { createPortal } from 'react-dom';
import { supabase } from '../../shared/supabase/client';
import { UserCog, UserPlus, Trash2, Edit, Mail, Briefcase, X, Shield, Store, ChevronDown } from 'lucide-react';

type StaffAccess = StaffProfile & { kit_events?: string[]; staff_active: boolean; staff_pending: boolean };

const roleDescriptions: Record<string,string> = {
  'Cajero': 'Caja y folios por carrera. La entrega de kits requiere permiso adicional.',
  'Moderador': 'Responsable de sus carreras: caja, folios, reportes y edición de lugar, hora y entrega de kits.',
  'PDV ACTV': 'Caja y folios en todas las carreras. Sin entrega de kits.',
  'Administrador': 'Administración general de ACTV, incluidos carreras, pagos, reembolsos y accesos de personal.',
};
const scopedRole = (role: string) => role === 'Cajero' || role === 'Moderador';
function staffRole(role: string | null | undefined) {
  const value = role?.toLowerCase() || '';
  if (value === 'admin' || value === 'administrador') return 'Administrador';
  if (value === 'moderador') return 'Moderador';
  if (value === 'pdv actv' || value === 'pdv') return 'PDV ACTV';
  return 'Cajero';
}
function staffStatus(user: StaffAccess) {
  return user.staff_active ? staffRole(user.rol) : user.staff_pending ? 'Pendiente de activación' : 'Sin acceso';
}
const emptyForm = { nombre_completo: '', telefono: '', email: '', rol: 'Cajero', eventos_asignados: [] as string[] };

export default function TabUsuarios({ eventos = [] }: Pick<StaffScreenProps, 'eventos'>) {
  // Para evitar errores de hidratación con createPortal en Next.js
  const isMounted = useClientReady();

  const [usuarios, setUsuarios] = useState<StaffAccess[]>([]);
  const [staffPage, setStaffPage] = useState(0);
  const [busqueda, setBusqueda] = useState('');
  const [enviando, setEnviando] = useState(false);
  const [pendingUserId, setPendingUserId] = useState<string>();
  const [useExistingAccount, setUseExistingAccount] = useState(false);
  const [kitBusy, setKitBusy] = useState(false);
  const [listError, setListError] = useState('');
  const [listLoading, setListLoading] = useState(true);
  const listRequest = useRef<AbortController | null>(null);
  const mounted = useRef(false);
  const operation = useRef(false);
  const [createFeedback, setCreateFeedback] = useState<{text: string; error: boolean} | null>(null);
  const [editError, setEditError] = useState('');
  const [editFeedback, setEditFeedback] = useState<{text: string; error: boolean} | null>(null);

  // ESTADO NUEVO USUARIO
  const [form, setForm] = useState(emptyForm);

  // ESTADOS EDICIÓN
  const [editando, setEditando] = useState<StaffProfile | null>(null);
  const editDialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const dialog = editDialog.current;
    if (!editando || !dialog) return;
    if (!dialog.open) dialog.showModal();
    return () => { if (dialog.open) dialog.close(); };
  }, [editando, isMounted]);
  const [formEdit, setFormEdit] = useState({
    nombre_completo: '',
    telefono: '',
    rol: '',
    eventos_asignados: [] as string[]
  });

  const cargarUsuarios = useCallback(async () => {
    if (!mounted.current) return;
    listRequest.current?.abort();
    const request = new AbortController();
    listRequest.current = request;
    setListLoading(true);
    setListError('');
    try {
      const { data, error } = await supabase.rpc('actv_list_staff').abortSignal(request.signal);
      if (request.signal.aborted) return;
      if (error || !Array.isArray(data)) throw new Error('No pudimos cargar los accesos de personal.');
      setUsuarios(data as StaffAccess[]);
    } catch {
      if (request.signal.aborted) return;
      setUsuarios([]);
      setListError('No pudimos cargar los accesos de personal.');
    } finally {
      if (!request.signal.aborted) setListLoading(false);
    }
  }, []);

  useEffect(() => {
    mounted.current = true;
    const timer = setTimeout(() => void cargarUsuarios(), 0);
    return () => {
      mounted.current = false;
      clearTimeout(timer);
      listRequest.current?.abort();
    };
  }, [cargarUsuarios]);


  const handleCrearUsuario = async (e: React.FormEvent) => {
    e.preventDefault();
    if (operation.current) return;
    setCreateFeedback(null);

    operation.current = true;
    setEnviando(true);
    try {
      const { data: { session } } = await supabase.auth.getSession();
      const { nombre_completo, telefono, email, rol, eventos_asignados } = form;
      const profile = { nombre_completo, telefono, email, rol, eventos_asignados };
      const resultado = useExistingAccount
        ? await vincularAccesoExistente(profile, session?.access_token ?? '')
        : await crearAccesoUsuario(profile, session?.access_token ?? '', pendingUserId);

      if (resultado.success) {
        setCreateFeedback({text: scopedRole(form.rol) && !form.eventos_asignados.length
        ? 'Cuenta guardada. Asigna una carrera para habilitar la operación.' : 'Usuario y acceso activados con éxito.', error: false});
        setPendingUserId(undefined);
        setUseExistingAccount(false);
        setForm(emptyForm);
      } else {
        if ('pendingUserId' in resultado && typeof resultado.pendingUserId === 'string') setPendingUserId(resultado.pendingUserId);
        setCreateFeedback({text: 'pendingUserId' in resultado && resultado.pendingUserId
          ? 'La cuenta está reservada. Pide al titular entrar con un enlace de correo desde Operaciones y completa el acceso después.'
          : resultado.error, error: !('pendingUserId' in resultado && resultado.pendingUserId)});
      }
    } catch {
      setCreateFeedback({text: 'No se confirmó el acceso. Revisa las cuentas pendientes en la lista de personal antes de reintentar.', error: true});
    } finally {
      await cargarUsuarios();
      operation.current = false;
      setEnviando(false);
    }
  };

  // ✅ FUNCIONES DE ASIGNACIÓN (Auto-Select)
  const addEvento = (eventoId: string) => {
    if (eventoId && !form.eventos_asignados.includes(eventoId)) {
      setForm({ ...form, eventos_asignados: [...form.eventos_asignados, eventoId] });
    }
  };

  const removeEvento = (eventoId: string) => {
    setForm({ ...form, eventos_asignados: form.eventos_asignados.filter(id => id !== eventoId) });
  };

  const addEventoEdit = (eventoId: string) => {
    if (eventoId && !formEdit.eventos_asignados.includes(eventoId)) {
      setFormEdit({ ...formEdit, eventos_asignados: [...formEdit.eventos_asignados, eventoId] });
    }
  };

  const removeEventoEdit = (eventoId: string) => {
    setFormEdit({ ...formEdit, eventos_asignados: formEdit.eventos_asignados.filter(id => id !== eventoId) });
  };

  const abrirEdicion = (u: StaffProfile) => {
    setEditError('');
    setEditando(u);

    setFormEdit({
      nombre_completo: u.nombre_completo || '',
      telefono: u.telefono || '',
      rol: staffRole(u.rol),
      eventos_asignados: u.eventos_asignados || []
    });
  };

  async function changeKitAccess(user: string, race: string, allowed: boolean) {
    if (operation.current) return;
    operation.current = true;
    setKitBusy(true);
    try {
      const { error, data } = await supabase.rpc('actv_set_kit_access', {
        p_user: user, p_event: race, p_allowed: allowed,
      });
      if (error || data !== allowed) throw new Error();
      await cargarUsuarios();
    } catch {
      setListError('No se pudo confirmar el permiso de entrega. Recarga los accesos.');
    } finally {
      operation.current = false;
      setKitBusy(false);
    }
  }

  const guardarEdicion = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editando || operation.current) return;
    setEditError('');
    setEditFeedback(null);
    operation.current = true;
    setEnviando(true);
    try {
      const { data: { session } } = await supabase.auth.getSession();
      const accessResult = await actualizarAccesoUsuario(editando.id, formEdit, session?.access_token ?? '');
      if (!accessResult.success) {
        setEditError('No se confirmó el cambio de acceso: ' + accessResult.error);
        return;
      }
      setEditFeedback({text: 'Acceso actualizado correctamente.', error: false});
      editDialog.current?.close();
    } catch {
      setEditError('No se confirmó el cambio de acceso. Revisa la lista de personal antes de reintentar.');
    } finally {
      await cargarUsuarios();
      operation.current = false;
      setEnviando(false);
    }
  };

  const [disableUser, setDisableUser] = useState<StaffAccess | null>(null);
  const eliminarUsuario = async (user: StaffAccess) => {
    if (operation.current) throw new Error('Espera a que termine la operación actual.');
    operation.current = true;
    setEnviando(true);
    try {
      const { data: { session } } = await supabase.auth.getSession();
      const result = await desactivarAccesoUsuario(user.id, {
        nombre_completo: user.nombre_completo || user.email,
        telefono: user.telefono || '', rol: user.rol === 'Sin acceso' ? 'Cajero' : user.rol,
        eventos_asignados: user.eventos_asignados || [],
      }, session?.access_token ?? '');
      if (!result.success) throw new Error('No se confirmó la desactivación: ' + result.error);
      setEditFeedback({ text: 'Acceso desactivado. Se conservaron los registros del personal.', error: false });
    } finally {
      await cargarUsuarios();
      operation.current = false;
      setEnviando(false);
    }
  };

  const staffQuery = busqueda.trim().toLocaleLowerCase('es-MX');
  const staffPageSize = 10;
  const visibleStaff = usuarios.filter(user => [staffStatus(user), user.rol, user.nombre_completo, user.email].some(value => value?.toLocaleLowerCase('es-MX').includes(staffQuery)));
  const lastPage = Math.max(0, Math.ceil(visibleStaff.length / staffPageSize) - 1);
  const page = Math.min(staffPage, lastPage);
  const start = page * staffPageSize;

  return (
    <section className="actv-reveal relative" data-console-staff-directory>
      <OrganizerApplications />
      <div>
        <div className="flex justify-between items-center pb-3">
          <div>
            <h2 data-actv-work-heading>Gestión de personal
            </h2>
            <p className="text-xs font-medium text-slate-500 mt-1">Crea accesos y administra los roles de tu equipo.</p>
          </div>
        </div>
      </div>

      {editFeedback && <p role={editFeedback.error ? "alert" : "status"} className="actv-feedback" data-console-feedback={editFeedback.error ? "error" : "success"}>{editFeedback.text}</p>}
      <div data-console-staff-workspace>

        {/* ========================================================= */}
        {/* COLUMNA IZQ: NUEVO ACCESO                                 */}
        {/* ========================================================= */}
        <details data-actv-task data-console-staff-add>
          <summary data-actv-disclosure><UserPlus size={18} aria-hidden="true" /> Nuevo acceso <ChevronDown size={16} data-actv-chevron aria-hidden="true" /></summary>
          <form onSubmit={handleCrearUsuario} className="space-y-4" aria-label="Nuevo acceso">
            {createFeedback && <p role={createFeedback.error ? "alert" : "status"} className="actv-feedback" data-console-feedback={createFeedback.error ? "error" : "success"}>{createFeedback.text}</p>}
            {pendingUserId && <p role="status" className="text-sm text-amber-800">La cuenta está pendiente de activación. Reintenta con los mismos datos o complétala desde la lista de personal.</p>}
            <fieldset className="grid gap-3" disabled={enviando}>
              <legend className="sr-only">Datos del acceso</legend>
              <label className="grid gap-1 text-sm font-semibold">Nombre completo
                <input className="actv-control" type="text" required aria-label="Nombre completo" value={form.nombre_completo} onChange={e => setForm({...form, nombre_completo: e.target.value})}/>
              </label>
              <label className="grid gap-1 text-sm font-semibold">Teléfono
                <input className="actv-control" type="tel" required aria-label="Teléfono" value={form.telefono} onChange={e => setForm({...form, telefono: e.target.value})}/>
              </label>
              <label className="grid gap-1 text-sm font-semibold">Correo electrónico
                <input className="actv-control" type="email" required aria-label="Correo electrónico" disabled={Boolean(pendingUserId)} value={form.email} onChange={e => setForm({...form, email: e.target.value})}/>
              </label>
              <label className="actv-choice"><input type="checkbox" checked={useExistingAccount} disabled={Boolean(pendingUserId)} onChange={e => setUseExistingAccount(e.target.checked)}/><span>Usar cuenta existente, sin cambiar su contraseña</span></label>
              {!useExistingAccount && <p className="text-sm text-slate-700">El titular confirma su correo al solicitar un enlace de acceso en Operaciones. Después puedes activar su rol.</p>}
            </fieldset>
            <div className="pt-4 border-t border-slate-100 mt-2 space-y-1.5">
              <label className="text-sm font-semibold text-slate-700">Rol de Usuario *</label>
              <div className="relative group">
                <select className="actv-control" aria-label="Rol operativo" disabled={enviando} value={form.rol} onChange={e => setForm({...form, rol: e.target.value, eventos_asignados: scopedRole(e.target.value) ? form.eventos_asignados : []})}>
                  <option value="Cajero">Cajero</option>
                  <option value="PDV ACTV">PDV ACTV</option>
                  <option value="Moderador">Moderador de carrera</option>
                  <option value="Administrador">Administrador</option>
                </select>
              </div>
              <p className="text-sm text-slate-700">{roleDescriptions[form.rol]}</p>
            </div>

            {/* SECCIÓN REACTIVA DE ASIGNACIÓN DE EVENTOS (AUTO-ADD) */}
            {(form.rol === 'Moderador' || form.rol === 'Cajero') && (
              <div className="space-y-3 pt-3 border-t border-[var(--actv-rule)]">
                <label className="block text-sm font-semibold">Carreras asignadas</label>

                <div className="relative">
                  <select className="actv-control" aria-label="Añadir carrera a las asignaciones del usuario nuevo"
                    value=""
                    disabled={enviando}
                    onChange={(e) => addEvento(e.target.value)}
                  >
                    <option value="" disabled>Añadir carrera a la lista...</option>
                    {eventos?.map((ev) => (
                      <option key={ev.id} value={ev.id} disabled={form.eventos_asignados.includes(ev.id)}>{ev.nombre_carrera}</option>
                    ))}
                  </select>
                </div>

                <div className="flex flex-wrap gap-2 pt-1">
                  {form.eventos_asignados.length === 0 && <p className="text-sm text-slate-700">Sin carreras asignadas, la cuenta no podrá operar ni consultar los directorios.</p>}
                  {form.eventos_asignados.map(id => {
                    const evt = eventos?.find((e) => e.id === id);
                    return evt ? (
                      <span key={id} className="flex items-center gap-1 border border-[var(--actv-rule)] rounded px-2 py-1 text-sm">
                        {evt.nombre_carrera}
                        <button data-actv-command="icon" type="button" disabled={enviando} aria-label={`Quitar la carrera ${evt.nombre_carrera}`} onClick={() => removeEvento(id)} className="ml-1">
                          <X className="h-3.5 w-3.5" aria-hidden="true" />
                        </button>
                      </span>
                    ) : null;
                  })}
                </div>
              </div>
            )}

            <button data-actv-command="primary" type="submit" disabled={enviando} className="w-full mt-6">
              {enviando ? 'Procesando...' : pendingUserId ? 'Completar Acceso' : 'Crear Acceso'}
            </button>
            {pendingUserId && <button data-actv-command="text" type="button" disabled={enviando} onClick={() => {
              setPendingUserId(undefined); setForm(emptyForm); setUseExistingAccount(false);
              setCreateFeedback({text:'La cuenta pendiente sigue disponible en la lista de personal.',error:false});
            }}>Cerrar preparación</button>}
          </form>
        </details>

        {/* ========================================================= */}
        {/* COLUMNA DER: LISTADO Y CONTROL                            */}
        {/* ========================================================= */}
        <div data-console-staff-list>
          {listError && <div role="alert" className="actv-feedback" data-console-feedback="error">{listError} <button data-actv-command="text" type="button" onClick={()=>void cargarUsuarios()}>Reintentar</button></div>}
          <div className="flex flex-wrap items-center gap-2">
            <input className="actv-control min-w-0 flex-[1_1_15rem]"
              type="search"
              aria-label="Buscar personal por nombre, rol o correo"
              placeholder="Buscar nombre, rol o correo"
              onChange={(e) => { setBusqueda(e.target.value); setStaffPage(0); }}
            />
            <button data-actv-command="text" type="button" disabled={enviando || listLoading} onClick={() => void cargarUsuarios()}>Actualizar</button>
          </div>

          <div data-console-staff-rows>
            {listLoading && <p role="status" className="py-3 text-sm text-slate-600">Consultando accesos de personal…</p>}
            {!listLoading && !listError && <p className="py-2 text-sm text-slate-600">{visibleStaff.length > staffPageSize ? (start + 1) + '–' + Math.min(start + staffPageSize, visibleStaff.length) + ' de ' : ''}{visibleStaff.length} {visibleStaff.length === 1 ? 'cuenta' : 'cuentas'}</p>}
            {!listLoading && !listError && lastPage > 0 && <nav className="flex gap-3" aria-label="Páginas de personal">
              <button type="button" data-actv-command="secondary" disabled={!page} onClick={() => setStaffPage(page - 1)}>Anterior</button>
              <button type="button" data-actv-command="secondary" disabled={page === lastPage} onClick={() => setStaffPage(page + 1)}>Siguiente</button>
            </nav>}
            {!listLoading && !listError && visibleStaff.slice(start, start + staffPageSize).map((u) => {
              const rolUI = staffStatus(u);
              const awaitingAssignment = Boolean(u.staff_active && ['Moderador','Cajero'].includes(rolUI) && !u.eventos_asignados?.length);

              return (
              <div key={u.id} data-console-staff-row>

                <div className="flex items-start sm:items-center gap-4">
                  <div data-console-staff-avatar aria-hidden="true">
                    {rolUI === 'Administrador' ? <Shield className="w-6 h-6" /> : rolUI === 'PDV ACTV' ? <Store className="w-6 h-6" /> : <Briefcase className="w-6 h-6" />}
                  </div>
                  <div>
                    <h4 data-console-staff-name>{u.nombre_completo || 'Usuario ACTV'}</h4>
                    <div className="flex flex-col sm:flex-row sm:items-center gap-1 sm:gap-4 mt-2">
                      <p className="text-sm text-slate-600 flex items-center break-all"><Mail className="w-3.5 h-3.5 mr-1.5 text-slate-400"/> {u.email}</p>
                    </div>

                    <div className="flex flex-wrap gap-2 mt-3">
                      <span data-console-staff-role data-active={u.staff_active && !awaitingAssignment}>
                        {rolUI}
                      </span>
                      {awaitingAssignment && <span data-console-staff-assignment>Sin carrera asignada · operación pendiente</span>}
                      {/* Mostrar eventos para Moderadores y Cajeros */}
                      {(rolUI === 'Moderador' || rolUI === 'Cajero') && u.eventos_asignados?.map((id: string) => (
                        <span key={id} data-console-staff-assignment>
                          {eventos?.find((e) => e.id === id)?.nombre_carrera || 'Carrera'}
                          {rolUI === 'Cajero' && u.staff_active && <label>
                            <input type="checkbox" checked={u.kit_events?.includes(id) ?? false}
                              aria-label={`Entrega de kits para ${u.nombre_completo} en ${eventos.find(e => e.id === id)?.nombre_carrera ?? id}`}
                              disabled={kitBusy || listLoading || enviando}
                              onChange={e => void changeKitAccess(u.id, id, e.target.checked)} />
                            Entrega de kits
                          </label>}
                        </span>
                      ))}
                    </div>
                  </div>
                </div>

                <details data-staff-options>
                  <summary>Acciones</summary>
                  <div data-console-staff-actions>
                    <button data-actv-command="text" type="button" disabled={enviando} aria-label={`Editar acceso de ${u.nombre_completo || u.email}`} onClick={() => abrirEdicion(u)}>
                      <Edit className="w-4 h-4" aria-hidden="true" /> Editar acceso
                    </button>
                    {(u.staff_active || u.staff_pending) && <button data-actv-command="danger" type="button" disabled={enviando} aria-label={`Desactivar acceso de ${u.nombre_completo || u.email}`} onClick={() => setDisableUser(u)}>
                      <Trash2 className="w-4 h-4" aria-hidden="true" /> Desactivar acceso
                    </button>}
                  </div>
                </details>
              </div>
            )})}
            {!listLoading && !listError && visibleStaff.length === 0 && (
              <div className="py-5 border-t border-[var(--actv-rule)]">
                <p className="text-sm text-slate-600">{usuarios.length ? "No hay resultados. Prueba con otro nombre, rol o correo." : "No hay usuarios registrados aún."}</p>
              </div>
            )}
          </div>
        </div>
      </div>

      {/* ========================================================= */}
      {/* MODAL DE EDICIÓN RESPONSIVO CON PORTAL                      */}
      {/* ========================================================= */}
      {disableUser && <OperationsConfirm label="Desactivar acceso" description={`¿Desactivar el acceso de ${disableUser.nombre_completo || disableUser.email}? Sus registros se conservarán.`} action="Desactivar acceso" onDismiss={() => setDisableUser(null)} onConfirm={() => eliminarUsuario(disableUser)} />}
      {isMounted && editando && createPortal(
        <dialog data-actv-december data-actv-window data-console-dialog="access" ref={editDialog} aria-labelledby="staff-edit-heading" onClose={() => setEditando(null)}
          onCancel={(event) => { if (enviando) event.preventDefault(); }}
          className="fixed inset-0 m-auto max-h-[90dvh] w-[calc(100%_-_2rem)] max-w-md overflow-y-auto rounded-2xl bg-white text-slate-900 shadow-xl backdrop:bg-slate-900/60 no-print">
            <header data-console-dialog-heading><div data-console-dialog-title><UserCog size={23} aria-hidden="true" /><div><h3 id="staff-edit-heading">Editar acceso</h3><p>{editando.email}</p></div></div><button data-actv-command="secondary" data-console-dialog-close type="button" aria-label="Cerrar edición de acceso" onClick={() => editDialog.current?.close()} disabled={enviando}><X size={18} aria-hidden="true" /> Cerrar</button></header>
            <form data-console-dialog-body onSubmit={guardarEdicion} className="space-y-5">
              {editError && <p role="alert" className="actv-feedback" data-console-feedback="error">{editError}</p>}
              <fieldset className="grid gap-4" disabled={enviando}>
                <legend className="sr-only">Datos y permisos</legend>
                <label className="grid gap-1 text-sm font-semibold">Nombre completo
                  <input className="actv-control" required aria-label="Nombre completo" value={formEdit.nombre_completo} onChange={e => setFormEdit({...formEdit, nombre_completo: e.target.value})}/>
                </label>
                <label className="grid gap-1 text-sm font-semibold">Teléfono
                  <input className="actv-control" type="tel" required aria-label="Teléfono" value={formEdit.telefono} onChange={e => setFormEdit({...formEdit, telefono: e.target.value})}/>
                </label>
                <label className="grid gap-1 text-sm font-semibold">Rol operativo
                  <select className="actv-control" aria-label="Rol operativo" value={formEdit.rol} onChange={e => setFormEdit({...formEdit, rol: e.target.value, eventos_asignados: scopedRole(e.target.value) ? formEdit.eventos_asignados : []})}>
                    <option value="Cajero">Cajero</option>
                    <option value="PDV ACTV">PDV ACTV</option>
                    <option value="Moderador">Moderador de carrera</option>
                    <option value="Administrador">Administrador</option>
                  </select>
                </label>
                <p className="text-sm text-slate-700">{roleDescriptions[formEdit.rol]}</p>
              {formEdit.rol === 'Cajero' && <p>Los cambios de contacto conservan los permisos de entrega. Al retirar una carrera se revoca su permiso.</p>}

              {/* ASIGNACIÓN AUTO-ADD (EDICIÓN) */}
              {(formEdit.rol === 'Moderador' || formEdit.rol === 'Cajero') && (
                <div className="space-y-3 pt-3 border-t border-[var(--actv-rule)]">
                  <label className="block text-sm font-semibold">Carreras asignadas</label>

                  <div className="relative">
                    <select className="actv-control" aria-label="Añadir carrera a las asignaciones del usuario"
                      value=""
                      onChange={(e) => addEventoEdit(e.target.value)}
                    >
                      <option value="" disabled>Añadir carrera a la lista...</option>
                      {eventos?.map((ev) => <option key={ev.id} value={ev.id} disabled={formEdit.eventos_asignados.includes(ev.id)}>{ev.nombre_carrera}</option>)}
                    </select>
                  </div>

                  <div data-console-assignment>
                    {formEdit.eventos_asignados.length === 0 && <p className="text-sm text-slate-700">Sin carreras asignadas, la cuenta no podrá operar ni consultar los directorios.</p>}
                    {formEdit.eventos_asignados.map(id => (
                      <span key={id} className="font-semibold">
                        {eventos?.find((e) => e.id === id)?.nombre_carrera || 'Carrera'}
                        <button data-actv-command="icon" type="button" aria-label={`Quitar la carrera ${eventos.find((event) => event.id === id)?.nombre_carrera ?? 'asignada'}`} onClick={() => removeEventoEdit(id)} className="ml-1">
                          <X className="h-3.5 w-3.5" aria-hidden="true" />
                        </button>
                      </span>
                    ))}
                  </div>
                </div>
              )}

              <p className="text-sm text-slate-600">El titular puede recuperar su acceso mediante un enlace por correo desde Operaciones.</p>
              </fieldset>

              <button data-actv-command="primary" type="submit" disabled={enviando} className="w-full mt-6">
                {enviando ? 'Guardando...' : 'Guardar Cambios'}
              </button>
            </form>
        </dialog>,
        document.body
      )}
    </section>
  );
}
