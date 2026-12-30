'use client';

import Image from 'next/image';
import { OperationsConfirm } from '../../shared/ui/OperationsDialog';
import { ChevronDown, Plus, Globe, Download } from 'lucide-react';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { supabase } from '@/shared/supabase/client';
import { whatsappNumber } from '@/lib/actv-whatsapp-number';
import { readExportSnapshot, spreadsheetCell } from '@/features/event-operations/complete-export';

type ClubFields = {
  nombre: string; responsable1: string; telefono1: string; responsable2: string; telefono2: string;
  logo_url: string; facebook_url: string; instagram_url: string; web_url: string;
};
type Club = ClubFields & { id: number; total_atletas: number };
type Member = { id: string; nombre: string; apellido: string; telefono: string | null;
  club: string | null; talla_playera: string | null; genero: string | null };
type Page<T> = { total: number; rows: T[] };
type PageResult<T> = { key: string; page: Page<T> | null; error: string };
const pageSize = 25;
const empty: ClubFields = { nombre: '', responsable1: '', telefono1: '', responsable2: '', telefono2: '',
  logo_url: '', facebook_url: '', instagram_url: '', web_url: '' };
const labels: Record<keyof ClubFields, string> = { nombre: 'Club o equipo', responsable1: 'Responsable principal',
  telefono1: 'Teléfono principal', responsable2: 'Responsable secundario', telefono2: 'Teléfono secundario',
  logo_url: 'URL del logo', facebook_url: 'Facebook', instagram_url: 'Instagram', web_url: 'Sitio web' };
const button = 'rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm font-semibold disabled:opacity-50';
const field = 'w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm';
const safeUrl = (url: string | null | undefined) => /^https?:\/\/[^\s]+$/i.test(url ?? '') ? url! : undefined;


