'use client';
import { FileText } from 'lucide-react';
import type { RegistrationPolicy } from '../lib/registration-contract';

export default function RegistrationConsentFields({ policy, notice, waiver, onNotice, onWaiver, staff = false, fieldHints }: {
  policy: RegistrationPolicy | null; notice: boolean; waiver: boolean;
  onNotice: (value: boolean) => void; onWaiver: (value: boolean) => void; staff?: boolean;
  fieldHints?: Record<'notice' | 'waiver', { id: string; error?: string }>;
}) {
  if (!policy?.notice_version && !policy?.waiver_version) return null;
  return <div className="space-y-3 rounded-lg border border-slate-200 p-3 text-sm text-slate-900">
    {([['notice', 'Aviso de privacidad', policy.notice_version, policy.notice_text, notice, onNotice],
      ['waiver', 'Condiciones de participación', policy.waiver_version, policy.waiver_text, waiver, onWaiver]] as const)
      .filter(([, , version]) => version).map(([key, label, version, text, checked, change]) => {
        const hint = fieldHints?.[key];
        const errorId = hint?.error ? hint.id + '-error' : undefined;
        return <section key={key}>
          <details data-console-disclosure={staff || undefined}><summary data-actv-disclosure={staff || undefined} className="cursor-pointer font-semibold">{staff && <FileText size={18} aria-hidden="true" />} {label} · versión {version}</summary><p data-console-disclosure-body={staff || undefined} className={staff ? "whitespace-pre-wrap" : "mt-2 whitespace-pre-wrap"}>{text}</p></details>
          <label className={hint ? 'mt-2 flex min-h-11 cursor-pointer items-center gap-2 py-2' : 'mt-2 flex items-start gap-2'}>
            <input type="checkbox" required id={hint?.id}
            aria-invalid={hint?.error ? true : undefined}
            aria-describedby={errorId} checked={checked} onChange={event => change(event.target.checked)} />
            <span>{staff ? 'Mostré este documento y registro la aceptación comunicada para esta inscripción.'
              : key === 'notice' ? 'Como persona que registra esta inscripción, declaro que leí el aviso e informé al participante cuando corresponde.'
                : 'Como persona que registra esta inscripción, declaro que leí las condiciones y cuento con la autorización necesaria.'}</span></label>
          {hint?.error && <p id={errorId} className="mt-1 font-semibold text-[#842917]">{hint.error}</p>}
        </section>;
      })}
  </div>;
}
