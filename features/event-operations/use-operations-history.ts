'use client';

import { useEffect, useRef, useState } from 'react';
import { supabase } from '../../shared/supabase/client';
import type { AthleteHistory, Registration } from './staff-types';

export function useOperationsHistory() {
  const [history, setHistory] = useState<AthleteHistory | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const request = useRef<AbortController | null>(null);

  useEffect(() => () => request.current?.abort(), []);

  function close() {
    request.current?.abort();
    setHistory(null);
  }

  async function open(athleteId: string, athlete: AthleteHistory['atleta']) {
    request.current?.abort();
    const controller = new AbortController();
    request.current = controller;
    setHistory({ atleta: athlete, inscripciones: [] });
    setError('');
    setLoading(true);
    try {
      const rows: Registration[] = [];
      for (let offset = 0;; offset += 100) {
        const { data, error } = await supabase.rpc('actv_operations_history', {
          p_athlete_id: athleteId, p_offset: offset, p_limit: 100,
        }).abortSignal(controller.signal);
        if (controller.signal.aborted) return;
        if (error) throw error;
        const page = data as { rows: Registration[]; total: number };
        rows.push(...page.rows);
        if (rows.length >= page.total || !page.rows.length) break;
      }
      setHistory({ atleta: athlete, inscripciones: rows });
    } catch {
      if (!controller.signal.aborted) setError('No se pudo consultar el historial. Cierra la ficha y vuelve a intentarlo.');
    } finally {
      if (!controller.signal.aborted) setLoading(false);
    }
  }
  return { history, loading, error, open, close };
}
