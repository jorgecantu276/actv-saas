import type { Race } from '../../_pagos/api';
import { formattedPrice } from '../../_pagos/api';
import styles from '../../_pagos/race-journey.module.css';
import RegistrationConsentFields from '../../../components/RegistrationConsentFields';
import type { ParticipantField } from '../../../lib/registration-contract';
import { editableFields, participantInputId, shirtSizes, type ParticipantForm } from './checkout-fields';

const autocomplete: Partial<Record<ParticipantField, string>> = {
  nombre: 'given-name', apellido: 'family-name', telefono: 'tel', fecha_nacimiento: 'bday', email: 'email',
};

export function ParticipantEditor({ participant, position, race, issues, onChange, onRemove }: {
  participant: ParticipantForm;
  position: number;
  race: Race;
  issues: Map<string, string>;
  onChange: (values: Partial<ParticipantForm>) => void;
  onRemove?: () => void;
}) {
  const title = participantInputId(participant.rowId, 'title');
  function field(name: string) {
    const id = participantInputId(participant.rowId, name);
    const error = issues.get(id);
    return { id, error, errorId: error ? id + '-error' : undefined };
  }
  const packageField = field('package');
  const sizeField = field('talla_playera');

  return <section id="checkout-participant" className={styles.participant} aria-labelledby={title}>
    <div className={styles.participantHeader}>
      <h3 id={title} tabIndex={-1}>Participante {position}</h3>
      {onRemove && <button data-actv-command="danger" type="button" className={styles.textButton}
        aria-label={`Quitar participante ${position}`} onClick={onRemove}>Quitar</button>}
    </div>
    <div className={styles.fieldGrid}>
      {editableFields(race).map(([key, label, type, maximum]) => {
        const input = field(key);
        const isDate = type === 'date';
        const hintId = isDate ? input.id + '-hint' : undefined;
        const autoComplete = autocomplete[key];
        return <div key={key} className={styles.field}>
          <label htmlFor={input.id}>{label}</label>
          {isDate && <p className={styles.inputHint} id={hintId}>DD/MM/AAAA. También puedes escribir solo los números.</p>}
          <input id={input.id} name={input.id} type={isDate ? 'text' : type} inputMode={isDate ? 'numeric' : undefined}
            autoComplete={autoComplete ? `section-${participant.rowId} ${autoComplete}` : undefined}
            autoCapitalize={type === 'email' ? 'none' : undefined} spellCheck={type === 'email' ? false : undefined}
            className="actv-control" required maxLength={maximum} value={participant[key] ?? ''}
            aria-invalid={input.error ? true : undefined}
            aria-describedby={[hintId, input.errorId].filter(Boolean).join(' ') || undefined}
            onChange={event => onChange({ [key]: event.target.value })} />
          {input.error && <p className={styles.fieldError} id={input.errorId}>{input.error}</p>}
        </div>;
      })}
    </div>
    {race.options.length === 1 ? (
      <p className={styles.fixedPackage}><strong>Paquete.</strong> {race.options[0].name} · {formattedPrice(race.options[0].amountMinor, race.options[0].currency)}</p>
    ) : (
      <fieldset className={styles.choiceGroup} data-invalid={Boolean(packageField.error)} aria-describedby={packageField.errorId}>
        <legend>Paquete</legend>
        <div className={styles.packageChoices}>
          {race.options.map(({ id, name, amountMinor, currency }, index) => <label key={id} className="actv-choice">
            <input type="radio" required id={index ? `${packageField.id}-${id}` : packageField.id}
              name={packageField.id} value={id} checked={participant.package === id}
              aria-describedby={packageField.errorId}
              onChange={() => onChange({ package: id })} />
            <span><strong>{name}</strong> {formattedPrice(amountMinor, currency)}</span>
          </label>)}
        </div>
        {packageField.error && <p className={styles.fieldError} id={packageField.errorId}>{packageField.error}</p>}
      </fieldset>
    )}
    <fieldset className={styles.choiceGroup} data-invalid={Boolean(sizeField.error)} aria-describedby={sizeField.errorId}>
      <legend>Talla de playera</legend>
      <div className={styles.sizeChoices}>
        {shirtSizes.map((size, index) => <label key={size} className="actv-choice">
          <input type="radio" required id={index ? `${sizeField.id}-${size}` : sizeField.id}
            name={sizeField.id} value={size} checked={participant.talla_playera === size}
            aria-describedby={sizeField.errorId}
            onChange={() => onChange({ talla_playera: size })} />
          <span>{size}</span>
        </label>)}
      </div>
      {sizeField.error && <p className={styles.fieldError} id={sizeField.errorId}>{sizeField.error}</p>}
    </fieldset>
    <div className={styles.consent}>
      <RegistrationConsentFields policy={race.registrationPolicy ?? null} notice={participant.noticeAccepted}
        waiver={participant.waiverAccepted} fieldHints={{ notice: field('notice'), waiver: field('waiver') }}
        onNotice={value => onChange({ noticeAccepted: value })} onWaiver={value => onChange({ waiverAccepted: value })} />
    </div>
  </section>;
}