const html = (value: unknown) => String(value ?? '').replace(/[&<>"']/g, character => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[character]!));


/** Global directory authority is checked on every server request. */
export default function EventOperationsClubs({ manager = false }: { manager?: boolean }) {
  const [query, setQuery] = useState('');
  const [sort, setSort] = useState('az');
  const [offset, setOffset] = useState(0);
  const [listResult, setListResult] = useState<PageResult<Club> | null>(null);
  const [refresh, setRefresh] = useState(0);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  const [form, setForm] = useState<ClubFields>(empty);
  const [editing, setEditing] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);
  const mutation = useRef(false);
  const editor = useRef<HTMLDetailsElement>(null);
  const [selected, setSelected] = useState<Club | null>(null);
  const membersHeading = useRef<HTMLHeadingElement>(null);
  const memberOpener = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (selected) membersHeading.current?.focus();
  }, [selected]);
  const [memberQuery, setMemberQuery] = useState('');
  const [memberOffset, setMemberOffset] = useState(0);
  const [memberResult, setMemberResult] = useState<PageResult<Member> | null>(null);
  const [exporting, setExporting] = useState(false);
  const exportController = useRef<AbortController | null>(null);
  const listKey = JSON.stringify([query, sort, offset, refresh]);
  const memberKey = JSON.stringify([selected?.id, memberQuery, memberOffset, refresh]);
  const loading = listResult?.key !== listKey;
  const result = loading ? null : listResult.page;
  const listError = loading ? '' : listResult.error;
  const membersLoading = memberResult?.key !== memberKey;
  const members = membersLoading ? null : memberResult.page;
  const memberError = membersLoading ? '' : memberResult.error;

  useEffect(() => {
    const controller = new AbortController();
    const timer = setTimeout(() => {
    void (async () => {
      try {
        const { data, error: failure } = await supabase.rpc('actv_operations_clubs', {
          p_query: query.trim(), p_offset: offset, p_limit: pageSize, p_sort: sort,
        }).abortSignal(controller.signal);
        if (controller.signal.aborted) return;
        if (failure) throw failure;
        const page = data as Page<Club>;
        const lastOffset = Math.max(0, Math.floor((page.total - 1) / pageSize) * pageSize);
        if (offset > lastOffset) {
          setOffset(lastOffset);
          return;
        }
        setListResult({ key: listKey, page, error: '' });
      } catch (failure) {
        if (!controller.signal.aborted) setListResult({ key: listKey, page: null, error: (failure as { message?: string }).message || 'No se pudo cargar el directorio.' });
      }
    })();
    }, 180);
    return () => { clearTimeout(timer); controller.abort(); };
  }, [query, sort, offset, listKey]);

  useEffect(() => {
    if (!selected) return;
    const controller = new AbortController();
    const timer = setTimeout(() => {
    void (async () => {
      try {
        const { data, error: failure } = await supabase.rpc('actv_operations_club_members', {
          p_club_id: selected.id, p_query: memberQuery.trim(), p_offset: memberOffset, p_limit: pageSize,
        }).abortSignal(controller.signal);
        if (controller.signal.aborted) return;
        if (failure) throw failure;
        const page = data as Page<Member>;
        const lastOffset = Math.max(0, Math.floor((page.total - 1) / pageSize) * pageSize);
        if (memberOffset > lastOffset) {
          setMemberOffset(lastOffset);
          return;
        }
        setMemberResult({ key: memberKey, page, error: '' });
      } catch (failure) {
        if (!controller.signal.aborted) setMemberResult({ key: memberKey, page: null, error: (failure as { message?: string }).message || 'No se pudieron cargar los integrantes.' });
      }
    })();
    }, 180);
    return () => { clearTimeout(timer); controller.abort(); };
  }, [selected, memberQuery, memberOffset, memberKey]);
  useEffect(() => () => exportController.current?.abort(), []);

  async function save(event: FormEvent) {
    event.preventDefault();
    if (mutation.current) return;
    mutation.current = true; setBusy(true); setError(''); setMessage('');
    try {
      const { data, error: failure } = await supabase.rpc('actv_save_club', { p_club_id: editing, p_fields: form });
      if (failure) throw failure;
      if (!data?.id) throw new Error('No se confirmó el club. Consulta el directorio antes de volver a registrar.');
      setMessage('Club guardado. Las inscripciones conservan su club aceptado; el cambio del nombre del directorio no reasigna perfiles.');
      setForm(empty); setEditing(null); setSelected(null); setRefresh(value => value + 1);
      closeEditor();
    } catch (failure) { setError((failure as { message?: string }).message || 'No se pudo confirmar el cambio. Consulta el directorio antes de repetirlo.'); }
    finally { mutation.current = false; setBusy(false); }
  }
  const [deleteClub, setDeleteClub] = useState<Club | null>(null);
  async function remove(club: Club) {
    if (mutation.current) return;
    mutation.current = true; setBusy(true); setError(''); setMessage('');
    try {
      if (!manager) throw new Error('Solo administración puede eliminar clubes.');
      const { data, error: failure } = await supabase.rpc('actv_delete_club', { p_club_id: club.id });
      if (failure || data !== true) throw new Error('No se confirmó la eliminación. Actualiza el directorio y revisa tus permisos.');
      if (selected?.id === club.id) setSelected(null);
      if (editing === club.id) { setEditing(null); setForm(empty); closeEditor(); }
      setMessage('Club retirado del directorio; perfiles e inscripciones conservados.');
      setRefresh(value => value + 1);
    } catch (failure) { throw new Error((failure as { message?: string }).message || 'No se pudo confirmar la eliminación. Actualiza el directorio.'); }
    finally { mutation.current = false; setBusy(false); }
  }
  function closeEditor() {
    if (!editor.current) return;
    editor.current.open = false;
    editor.current.querySelector('summary')?.focus();
  }
  function edit(club: Club) {
    setEditing(club.id); setSelected(null); setMessage('');
    if (editor.current) {
      editor.current.open = true;
      requestAnimationFrame(() => editor.current?.querySelector('input')?.focus());
    }
    setForm(Object.fromEntries(Object.keys(empty).map(key => [key, club[key as keyof ClubFields] || ''])) as ClubFields);
  }
  async function exportDirectory(format: 'csv' | 'xls') {
    if (exportController.current) return;
    const controller = new AbortController(); exportController.current = controller;
    setExporting(true); setError(''); setMessage('Preparando la exportación de clubes…');
    try {
      const clubs = await readExportSnapshot<Club>({ p_kind: 'clubs', p_query: query.trim(), p_sort: sort }, controller.signal);
      const headers = ['Club', 'Atletas', 'Responsable principal', 'Teléfono principal', 'Responsable secundario', 'Teléfono secundario', 'Logo', 'Facebook', 'Instagram', 'Sitio web'];
      const rows = clubs.map(club => [club.nombre, club.total_atletas, club.responsable1, club.telefono1, club.responsable2, club.telefono2,
        club.logo_url, club.facebook_url, club.instagram_url, club.web_url]);
      const content = format === 'csv'
        ? '\uFEFF' + [headers, ...rows].map(row => row.map(value => '"' + spreadsheetCell(value).replaceAll('"', '""') + '"').join(',')).join('\r\n')
        : '<html><head><meta charset="utf-8"></head><body><table>' + [headers, ...rows].map(row => '<tr>' + row.map(value => '<td>' + html(spreadsheetCell(value)) + '</td>').join('') + '</tr>').join('') + '</table></body></html>';
      const objectUrl = URL.createObjectURL(new Blob([content], { type: format === 'csv' ? 'text/csv;charset=utf-8' : 'application/vnd.ms-excel;charset=utf-8' }));
      const link = document.createElement('a'); link.href = objectUrl; link.download = `Clubes-ACTV-${Date.now()}.${format}`;
      link.click(); setTimeout(() => URL.revokeObjectURL(objectUrl), 1000);
      setMessage(`${clubs.length} clubes exportados de la búsqueda actual. Los conteos corresponden al directorio consultado.`);
    } catch (failure) { if (!controller.signal.aborted) { setMessage(''); setError((failure as { message?: string }).message || 'No se pudo exportar el directorio.'); } }
    finally { exportController.current = null; if (!controller.signal.aborted) setExporting(false); }
  }

  const contactFields: (keyof ClubFields)[] = ['nombre', 'responsable1', 'telefono1', 'responsable2', 'telefono2'];
  const mediaFields: (keyof ClubFields)[] = ['logo_url', 'facebook_url', 'instagram_url', 'web_url'];
  function renderClubField(key: keyof ClubFields) {
    return <label key={key} className="grid gap-1 text-sm font-semibold">
      {labels[key]}{['nombre', 'responsable1', 'telefono1'].includes(key) ? ' *' : ''}
      <input className={field} type={key.endsWith('_url') ? 'url' : key.startsWith('telefono') ? 'tel' : 'text'}
        required={['nombre', 'responsable1', 'telefono1'].includes(key)} maxLength={key.endsWith('_url') ? 2048 : key.startsWith('telefono') ? 30 : 150}
        value={form[key]} disabled={busy} onChange={event => setForm(previous => ({ ...previous, [key]: event.target.value }))} />
    </label>;
  }

  return <section className="space-y-6" aria-label="Directorio de clubes">
    {error && <p role="alert" className="rounded-lg bg-red-50 p-3 text-red-800">{error}</p>}
    {message && <p role="status" className="rounded-lg bg-slate-100 p-3 text-sm">{message}</p>}
    <details ref={editor} data-actv-task>
      <summary data-actv-disclosure><Plus size={17} aria-hidden="true" /> {editing === null ? 'Registrar club' : 'Editar club'} <ChevronDown size={16} data-actv-chevron aria-hidden="true" /></summary>
      <form aria-label={editing === null ? 'Registrar club' : 'Editar club'} onSubmit={event => void save(event)} onInvalid={event => {
        const section = (event.target as HTMLElement).closest('details');
        if (section) section.open = true;
      }} className="space-y-3">
      <div className="grid gap-3 md:grid-cols-2">{contactFields.map(renderClubField)}</div>
      <details data-console-disclosure>
        <summary data-actv-disclosure><Globe size={19} aria-hidden="true" /><span data-console-disclosure-copy><strong>Logo y redes sociales</strong><span>{mediaFields.filter(key => Boolean(form[key])).length} enlaces registrados</span></span></summary>
        <div data-console-disclosure-body className="grid gap-3 md:grid-cols-2">{mediaFields.map(renderClubField)}</div>
      </details>
      {editing !== null && <p className="text-xs text-slate-600">Cambiar el nombre del directorio conserva los textos de club en perfiles y en inscripciones anteriores.</p>}
      <div className="flex gap-2"><button data-actv-command="primary" type="submit" className={button} disabled={busy}>{busy ? 'Guardando…' : 'Guardar club'}</button>
        {editing !== null && <button data-actv-command="text" type="button" className={button} disabled={busy} onClick={() => { setEditing(null); setForm(empty); closeEditor(); }}>Cancelar edición</button>}</div>
      </form>
    </details>
    <div className="flex flex-wrap items-end gap-3">
      <label className="min-w-48 flex-1 text-sm">Buscar club o responsable<input type="search" maxLength={120} className={field} value={query} disabled={exporting} onChange={event => { setQuery(event.target.value); setOffset(0); }} /></label>
      <label className="text-sm">Orden<select className={field} value={sort} disabled={exporting} onChange={event => { setSort(event.target.value); setOffset(0); }}>
        <option value="az">A–Z</option><option value="za">Z–A</option><option value="mayor">Más integrantes</option><option value="menor">Menos integrantes</option>
      </select></label>
      <button data-actv-command="text" type="button" className={button} disabled={loading} onClick={() => setRefresh(value => value + 1)}>Actualizar</button>
    </div>
    {manager && <details data-actv-task>
      <summary data-actv-disclosure><Download size={19} aria-hidden="true" /> Exportar directorio <ChevronDown size={16} data-actv-chevron aria-hidden="true" /></summary>
      <div className="flex flex-wrap gap-2">
      <button data-actv-command="secondary" type="button" className={button} disabled={exporting || loading || !result} onClick={() => void exportDirectory('csv')}>Exportar búsqueda CSV</button>
      <button data-actv-command="secondary" type="button" className={button} disabled={exporting || loading || !result} onClick={() => void exportDirectory('xls')}>Exportar búsqueda Excel</button>
      </div>
    </details>}
    {loading && <p role="status">Consultando clubes…</p>}
    {listError && <p role="alert" className="actv-feedback" data-console-feedback="error">{listError} <button data-actv-command="text" type="button" onClick={() => setRefresh(value => value + 1)}>Reintentar</button></p>}
    <div className={selected ? "grid items-start gap-5 xl:grid-cols-2" : "space-y-4"}>
      <div className="order-last space-y-3 xl:order-first">
    {result && <>
      <p className="text-sm text-slate-600">{result.total} {result.total === 1 ? 'club encontrado' : 'clubes encontrados'} · página {Math.floor(offset / pageSize) + 1}</p>
      {!result.rows.length && <p>{query.trim() ? 'No encontramos clubes con ese nombre o responsable.' : 'No hay clubes en el directorio.'}</p>}
      <ul className="divide-y divide-slate-200 border border-slate-200">{result.rows.map(club => {
        const logo = safeUrl(club.logo_url);
        return <li key={club.id} className={selected?.id === club.id ? "space-y-2 bg-slate-50 px-4 py-3" : "space-y-2 px-4 py-3"}>
          <div className="flex items-start gap-3">
            {logo && <Image unoptimized src={logo} alt={`Logo de ${club.nombre}`} width={64} height={64} className="h-16 w-16 rounded-lg object-contain" />}
            <div className="min-w-0 flex-1"><h3 className="font-semibold text-base">{club.nombre}</h3>
              {(club.responsable1 || club.telefono1) && <p className="mt-1 text-sm">{club.responsable1}{club.telefono1 && <> · <a href={`tel:${club.telefono1.replace(/[^+\d]/g, '')}`} className="underline">{club.telefono1}</a></>}</p>}
              {(club.responsable2 || club.telefono2) && <p className="text-sm">{club.responsable2}{club.telefono2 && <> · <a href={`tel:${club.telefono2.replace(/[^+\d]/g, '')}`} className="underline">{club.telefono2}</a></>}</p>}
              <div className="flex flex-wrap gap-3 text-sm">{(['facebook_url', 'instagram_url', 'web_url'] as const).map(key => safeUrl(club[key]) && <a key={key} href={safeUrl(club[key])} target="_blank" rel="noopener noreferrer" className="underline">{labels[key]}</a>)}</div>
            </div>
          </div>
          <div className="flex flex-wrap gap-2"><button data-actv-command="secondary" aria-expanded={selected?.id === club.id} type="button" className={button} disabled={loading || busy} onClick={event => { if (selected?.id === club.id) { membersHeading.current?.focus(); return; } memberOpener.current = event.currentTarget; setSelected(club); setMemberResult(null); setMemberQuery(''); setMemberOffset(0); }}>Ver integrantes{Number.isFinite(club.total_atletas) ? ' · ' + club.total_atletas : ''}</button>
            <button data-actv-command="text" type="button" className={button} disabled={loading || busy} onClick={() => edit(club)}>Editar</button>
            {manager && <button data-actv-command="danger" type="button" className={button} disabled={loading || busy} onClick={() => setDeleteClub(club)}>Eliminar del directorio</button>}
          </div>
        </li>;
      })}</ul>
      {result.total > pageSize && <div className="flex gap-2"><button data-actv-command="text" type="button" className={button} disabled={loading || offset === 0} onClick={() => setOffset(value => Math.max(0, value - pageSize))}>Anterior</button>
        <button data-actv-command="text" type="button" className={button} disabled={loading || offset + pageSize >= result.total} onClick={() => setOffset(value => value + pageSize)}>Siguiente</button></div>}
    </>}
      </div>
    {selected && <section className="order-first space-y-3 border border-slate-200 bg-white p-4 xl:order-last xl:sticky xl:top-4" aria-label={`Integrantes de ${selected.nombre}`}>
      <div className="flex items-center justify-between gap-3"><h3 ref={membersHeading} tabIndex={-1} className="font-semibold text-base">Integrantes de {selected.nombre}</h3><button data-actv-command="text" type="button" className={button} onClick={() => { setSelected(null); memberOpener.current?.focus(); }}>Cerrar integrantes</button></div>
      <label className="block text-sm">Buscar nombre o teléfono<input type="search" maxLength={120} className={field} value={memberQuery} onChange={event => { setMemberQuery(event.target.value); setMemberOffset(0); }} /></label>
      {membersLoading && <p role="status">Consultando integrantes…</p>}{memberError && <p role="alert" className="actv-feedback" data-console-feedback="error">{memberError} <button data-actv-command="text" type="button" onClick={() => setRefresh(value => value + 1)}>Reintentar</button></p>}
      {members && <><p className="text-sm">{members.total} integrantes encontrados · página {Math.floor(memberOffset / pageSize) + 1}</p>
        {!members.rows.length && <p className="text-sm text-slate-600">{memberQuery.trim() ? 'No encontramos integrantes con ese nombre o teléfono.' : 'Este club todavía no tiene integrantes registrados.'}</p>}
        <ul className="divide-y divide-slate-200">{members.rows.map(member => <li key={member.id} className="py-3">
          <p className="font-semibold">{member.nombre} {member.apellido}</p><p className="text-sm">Talla: {member.talla_playera || 'Sin dato'} · Género: {member.genero || 'Sin dato'}</p>
          {member.telefono?.startsWith('•') ? <span>{member.telefono}</span> : member.telefono && <div className="mt-1 flex gap-3 text-sm"><a href={`tel:${member.telefono.replace(/[^+\d]/g, '')}`} className="underline">Llamar: {member.telefono}</a>
            {whatsappNumber(member.telefono) && <a href={`https://wa.me/${whatsappNumber(member.telefono)}?text=${encodeURIComponent(`Hola ${member.nombre}, te contactamos de ACTV.`)}`} target="_blank" rel="noopener noreferrer" className="underline">WhatsApp</a>}</div>}
        </li>)}</ul>
        {members.total > pageSize && <div className="flex gap-2"><button data-actv-command="text" type="button" className={button} disabled={membersLoading || memberOffset === 0} onClick={() => setMemberOffset(value => Math.max(0, value - pageSize))}>Anterior</button>
          <button data-actv-command="text" type="button" className={button} disabled={membersLoading || memberOffset + pageSize >= members.total} onClick={() => setMemberOffset(value => value + pageSize)}>Siguiente</button></div>}
      </>}
    </section>}
    </div>
    {deleteClub && <OperationsConfirm label="Eliminar club" description={`¿Eliminar "${deleteClub.nombre}" del directorio? Sus perfiles e inscripciones se conservarán.`} action="Eliminar del directorio" onDismiss={() => setDeleteClub(null)} onConfirm={() => remove(deleteClub)} />}
  </section>;
}
