'use client';


import { OperationsConfirm } from './OperationsDialog';
import { useClientReady } from '../lib/use-client-ready';
import type { StaffProfile, StaffScreenProps } from '../lib/legacy-types';
import { crearAccesoUsuario, vincularAccesoExistente, actualizarAccesoUsuario, desactivarAccesoUsuario, actualizarContrasenaUsuario } from '../app/actions/usuarios';
import React, { useState, useEffect, useCallback, useRef } from 'react';
import { createPortal } from 'react-dom';
import { supabase } from '../lib/supabase';
import { UserCog, UserPlus, Trash2, Edit, Mail, Briefcase, Lock, Search, Phone, X, Shield, PlusCircle, Store, ChevronDown } from 'lucide-react';

type StaffAccess = StaffProfile & { staff_active: boolean; staff_pending: boolean };

const roleDescriptions: Record<string,string> = {
  'Cajero': 'Caja, folios y entrega de kits en sus carreras asignadas.',
  'Moderador': 'Responsable de sus carreras: caja, folios, kits, reportes y edición de lugar, hora y entrega de kits.',
  'PDV ACTV': 'Caja y operación de ventas en todas las carreras.',
  'Administrador': 'Administración general de ACTV, incluidos carreras, pagos, reembolsos y accesos de personal.',
};

