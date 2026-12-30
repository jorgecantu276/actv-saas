'use client';

import { useEffect, useRef, useState } from 'react';
import { ArrowLeft, ArrowRight, Banknote, Check, Coins, Delete, Pencil, RotateCcw, Undo2, Wallet, X } from 'lucide-react';
import { addCash, cashDifference, centavos, coins, formatMoney, maxCash, notes, tenderOptions } from './cash-amount';
import ui from './CashCounter.module.css';

type Drawer = { opening: number; expected: number };
type Props = {
  shift: Drawer | null;
  blocked: boolean;
  loading: boolean;
  message: string;
  onDismiss: () => void;
  onSave: (amount: number) => void;
  onRefresh: () => void;
};

const labelMoney = (amount: number) => formatMoney(amount).replace(/\.00$/, '');
const labelUnit = (unit: number) => unit === 50 ? '50 ¢' : labelMoney(unit);

export function CashCounter({ shift, blocked, loading, message, onDismiss, onSave, onRefresh }: Props) {
  const dialog = useRef<HTMLDialogElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const [base, setBase] = useState('');
  const [pieces, setPieces] = useState<number[]>([]);
  const [review, setReview] = useState(false);
  const [limit, setLimit] = useState(false);
  const typed = centavos(base);
  const total = (typed ?? 0) + pieces.reduce((sum, value) => sum + value, 0);
  const valid = (typed !== null || pieces.length > 0) && total <= maxCash;
  const invalid = base !== '' && (typed === null || total > maxCash);
  const value = pieces.length ? (total / 100).toFixed(2) : base;
  const difference = shift ? total - shift.expected : 0;
  const label = shift ? 'Efectivo contado' : 'Fondo de apertura';
  const name = shift ? 'Cerrar turno' : 'Abrir turno';
  const disabled = loading || blocked || !valid;

  useEffect(() => {
    const panel = dialog.current!;
    panel.showModal();
    return () => panel.close();
  }, []);

  function replace(value: string) {
    setBase(value);
    setPieces([]);
    setLimit(false);
  }

  function add(unit: number) {
    if (addCash(value, unit) === null) { setLimit(true); return; }
    setLimit(false);
    setPieces(previous => [...previous, unit]);
  }

  function denominations(units: number[], bills: boolean) {
    return <div className={bills ? ui.notes : ui.coins}>
      {units.map(unit => {
        const qty = pieces.filter(piece => piece === unit).length;
        return <button type="button" key={unit} disabled={loading || invalid}
          aria-label={'Sumar ' + labelUnit(unit)} data-used={qty > 0} onClick={() => add(unit)}>
          <span aria-hidden="true">{labelUnit(unit)}</span>
          {qty > 0 && <b key={qty} aria-hidden="true">×{qty}</b>}
        </button>;
      })}
    </div>;
  }

  return <dialog ref={dialog} className={ui.dialog} id="caja-turno" aria-labelledby="shift-title"
    onCancel={event => { event.preventDefault(); if (!loading) onDismiss(); }}>
    <header className={ui.header}>
      <Wallet size={22} aria-hidden="true" />
      <h2 id="shift-title">{review ? (shift ? 'Revisar cierre' : 'Revisar apertura') : shift ? 'Cierre de caja' : 'Abrir turno'}</h2>
      <button type="button" disabled={loading} aria-label="Salir del conteo" onClick={onDismiss}><X size={21} /></button>
    </header>
    <div className={ui.body}>
      {review ? <div className={ui.review}>
        <strong>{label}</strong><b>{formatMoney(total)}</b>
        {shift && <>
          <p>Fondo inicial <strong>{formatMoney(shift.opening)}</strong></p>
          <p>Efectivo esperado <strong>{formatMoney(shift.expected)}</strong></p>
          <p data-diff={difference !== 0}>{cashDifference(total, shift.expected)}</p>
        </>}
        <small>{shift ? 'Al confirmar se registra el corte de este turno.' : 'Este será el fondo inicial para dar cambio.'}</small>
      </div> : <>
        <div className={ui.readout}>
          <div className={ui.row}>
            <label htmlFor="shift-total">{label} (MXN)</label>
            <button type="button" disabled={loading} onClick={() => {input.current?.focus();input.current?.select();}}><Pencil size={15}/> Escribir total</button>
          </div>
          <div className={ui.amount}>
            <span>$</span>
            <input id="shift-total" ref={input} inputMode="decimal" autoComplete="off" value={value} placeholder="0.00"
              disabled={loading} onFocus={event => event.target.select()} onChange={event => replace(event.target.value)}
              aria-invalid={invalid} aria-describedby="shift-balance" />
          </div>
          <div id="shift-balance" className={ui.balance} aria-live="polite">
            {shift ? <><span>Esperado {formatMoney(shift.expected)}</span>
              {valid && <strong data-diff={difference !== 0}>{cashDifference(total, shift.expected)}</strong>}</>
              : <span>{valid ? 'Fondo para dar cambio' : '¿Cuánto dinero hay en caja?'}</span>}
          </div>
        </div>
        <fieldset disabled={loading} className={ui.pad}>
          <legend className="sr-only">Sumar efectivo por denominación</legend>
          <div className={ui.row}>
            <h3><Banknote size={18}/> Billetes</h3>
            <button type="button" disabled={!pieces.length} onClick={() => { setPieces(prev => prev.slice(0, -1)); setLimit(false); }}><Undo2 size={16}/> Deshacer</button>
          </div>
          {denominations(notes, true)}
          <h3><Coins size={17}/> Monedas</h3>
          {denominations(coins, false)}
          <div className={ui.row}>
            <button type="button" disabled={value === ''} onClick={() => replace('')}><RotateCcw size={15}/> Limpiar</button>
            {shift ? <button type="button" onClick={onRefresh}>Consultar turno</button> :
              <button type="button" onClick={() => replace('0.00')}>Sin fondo · $0</button>}
          </div>
        </fieldset>
        {(invalid || limit) && <p role="alert" className={ui.warn}>Usa hasta dos decimales y un máximo de {formatMoney(maxCash)}.</p>}
      </>}
      {blocked && <p className={ui.warn} role="status">Resuelve la orden de efectivo antes de cambiar de turno.</p>}
      {message && <p className={ui.warn} role="alert">{message}</p>}
    </div>
    <footer className={ui.footer}>
      <button type="button" disabled={loading} onClick={() => review ? setReview(false) : onDismiss()}>
        {review && <ArrowLeft size={16}/>}{review ? 'Corregir' : 'Cancelar'}
      </button>
      {review ? <button key="confirm" className={ui.primary} type="button" disabled={disabled}
        onClick={() => onSave(total)}>{loading ? 'Guardando…' : name}<Check size={18}/></button>
        : <button key="review" className={ui.primary} type="button" disabled={disabled}
          onClick={() => setReview(true)}>{shift ? 'Revisar cierre' : 'Revisar apertura'}<ArrowRight size={18}/></button>}
    </footer>
  </dialog>;
}

