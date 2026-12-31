import { ArrowRight, ChevronDown, ReceiptText } from 'lucide-react';
import styles from './runner-space.module.css';

export function PurchaseActions({ showOrders = true }: { showOrders?: boolean }) {
  return <div className={styles.purchaseActions}>
    {showOrders && <a href="#pedidos">Mis pedidos <ArrowRight size={16} aria-hidden="true" /></a>}
    <a href="#invitaciones"><ReceiptText size={17} aria-hidden="true" /> Compré en caja</a>
  </div>;
}

export function PassRecovery({ inAccount = false }: { inAccount?: boolean }) {
  const orders = inAccount ? '#pedidos' : '/mi-actv?pedidos=1#pedidos';
  const lostOrder = inAccount ? '#recuperar-pedido' : '/mi-actv?pedidos=1&asistencia=1#recuperar-pedido';
  const invites = inAccount ? '#invitaciones' : '/mi-actv?invitaciones=1#invitaciones';
  if (!inAccount) return <section className={styles.recoveryChoices} aria-label="Recuperar un folio">
    <div className={styles.recoveryGrid}>
      <details>
        <summary>Compré con mi cuenta<ChevronDown size={19} aria-hidden="true" /></summary>
        <p>Abre tu pedido en Mi ACTV o usa el enlace privado de compra.</p>
        <a href={orders} data-actv-command="primary">Ver mis pedidos</a>
      </details>
      <details>
        <summary>Compré sin cuenta y perdí el enlace<ChevronDown size={19} aria-hidden="true" /></summary>
        <p>Confirma tu correo y ten a mano la carrera, la fecha y el importe de compra.</p>
        <a href={lostOrder} data-actv-command="secondary">Solicitar revisión</a>
      </details>
      <details>
        <summary>Me inscribió otra persona<ChevronDown size={19} aria-hidden="true" /></summary>
        <p>Pide una invitación a quien pagó y ábrela con el correo al que llegó.</p>
        <a href={invites} data-actv-command="text">Revisar mis invitaciones</a>
      </details>
      <details>
        <summary>Compré en caja<ChevronDown size={19} aria-hidden="true" /></summary>
        <p>Solicita la revisión con el recibo y el folio de tu ticket.</p>
        <a href={invites} data-actv-command="secondary">Revisar compra en caja</a>
      </details>
    </div>
  </section>;
  return <section className={styles.passRecovery} aria-label="Recuperar un folio">
    <details>
      <summary>¿Falta un folio?</summary>
      <dl>
        <div><dt>Compré en línea</dt><dd><a href={orders}>Ver mis pedidos vinculados</a>. También puedes vincular el pedido con su enlace privado original.</dd>
          <dd><a href={lostOrder}>Compré sin cuenta y perdí mi enlace</a></dd></div>
        <div><dt>Me inscribió otra persona</dt><dd>Pídele a quien compró que te invite desde su pedido. Entra con el correo confirmado de la invitación.</dd></div>
      </dl>
      <a href={invites}>Revisar mis invitaciones</a>
    </details>
  </section>;
}