export default function TabUsuarios({ eventos = [] }: Pick<StaffScreenProps, 'eventos'>) {
  // Para evitar errores de hidratación con createPortal en Next.js
  const isMounted = useClientReady();

  const [usuarios, setUsuarios] = useState<StaffAccess[]>([]);
  const [busqueda, setBusqueda] = useState('');
  const [enviando, setEnviando] = useState(false);
  const [pendingUserId, setPendingUserId] = useState<string>();
  const [useExistingAccount, setUseExistingAccount] = useState(false);
  const [listError, setListError] = useState('');
  const [createFeedback, setCreateFeedback] = useState<{text: string; error: boolean} | null>(null);
  const [editError, setEditError] = useState('');
  const [editFeedback, setEditFeedback] = useState<{text: string; error: boolean} | null>(null);

  // ESTADO NUEVO USUARIO
  const [form, setForm] = useState({
    nombre_completo: '',
    telefono: '',
    email: '',
    password: '',
    confirmPassword: '',
    rol: 'Cajero',
    eventos_asignados: [] as string[]
  });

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
    eventos_asignados: [] as string[],
    nueva_contrasena: ''
  });

  const consultarUsuarios = useCallback(() => supabase.rpc('actv_list_staff'), []);
  const cargarUsuarios = async () => {
    const { data, error } = await consultarUsuarios();
    setListError(error ? 'No pudimos cargar los accesos de personal.' : '');
    if (Array.isArray(data)) setUsuarios(data as StaffAccess[]);
  };

  useEffect(() => {
    let active = true;
    void consultarUsuarios().then(({ data, error }) => {
      if (!active) return;
      setListError(error ? 'No pudimos cargar los accesos de personal.' : '');
      if (Array.isArray(data)) setUsuarios(data as StaffAccess[]);
    });
    return () => { active = false; };
  }, [consultarUsuarios]);


  const handleCrearUsuario = async (e: React.FormEvent) => {
    e.preventDefault();
    setCreateFeedback(null);

    if (!useExistingAccount && form.password !== form.confirmPassword) {
      setCreateFeedback({text: "Las contraseñas no coinciden. Por favor, verifícalas.", error: true});
      return;
    }

    setEnviando(true);

    const { data: { session } } = await supabase.auth.getSession();
    const resultado = useExistingAccount
      ? await vincularAccesoExistente(form, session?.access_token ?? '')
      : await crearAccesoUsuario(form, session?.access_token ?? '', pendingUserId);

    if (resultado.success) {
      setCreateFeedback({text: ['Moderador','Cajero'].includes(form.rol) && !form.eventos_asignados.length
        ? 'Cuenta guardada. Asigna una carrera para habilitar la operación.' : 'Usuario y acceso activados con éxito.', error: false});
      setPendingUserId(undefined);
      setUseExistingAccount(false);
      setForm({ nombre_completo: '', telefono: '', email: '', password: '', confirmPassword: '', rol: 'Cajero', eventos_asignados: [] });
      cargarUsuarios();
    } else {
      if ('pendingUserId' in resultado && typeof resultado.pendingUserId === 'string') setPendingUserId(resultado.pendingUserId);
      setCreateFeedback({text: "Error: " + resultado.error, error: true});
      void cargarUsuarios();
    }
    setEnviando(false);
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

    let rolFormat = 'Cajero';
    const rolDB = u.rol?.toLowerCase() || '';
    if (rolDB === 'admin' || rolDB === 'administrador') rolFormat = 'Administrador';
    else if (rolDB === 'moderador') rolFormat = 'Moderador';
    else if (rolDB === 'pdv actv' || rolDB === 'pdv') rolFormat = 'PDV ACTV';

    setFormEdit({
      nombre_completo: u.nombre_completo || '',
      telefono: u.telefono || '',
      rol: rolFormat,
      eventos_asignados: u.eventos_asignados || [],
      nueva_contrasena: ''
    });
  };

  const guardarEdicion = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editando) return;
    setEditError('');
    setEditFeedback(null);
    setEnviando(true);
    if (formEdit.nueva_contrasena && formEdit.nueva_contrasena.length < 8) {
      setEditError('La nueva contraseña debe tener al menos 8 caracteres.');
      setEnviando(false);
      return;
    }
    const { data: { session } } = await supabase.auth.getSession();
    const accessResult = await actualizarAccesoUsuario(editando.id, formEdit, session?.access_token ?? '');
    if (!accessResult.success) {
      setEditError('No se confirmó el cambio de acceso: ' + accessResult.error);
      setEnviando(false);
      return;
    }

    if (formEdit.nueva_contrasena && formEdit.nueva_contrasena.trim() !== '') {
      if (formEdit.nueva_contrasena.length < 8) {
        setEditError("La nueva contraseña debe tener al menos 8 caracteres.");
        setEnviando(false);
        return;
      }

      const { data: { session } } = await supabase.auth.getSession();
      const resPwd = await actualizarContrasenaUsuario(editando.id, formEdit.nueva_contrasena, session?.access_token ?? '');
      if (!resPwd.success) {
        setEditFeedback({text: "Perfil actualizado, pero hubo un error al cambiar la contraseña: " + resPwd.error, error: true});
      } else {
        setEditFeedback({text: "Perfil y contraseña actualizados correctamente.", error: false});
      }
    } else {
      setEditFeedback({text: "Perfil actualizado correctamente.", error: false});
    }

    setEditando(null);
    cargarUsuarios();
    setEnviando(false);
  };

  const [disableUser, setDisableUser] = useState<StaffAccess | null>(null);
  const eliminarUsuario = async (user: StaffAccess) => {
    setEnviando(true);
    const { data: { session } } = await supabase.auth.getSession();
    const result = await desactivarAccesoUsuario(user.id, {
      nombre_completo: user.nombre_completo || user.email,
      telefono: user.telefono || '', rol: user.rol === 'Sin acceso' ? 'Cajero' : user.rol,
      eventos_asignados: user.eventos_asignados || [],
    }, session?.access_token ?? '');
    await cargarUsuarios();
    setEnviando(false);
    if (!result.success) throw new Error('No se confirmó la desactivación: ' + result.error);
  };

  const staffQuery = busqueda.trim().toLocaleLowerCase('es-MX');
  const visibleStaff = usuarios.filter(user => [user.rol, user.nombre_completo, user.email].some(value => value?.toLocaleLowerCase('es-MX').includes(staffQuery)));

  return (
    <section className="actv-reveal relative" data-console-staff-directory>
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
            <div className="space-y-1.5">
              <label className="text-sm font-semibold text-slate-700">Nombre Completo *</label>
              <input data-actv-field type="text" required aria-label="Nombre completo" value={form.nombre_completo} onChange={(e) => setForm({...form, nombre_completo: e.target.value})} className="w-full bg-slate-50 border border-slate-200 rounded-xl p-3.5 focus:border-slate-400 text-sm font-bold text-slate-900 placeholder:text-slate-400" />
            </div>

            <div className="space-y-1.5">
              <label className="text-[10px] font-bold text-slate-400 uppercase tracking-wider pl-1 flex items-center"><Phone className="w-3 h-3 mr-1.5"/> Teléfono *</label>
              <input data-actv-field type="tel" required aria-label="Teléfono" value={form.telefono} onChange={(e) => setForm({...form, telefono: e.target.value})} className="w-full bg-slate-50 border border-slate-200 rounded-xl p-3.5 focus:border-slate-400 text-sm font-medium text-slate-900 placeholder:text-slate-400" />
            </div>

            <div className="space-y-1.5">
              <label className="text-[10px] font-bold text-slate-400 uppercase tracking-wider pl-1 flex items-center"><Mail className="w-3 h-3 mr-1.5"/> Correo Electrónico *</label>
              <input data-actv-field type="email" required aria-label="Correo electrónico" value={form.email} onChange={(e) => setForm({...form, email: e.target.value})} className="w-full bg-slate-50 border border-slate-200 rounded-xl p-3.5 focus:border-slate-400 text-sm font-medium text-slate-900 placeholder:text-slate-400" />
            </div>

            <label className="flex gap-2 text-sm text-slate-700"><input type="checkbox" checked={useExistingAccount} onChange={e => { setUseExistingAccount(e.target.checked); setPendingUserId(undefined); }} />Usar cuenta existente, sin cambiar su contraseña</label>
            {!useExistingAccount && <div className="grid grid-cols-1 gap-4 pt-2">
              <div className="space-y-1.5">
                <label className="text-[10px] font-bold text-slate-400 uppercase tracking-wider pl-1 flex items-center"><Lock className="w-3 h-3 mr-1.5"/> Contraseña *</label>
                <input data-actv-field type="password" required minLength={8} aria-label="Contraseña" value={form.password} onChange={(e) => setForm({...form, password: e.target.value})} className="w-full bg-slate-50 border border-slate-200 rounded-xl p-3.5 focus:border-slate-400 text-sm font-mono tracking-widest text-slate-900 placeholder:text-slate-400" placeholder="••••••••" />
              </div>
              <div className="space-y-1.5">
                <label className="text-[10px] font-bold text-slate-400 uppercase tracking-wider pl-1 flex items-center"><Lock className="w-3 h-3 mr-1.5"/> Repetir Contraseña *</label>
                <input data-actv-field type="password" required minLength={8} aria-label="Repetir contraseña" value={form.confirmPassword} onChange={(e) => setForm({...form, confirmPassword: e.target.value})} className="w-full bg-slate-50 border border-slate-200 rounded-xl p-3.5 focus:border-slate-400 text-sm font-mono tracking-widest text-slate-900 placeholder:text-slate-400" placeholder="••••••••" />
              </div>
            </div>

            }
            <div className="pt-4 border-t border-slate-100 mt-2 space-y-1.5">
              <label className="text-sm font-semibold text-slate-700">Rol de Usuario *</label>
              <div className="relative group">
                <select data-actv-field aria-label="Rol operativo" value={form.rol} onChange={(e) => setForm({...form, rol: e.target.value, eventos_asignados: []})} className="w-full bg-slate-50 border border-slate-200 rounded-xl p-3.5 focus:border-slate-400 text-sm font-black text-slate-900 appearance-none cursor-pointer">
                  <option value="Cajero">Cajero</option>
                  <option value="PDV ACTV">PDV ACTV</option>
                  <option value="Moderador">Moderador de carrera</option>
                  <option value="Administrador">Administrador</option>
                </select>
                <ChevronDown className="absolute right-4 top-1/2 -translate-y-1/2 h-4 w-4 text-slate-400 pointer-events-none" />
              </div>
              <p className="text-sm text-slate-700">{roleDescriptions[form.rol]}</p>
            </div>

            {/* SECCIÓN REACTIVA DE ASIGNACIÓN DE EVENTOS (AUTO-ADD) */}
            {(form.rol === 'Moderador' || form.rol === 'Cajero') && (
              <div className="animate-in slide-in-from-top-2 bg-slate-50 p-5 rounded-2xl border border-slate-200 space-y-3 mt-4">
                <label className="block text-[10px] font-black text-slate-700 uppercase tracking-wider">Asignar Eventos Permitidos</label>

                <div className="relative">
                  <select data-actv-field aria-label="Añadir carrera a las asignaciones del usuario nuevo"
                    value=""
                    onChange={(e) => addEvento(e.target.value)}
                    className="w-full bg-white border border-slate-200 rounded-xl p-3 focus:border-slate-400 text-xs font-bold text-slate-600 appearance-none cursor-pointer"
                  >
                    <option value="" disabled>Añadir carrera a la lista...</option>
                    {eventos?.map((ev) => (
                      <option key={ev.id} value={ev.id}>{ev.nombre_carrera}</option>
                    ))}
                  </select>
                  <PlusCircle className="absolute right-3 top-1/2 -translate-y-1/2 h-4 w-4 text-slate-400 pointer-events-none" />
                </div>

                <div className="flex flex-wrap gap-2 pt-1">
                  {form.eventos_asignados.length === 0 && <p className="text-sm text-slate-700">Sin carreras asignadas, la cuenta no podrá operar ni consultar los directorios.</p>}
                  {form.eventos_asignados.map(id => {
                    const evt = eventos?.find((e) => e.id === id);
                    return evt ? (
                      <span key={id} className="bg-slate-900 text-white text-[10px] font-bold px-2.5 py-1.5 rounded-lg flex items-center shadow-sm animate-in zoom-in duration-200">
                        {evt.nombre_carrera}
                        <button data-actv-command="icon" type="button" aria-label={`Quitar la carrera ${evt.nombre_carrera}`} onClick={() => removeEvento(id)} className="ml-1">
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
          </form>
        </details>

        {/* ========================================================= */}
        {/* COLUMNA DER: LISTADO Y CONTROL                            */}
        {/* ========================================================= */}
        <div data-console-staff-list>
          {listError && <div role="alert" className="text-sm text-red-700">{listError} <button data-actv-command="text" type="button" onClick={()=>void cargarUsuarios()}>Reintentar</button></div>}
          <div className="relative group">
            <Search className="absolute left-4 top-1/2 -translate-y-1/2 h-5 w-5 text-slate-400 group-focus-within:text-slate-900 transition-colors" />
            <input data-actv-field
              type="text"
              aria-label="Buscar personal por nombre, rol o correo"
              placeholder="Buscar nombre, rol o correo"
              className="w-full bg-white border border-slate-200 p-4 pl-12 rounded-3xl text-sm shadow-sm focus:border-slate-400 text-slate-900 placeholder:text-slate-400 font-medium"
              onChange={(e) => setBusqueda(e.target.value)}
            />
          </div>

          <div data-console-staff-rows>
            {visibleStaff.map((u) => {
              const rL = u.rol?.toLowerCase() ?? "";
              const rolUI = !u.staff_active ? (u.staff_pending ? 'Pendiente de activación' : 'Sin acceso') : rL.includes('admin') ? 'Administrador' : rL.includes('pdv') ? 'PDV ACTV' : rL.includes('moderad') ? 'Moderador' : 'Cajero';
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
                        </span>
                      ))}
                    </div>
                  </div>
                </div>

                <div data-console-staff-actions>
                  <button data-actv-command="text" type="button" disabled={enviando} aria-label={`Editar acceso de ${u.nombre_completo || u.email}`} onClick={() => abrirEdicion(u)}>
                    <Edit className="w-4 h-4" aria-hidden="true" /> Editar acceso
                  </button>
                  {(u.staff_active || u.staff_pending) && <button data-actv-command="danger" type="button" disabled={enviando} aria-label={`Desactivar acceso de ${u.nombre_completo || u.email}`} onClick={() => setDisableUser(u)}>
                    <Trash2 className="w-4 h-4" aria-hidden="true" /> Desactivar acceso
                  </button>}
                </div>

              </div>
            )})}
            {visibleStaff.length === 0 && (
              <div className="p-10 text-center bg-white rounded-3xl ring-1 ring-slate-200">
                <UserCog className="w-10 h-10 text-slate-200 mx-auto mb-3" />
                <p className="text-slate-400 font-bold tracking-tight">{usuarios.length ? "No hay resultados. Prueba con otro nombre, rol o correo." : "No hay usuarios registrados aún."}</p>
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
              <div className="space-y-1.5">
                <label className="text-sm font-semibold text-slate-700">Nombre Completo</label>
                <input data-actv-field required aria-label="Nombre completo" value={formEdit.nombre_completo} onChange={(e) => setFormEdit({...formEdit, nombre_completo: e.target.value})} className="w-full bg-slate-50 border border-slate-200 p-3.5 rounded-xl text-slate-900 font-bold focus:border-slate-400 text-sm" />
              </div>

              <div className="space-y-1.5">
                <label className="text-sm font-semibold text-slate-700">Teléfono</label>
                <input data-actv-field type="tel" required aria-label="Teléfono" value={formEdit.telefono} onChange={(e) => setFormEdit({...formEdit, telefono: e.target.value})} className="w-full bg-slate-50 border border-slate-200 p-3.5 rounded-xl text-slate-900 focus:border-slate-400 text-sm font-medium" />
              </div>

              <div className="space-y-1.5">
                <label className="text-sm font-semibold text-slate-700">Rol Operativo</label>
                <div className="relative">
                  <select data-actv-field aria-label="Rol operativo" value={formEdit.rol} onChange={(e) => setFormEdit({...formEdit, rol: e.target.value, eventos_asignados: []})} className="w-full bg-slate-50 border border-slate-200 p-3.5 rounded-xl font-bold text-slate-900 appearance-none cursor-pointer focus:border-slate-400 text-sm">
                    <option value="Cajero">Cajero</option>
                    <option value="PDV ACTV">PDV ACTV</option>
                    <option value="Moderador">Moderador de carrera</option>
                    <option value="Administrador">Administrador</option>
                  </select>
                  <ChevronDown className="absolute right-4 top-1/2 -translate-y-1/2 h-4 w-4 text-slate-400 pointer-events-none" />
                </div>
                <p className="text-sm text-slate-700">{roleDescriptions[formEdit.rol]}</p>
              </div>

              {/* ASIGNACIÓN AUTO-ADD (EDICIÓN) */}
              {(formEdit.rol === 'Moderador' || formEdit.rol === 'Cajero') && (
                <div className="bg-slate-50 p-5 rounded-2xl border border-slate-200 space-y-3 mt-4">
                  <label className="block text-[10px] font-black text-slate-700 uppercase tracking-widest">Eventos Asignados</label>

                  <div className="relative">
                    <select data-actv-field aria-label="Añadir carrera a las asignaciones del usuario"
                      value=""
                      onChange={(e) => addEventoEdit(e.target.value)}
                      className="w-full bg-white border border-slate-200 rounded-xl p-3 text-xs text-slate-600 appearance-none cursor-pointer focus:border-slate-400 font-bold"
                    >
                      <option value="" disabled>Añadir carrera a la lista...</option>
                      {eventos?.map((ev) => <option key={ev.id} value={ev.id}>{ev.nombre_carrera}</option>)}
                    </select>
                    <PlusCircle className="absolute right-3 top-1/2 -translate-y-1/2 h-4 w-4 text-slate-400 pointer-events-none" />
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

              {/* RECUPERACIÓN DE CONTRASEÑA */}
              <div className="pt-5 mt-6 border-t border-slate-100">
                <label className="text-[10px] font-bold text-slate-400 uppercase mb-1.5 flex items-center tracking-wider pl-1"><Lock className="w-3 h-3 mr-1.5"/> Cambiar contraseña (opcional)</label>
                <input data-actv-field
                  type="password"
                  minLength={8}
                  aria-label="Nueva contraseña (opcional)" value={formEdit.nueva_contrasena}
                  onChange={(e) => setFormEdit({...formEdit, nueva_contrasena: e.target.value})}
                  placeholder="Escribe para cambiarla..."
                  className="w-full bg-slate-50 border border-slate-200 p-3.5 rounded-xl font-mono tracking-widest text-slate-900 placeholder:text-slate-400 text-sm focus:border-slate-400"
                />
                <p className="text-sm text-slate-600 mt-2">Si la dejas en blanco, conservará la contraseña actual intacta.</p>
              </div>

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