type PaymentProps = {
  amount: number;
  tender: string;
  received: number | null;
  locked: boolean;
  disabled: boolean;
  onChange: (value: string) => void;
};

export function CashPayment({ amount, tender, received, locked, disabled, onChange }: PaymentProps) {
  const invalid = tender.trim() !== '' && (received === null || received > maxCash);
  const balance = (received ?? 0) - amount;
  return <div className={ui.tender}>
    {!locked && <>
      <div className={ui.row}>
        <label htmlFor="cash-payment">Efectivo a recibir (MXN)</label>
        <button type="button" aria-label="Borrar importe" disabled={disabled || !tender} onClick={() => onChange('')}><Delete size={19}/></button>
      </div>
      <input id="cash-payment" inputMode="decimal" autoComplete="off" value={tender} placeholder="0.00"
        onFocus={event => event.target.select()} onChange={e => onChange(e.target.value)} disabled={disabled} aria-invalid={invalid}/>
      <div className={ui.quick}>
        <button type="button" onClick={() => onChange((amount / 100).toFixed(2))} aria-pressed={received === amount} disabled={disabled || amount > maxCash}>Pago exacto</button>
        {tenderOptions(amount).map(option => <button type="button" key={option} disabled={disabled}
          aria-pressed={received === option} onClick={() => onChange((option / 100).toFixed(2))}>{labelMoney(option)}</button>)}
      </div>
    </>}
    {locked && received !== null && <p className={ui.row}>Efectivo a recibir <strong>{formatMoney(received)}</strong></p>}
    {invalid ? <p role="alert" className={ui.warn}>Revisa el importe en pesos y centavos.</p>
      : received !== null && <p className={ui.change} aria-live="polite" data-diff={balance < 0}>
        {balance < 0 ? 'Faltan' : balance === 0 ? 'Pago exacto' : 'Cambio a entregar'}
        <strong>{formatMoney(Math.abs(balance))}</strong>
      </p>}
    {!invalid && received === null && <p className={ui.awaitCash}>Ingresa el efectivo para ver el cambio.</p>}
  </div>;
}
