'use client';

import { useEffect, useState } from 'react';
import { supabase } from '@/shared/supabase/client';

type Owner = { id: string; name: string; can_publish: boolean };

export default function RaceOwnerField({ onPublishChange }: { onPublishChange?: (allowed: boolean) => void }) {
  const [owners, setOwners] = useState<Owner[] | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    async function load() {
      try {
        const { data, error } = await supabase.rpc('actv_race_owners').abortSignal(controller.signal);
        if (!controller.signal.aborted) {
          const rows = !error && Array.isArray(data) ? data as Owner[] : [];
          setOwners(rows);
          onPublishChange?.(rows.length === 1 && rows[0].can_publish === true);
        }
      } catch {
        if (!controller.signal.aborted) setOwners([]);
      }
    }
    void load();
    return () => controller.abort();
  }, [onPublishChange]);

  return <label data-race-owner>Organizador responsable
    <select key={owners?.length} name="organizer_id" required
      onChange={event => onPublishChange?.(owners?.find(o => o.id === event.target.value)?.can_publish === true)}
      defaultValue={owners?.length === 1 ? owners[0].id : ''}>
      <option value="">{!owners ? 'Cargando organizadores…' : owners.length
        ? 'Selecciona el organizador' : 'Sin organizadores disponibles. Recarga la página.'}</option>
      {owners?.map(owner => <option key={owner.id} value={owner.id}>
        {owner.name}{owners.length > 1 && ' · ' + owner.id.slice(-8)}
      </option>)}
    </select>
  </label>;
}
