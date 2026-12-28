import styles from './runner-space.module.css';

export function PassRecovery({ inAccount = false }: { inAccount?: boolean }) {
  const orders = inAccount ? '#pedidos' : '/mi-actv?pedidos=1#pedidos';
  const lostOrder = inAccount ? '#recuperar-pedido' : '/mi-actv?pedidos=1&asistencia=1#recuperar-pedido';
  const invites = inAccount ? '#invitaciones' : '/mi-actv?invitaciones=1#invitaciones';
  return <section className={styles.passRecovery} aria-label="Recuperar un folio">
    <h3>¿Falta un folio?</h3>
    <dl>
      <div><dt>Compré en línea</dt><dd><a href={orders}>Ver mis pedidos vinculados</a>. También puedes vincular el pedido con su enlace privado original.</dd>
        <dd><a href={lostOrder}>Compré sin cuenta y perdí mi enlace</a></dd></div>
      <div><dt>Compré en caja</dt><dd>Presenta tu comprobante al personal de la carrera. Tras verificar la compra, pueden enviarte una invitación para vincular tu folio.</dd></div>
      <div><dt>Me inscribió otra persona</dt><dd>Pídele a quien compró que te invite desde su pedido. Entra con el correo confirmado de la invitación.</dd></div>
    </dl>
    <a href={invites}>Revisar mis invitaciones</a>
  </section>;
}
