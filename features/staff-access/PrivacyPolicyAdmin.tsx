'use client';

import Link from '../../shared/ui/RouteLink';
import { useEffect, useRef, useState } from 'react';
import { supabase } from '@/shared/supabase/client';
import type { PrivacyAdminState, PrivacyFields } from '@/shared/auth/privacy-policy';
import { OperationsConfirm } from '../../shared/ui/OperationsDialog';
import styles from '../event-operations/EventOperations.module.css';

const emptyFields: PrivacyFields = {
  controller_name: '', domicile: '', arco_email: '', notice_text: '', source_reference: '',
};

export default function PrivacyPolicyAdmin() {
  const [state,setState]=useState<PrivacyAdminState | null>(null);
  const [fields,setFields]=useState<PrivacyFields>(emptyFields);
  const [error,setError]=useState('');
  const [notice,setNotice]=useState('');
  const [busy,setBusy]=useState(false);
  const [loading,setLoading]=useState(true);
  const [approved,setApproved]=useState(false);
  const [confirmWithdrawal,setConfirmWithdrawal]=useState(false);
  const [reload,setReload]=useState(0);
  const saving=useRef(false);

  useEffect(()=>{
    const controller=new AbortController();
    void supabase.rpc('actv_admin_privacy_policy').abortSignal(controller.signal).then(({data,error})=>{
      if(controller.signal.aborted)return;
      if(error || !data){setState(null);setError('No se pudo consultar el aviso.');setLoading(false);return;}
      const loaded=data as PrivacyAdminState;
      setState(loaded);
      setFields(loaded.latest ? {
        controller_name:loaded.latest.controller_name,domicile:loaded.latest.domicile,
        arco_email:loaded.latest.arco_email,notice_text:loaded.latest.notice_text,source_reference:loaded.latest.source_reference,
      } : emptyFields);
      setApproved(false);
      setError('');
      setLoading(false);
    },()=>{if(!controller.signal.aborted){setState(null);setError('No se pudo consultar el aviso.');setLoading(false);}});
    return ()=>controller.abort();
  },[reload]);

  function update(key:keyof PrivacyFields,value:string) {
    setFields(current=>({...current,[key]:value}));
    setApproved(false);
  }

  async function save(action:'draft'|'publish'|'withdraw') {
    if(saving.current || loading || !state)return;
    if(action==='publish' && !approved)return;
    saving.current=true;
    setBusy(true); setNotice(''); setError('');
    try {
      const result=await supabase.rpc('actv_save_privacy_policy',{
        p_expected_revision:state.latest?.revision ?? 0,p_action:action,
        p_controller_name:fields.controller_name,p_domicile:fields.domicile,p_arco_email:fields.arco_email,
        p_notice_text:fields.notice_text,p_source_reference:fields.source_reference,
      });
      if(result.error || !result.data)throw new Error(result.error?.message ?? 'No se pudo confirmar la revisión.');
      setState(result.data as PrivacyAdminState);
      setApproved(false);
      setNotice(action==='draft'?'Borrador guardado.':action==='publish'?'Aviso publicado.':'Aviso retirado. Las nuevas inscripciones reales quedan pausadas.');
    } catch(failure) {
      const message=failure instanceof Error?failure.message:'No se pudo confirmar la revisión.';
      setError(message+' Si el guardado cambió en otra sesión, vuelve a consultar antes de continuar.');
      if(action==='withdraw')throw new Error(message);
    } finally {saving.current=false;setBusy(false);}
  }

  const readyToPublish=Object.values(fields).every(value=>value.trim()) && /^[A-Za-z0-9._+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}$/.test(fields.arco_email.trim());

  return <section className={styles.maintenanceDesk} aria-label="Aviso de privacidad y ARCO">
    <p className={styles.muted}>Identidad y contacto oficial del responsable de los datos. Usa un documento validado por ACTV y un correo que la persona responsable haya comprobado.</p>
    {loading && <p role="status" className={styles.muted}>Consultando aviso de privacidad…</p>}
    {state && <>
      <p className={styles.notice}>{state.published ? 'Aviso vigente. Versión ACTV-'+state.published.revision : 'Pendiente de publicación. Las nuevas inscripciones reales requieren un aviso vigente.'}</p>
      {state.published && <p><Link href="/privacidad" target="_blank" rel="noopener noreferrer" className="underline">Consultar aviso publicado</Link></p>}
      {state.latest && state.latest.action==='draft' && <p className={styles.muted}>Borrador guardado, revisión {state.latest.revision}.</p>}
      <form className={styles.recordEditor} aria-busy={busy || loading} onSubmit={event=>{event.preventDefault();void save('draft');}}>
        <fieldset disabled={busy || loading} className={styles.recordEditor + ' min-w-0'}>
        <label>Responsable (nombre o razón social)
          <input className="actv-control" maxLength={250} value={fields.controller_name} onChange={event=>update('controller_name',event.target.value)} />
        </label>
        <label>Domicilio del responsable
          <input className="actv-control" maxLength={1000} value={fields.domicile} onChange={event=>update('domicile',event.target.value)} />
        </label>
        <label>Correo oficial para derechos ARCO y revocaciones
          <input className="actv-control" type="email" maxLength={254} value={fields.arco_email} onChange={event=>update('arco_email',event.target.value)} />
        </label>
        <label>Texto del aviso aprobado
          <textarea className="actv-control" rows={15} maxLength={17000} value={fields.notice_text} onChange={event=>update('notice_text',event.target.value)} />
        </label>
        <label>Referencia interna del documento y su aprobación
          <input className="actv-control" maxLength={1500} value={fields.source_reference} onChange={event=>update('source_reference',event.target.value)} />
        </label>
        <label className="flex! items-start gap-2">
          <input className="mt-1" type="checkbox" checked={approved} onChange={event=>setApproved(event.target.checked)} />
          <span>Confirmo que ACTV aprobó el aviso, la identidad y el domicilio del responsable, y que el correo recibe las solicitudes de titulares.</span>
        </label>
        <div className="flex flex-wrap items-center gap-3">
          <button data-actv-command="secondary" type="submit" disabled={busy}>Guardar borrador</button>
          <button data-actv-command="primary" type="button" disabled={busy || !approved || !readyToPublish} onClick={()=>void save('publish')}>Publicar aviso</button>
          {state.published && <button data-actv-command="danger" type="button" disabled={busy} onClick={()=>setConfirmWithdrawal(true)}>Retirar aviso</button>}
        </div>
        </fieldset>
      </form>
    </>}
    {notice && <p className={styles.recordMessage} role="status">{notice}</p>}
    {error && <p className={styles.error} role="alert">{error}</p>}
    <button data-actv-command="text" type="button" disabled={busy || loading} onClick={()=>{setLoading(true);setError('');setReload(value=>value+1);}}>Volver a consultar</button>
    {confirmWithdrawal && <OperationsConfirm label="Retirar aviso publicado"
      description="La página dejará de mostrar el aviso y las nuevas inscripciones reales quedarán pausadas. Podrás seguir consultando y recuperando órdenes existentes."
      action="Retirar aviso" onDismiss={()=>setConfirmWithdrawal(false)} onConfirm={()=>save('withdraw')}/>}
  </section>;
}
