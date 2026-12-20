import { useEffect, useId, useRef, useState } from 'react';
import styles from '../race-discovery/race-journey.module.css';

type Fields = { token?: string; paymentMethodId?: string; issuerId?: string };
type SDK = {
  cardForm(options: Record<string, unknown>): { getCardFormData(): Fields; unmount(): void };
};
type MercadoPagoConstructor = new (key: string, options: { locale: string }) => SDK;
type SDKWindow = Window & { MercadoPago?: MercadoPagoConstructor };
let sdkLoad: Promise<MercadoPagoConstructor> | undefined;

function loadSDK() {
  const current = (window as SDKWindow).MercadoPago;
  if (current) return Promise.resolve(current);
  sdkLoad ??= new Promise<MercadoPagoConstructor>((resolve, reject) => {
    const script = document.createElement('script');
    script.src = 'https://sdk.mercadopago.com/js/v2';
    script.addEventListener('load', () => {
      const loaded = (window as SDKWindow).MercadoPago;
      if (loaded) resolve(loaded);
      else reject(new Error('No se pudo cargar Mercado Pago.'));
    }, { once: true });
    script.addEventListener('error', () => {
      script.remove();
      reject(new Error('No se pudo cargar Mercado Pago.'));
    }, { once: true });
    document.head.append(script);
  }).catch(error => { sdkLoad = undefined; throw error; });
  return sdkLoad;
}

export function MercadoPagoChallenge({ url, creq }: { url: string; creq: string }) {
  const frame = useId().replace(/[^a-zA-Z0-9_-]/g, '');
  const form = useRef<HTMLFormElement>(null);
  useEffect(() => { form.current?.submit(); }, [url, creq]);
  return <section className={styles.fields}>
    <p>Completa la verificación de tu banco. ACTV verificará el resultado del pago en esta página.</p>
    <iframe title="Verificación bancaria" name={frame} sandbox="allow-forms allow-scripts allow-same-origin"
      className="min-h-96 w-full rounded-lg border border-slate-200" />
    <form ref={form} target={frame} action={url} method="post" hidden><input name="creq" value={creq} readOnly /></form>
  </section>;
}

export default function MercadoPagoPayment({ publicKey, amount, total, onPay }: {
  publicKey: string;
  amount: number;
  total: string;
  onPay: (card: { cardToken: string; method: string; issuer?: string }) => Promise<void>;
}) {
  const id = `mp-${useId().replace(/[^a-zA-Z0-9_-]/g, '')}`;
  const pay = useRef(onPay);
  const [ready, setReady] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [reload, setReload] = useState(0);
  useEffect(() => { pay.current = onPay; }, [onPay]);
  useEffect(() => {
    let active = true;
    let submitting = false;
    let cardForm: ReturnType<SDK['cardForm']> | undefined;
    void loadSDK().then(Constructor => {
      if (!active) return;
      const mp = new Constructor(publicKey, { locale: 'es-MX' });
      cardForm = mp.cardForm({ amount: (amount / 100).toFixed(2), iframe: true,
        form: {
          id,
          cardNumber: { id: `${id}-number`, placeholder: 'Número de tarjeta' },
          expirationDate: { id: `${id}-expiry`, placeholder: 'MM/AA' },
          securityCode: { id: `${id}-cvv`, placeholder: 'Código de seguridad' },
          cardholderName: { id: `${id}-name`, placeholder: 'Nombre en la tarjeta' },
          cardholderEmail: { id: `${id}-email`, placeholder: 'Correo electrónico' },
          issuer: { id: `${id}-issuer` }, installments: { id: `${id}-installments` },
          identificationType: { id: `${id}-doc-type` }, identificationNumber: { id: `${id}-doc-number` },
        },
        callbacks: {
          onFormMounted: (error: unknown) => {
            if (!active) return;
            setReady(!error);
            if (error) setMessage('No pudimos preparar el formulario de Mercado Pago.');
          },
          onCardTokenReceived: (error: unknown) => {
            if (active && error) setMessage('Revisa los datos de tu tarjeta y vuelve a intentar.');
          },
          onSubmit: async (event: SubmitEvent) => {
            event.preventDefault();
            if (!active || submitting) return;
            const data = cardForm?.getCardFormData();
            if (!data?.token || !data.paymentMethodId) {
              setMessage('Completa los datos de tu tarjeta.');
              return;
            }
            submitting = true;
            setBusy(true);
            setMessage('');
            try { await pay.current({ cardToken: data.token, method: data.paymentMethodId, issuer: data.issuerId }); }
            finally { submitting = false; if (active) setBusy(false); }
          },
        },
      });
    }).catch(() => { if (active) setMessage('No pudimos cargar Mercado Pago.'); });
    return () => { active = false; cardForm?.unmount(); };
  }, [amount, id, publicKey, reload]);

  return <form id={id} method="post" className={styles.cardFields} onSubmit={event => event.preventDefault()}>
    <h2>Tarjeta con Mercado Pago</h2>
    <p className={styles.secureCardHint}>Introduce los datos de tu tarjeta en los campos seguros de Mercado Pago.</p>
    {!ready && !message && <p role="status" className={styles.providerLoading}>Cargando formulario de tarjeta…</p>}
    <div className={styles.field}>
      <span id={`${id}-number-label`}>Número de tarjeta</span>
      <div id={`${id}-number`} aria-labelledby={`${id}-number-label`} className={`${styles.input} min-h-11`} />
    </div>
    <div className={styles.fieldGrid}>
      <div className={styles.field}>
        <span id={`${id}-expiry-label`}>Vencimiento</span>
        <div id={`${id}-expiry`} aria-labelledby={`${id}-expiry-label`} className={`${styles.input} min-h-11`} />
      </div>
      <div className={styles.field}>
        <span id={`${id}-cvv-label`}>Código de seguridad</span>
        <div id={`${id}-cvv`} aria-labelledby={`${id}-cvv-label`} className={`${styles.input} min-h-11`} />
      </div>
    </div>
    <label className={styles.field}>Nombre en la tarjeta <input id={`${id}-name`} className={styles.input} autoComplete="cc-name" /></label>
    <label className={styles.field}>Correo del titular <input id={`${id}-email`} className={styles.input} type="email" autoComplete="email" /></label>
    <label className={styles.field}>Banco emisor <select id={`${id}-issuer`} className={styles.input} /></label>
    <div hidden><select id={`${id}-installments`} aria-label="Pago de contado" />
      <select id={`${id}-doc-type`} aria-label="Tipo de documento" />
      <input id={`${id}-doc-number`} aria-label="Documento" /></div>
    <p>Pago de contado</p>
    {message && <p role="alert" className={styles.error}>{message}</p>}
    {!ready && message && <button data-actv-command="secondary" type="button" className={styles.outline} onClick={() => {
      setMessage(''); setReload(round => round + 1);
    }}>Volver a cargar</button>}
    <button data-actv-command="primary" type="submit" className={styles.action} disabled={!ready || busy}>{busy ? 'Procesando…' : `Pagar ${total}`}</button>
  </form>;
}
