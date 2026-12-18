import { useEffect, useRef } from 'react';
import type { IntakeReview } from '../lib/staff-athlete-intake';
import type { Athlete } from '../lib/legacy-types';

export default function AthleteIdentityReview({ review, onUse, onSearchDirectory, searchLabel = 'Ir al padrón', busy }: {
  review: IntakeReview;
  onUse?: (athlete: Athlete) => void;
  onSearchDirectory?: () => void;
  searchLabel?: string;
  busy: boolean;
}) {
  const exact = review.candidates.some(candidate => candidate.exact);
  const container = useRef<HTMLElement>(null);
  useEffect(() => {
    container.current?.focus({preventScroll:true});
    container.current?.scrollIntoView({block:'nearest'});
  }, [review.key]);
  return <section ref={container} tabIndex={-1} aria-label="Revisar fichas del padrón" className="grid gap-3 border border-[var(--actv-rule)] bg-white p-3">
    <div>
      <h3 className="text-sm font-bold text-[var(--actv-ink)]">{exact ? 'La ficha ya existe' : 'Revisa las fichas antes de registrar'}</h3>
      <p role="status" className="mt-1 text-sm text-slate-700">{exact
        ? 'Coinciden nombre, teléfono y fecha de nacimiento. Utiliza la ficha existente.'
        : review.nameContactWarning
          ? 'Hay un perfil con ese nombre y terminación de teléfono. Revisa el padrón antes de guardar.'
          : 'Este teléfono aparece en otras fichas. Comprueba los datos para identificar a cada persona.'}</p>
    </div>
    {review.candidates.length > 0 && <ul className="divide-y divide-[var(--actv-rule)]">
      {review.candidates.map(({ athlete, sameName, exact }) => <li key={athlete.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
        <div className="min-w-0 flex-1">
          <strong className="text-sm">{athlete.nombre} {athlete.apellido}</strong>
          <p className="text-sm text-slate-600 break-words">{[athlete.telefono, athlete.talla_playera && 'Talla '+athlete.talla_playera, athlete.club].filter(Boolean).join(' · ')}</p>
          {sameName && athlete.fecha_nacimiento && <p className="text-sm text-slate-600">Nacimiento {athlete.fecha_nacimiento}</p>}
          {exact && <p className="text-sm font-semibold text-[var(--actv-ink)]">Coincidencia de identidad</p>}
        </div>
        {onUse && <button data-actv-command="secondary" type="button" disabled={busy} onClick={() => onUse(athlete)}
          aria-label={'Utilizar ficha de ' + athlete.nombre + ' ' + athlete.apellido + (sameName && athlete.fecha_nacimiento ? ', nacimiento ' + athlete.fecha_nacimiento : '')}>Utilizar ficha</button>}
      </li>)}
    </ul>}
    {!exact && <p className="text-sm text-slate-700">Si confirmaste que es otra persona, puedes guardar una ficha nueva.</p>}
    {onSearchDirectory && <div className="flex flex-wrap gap-2">
      <button data-actv-command="secondary" type="button" disabled={busy} onClick={onSearchDirectory}>{searchLabel}</button>
    </div>}
  </section>;
}
