# Cobros por organizador y carrera

## Alcance local

La migración `20261230180200_actv_race_payment_ownership.sql` y el portal se prueban juntos. Las pruebas usan PostgreSQL, Supabase local y respuestas HTTP sintéticas. No demuestran que los proveedores aprobarán cuentas, cobrarán tarjetas o liquidarán dinero. El indicador de disponibilidad comercial permanece sin aprobar.

## Quién puede cambiar los cobros

| Operación | Autorización |
|---|---|
| Aprobar el alta | Un responsable de ACTV diferente del solicitante valida el correo confirmado. La aprobación vincula al solicitante como propietario financiero en la misma transacción. |
| Identificar al propietario de una organización anterior | ACTV confirma la titularidad fuera del sistema y registra el miembro verificado con la RPC de asignación. No se infiere a partir del primer miembro, un cargo administrativo o una cuenta bancaria. |
| Elegir proveedor o conectar al vendedor | Únicamente el propietario vigente de la organización de la carrera. La autorización se comprueba al escribir. |
| Consultar y operar la publicación | Se conservan los permisos operativos. Un administrador autorizado ve el estado de conexión sin recibir identificadores completos de cuenta en el portal del organizador. |
| Cambiar el destinatario de pagos ya vinculados | El sistema rechaza sustituir una cuenta existente. No hay transferencia automática de propiedad o de obligaciones. |

La RPC autenticada `actv_assign_payment_owner(p_organizer, p_user, p_email, p_reason)` es para el responsable de ACTV. Requiere un miembro con facultades de publicación, correo confirmado coincidente, un motivo de 10 a 300 caracteres y un revisor diferente. Usar una referencia interna de verificación sin credenciales ni documentos bancarios en el motivo. Repetir la misma asignación es idempotente. Si ya hay otro propietario, se bloquea. La RPC no comprueba por sí misma la propiedad legal del negocio. Las organizaciones anteriores requieren revisión individual. No hay una pantalla de reasignación.

La baja de la membresía o de sus facultades de publicación retira la titularidad y caduca la autorización pendiente. Restaurar la membresía por sí sola no devuelve el derecho. Las dos tablas privadas tienen RLS y carecen de permisos de lectura o escritura directa para los roles de la aplicación.

## Cambio de proveedor

1. El propietario selecciona la carrera en **Organizadores → Cobros**. La elección de una carrera se guarda en `events.online_provider`. Se conserva el destino por organizador, proveedor y entorno.
2. La vista previa sólo incluye esa carrera. Si tenía un canal abierto, el portal pide confirmar su cierre. El servidor vuelve a comprobar titularidad, proveedor esperado, impacto y obligaciones bajo el bloqueo de esa carrera.
3. Con pagos registrados, capturas, pedidos en revisión o pendientes en línea, se rechaza el cambio. Una selección obsoleta devuelve un conflicto y requiere volver a consultar. Si se planea vender en línea, elegir el proveedor antes de recibir el primer pago, incluso en caja. Por precaución el bloqueo también cubre una carrera pagada que todavía no tiene proveedor. Falta decidir si se permite esa primera vinculación tardía.
4. Un cambio efectivo deja cerrados los cobros en línea de esa carrera hasta configurar la conexión y abrir inscripciones de forma explícita. Las demás carreras conservan su configuración. Los pedidos previos mantienen su referencia original.
5. Ante una cuenta no disponible o una conexión que requiere autorización, revisar con ACTV antes de volver a abrir. La recuperación y las devoluciones conservan el vendedor original. No cambiar de pasarela para resolver una autorización incierta.

La migración copia el proveedor histórico en la carrera. Si faltaba una preferencia y había un solo canal habilitado, conserva ese canal. Una carrera anterior con ambos canales y sin preferencia mantiene su compatibilidad. Una carrera nueva de un organizador aprobado requiere una elección antes de abrir cobros. Se mantiene pendiente la política de valor predeterminado. Los datos de prueba con dos cuentas por organizador comprueban aislamiento técnico y no habilitan comercialmente ese modelo.

## Verificación reproducible

- `npm run verify` comprueba el portal, el contrato de base, la migración limpia y con datos previos, el navegador y los manejadores Edge con transporte simulado.
- `npm run test:staging:native -- --scale` crea un clúster PostgreSQL desechable en la interfaz local. Ejecuta 10,000 inscripciones entre cuatro carreras de dos organizadores y otra matriz de 10,000 entre 30 carreras de diez organizadores. Compara el libro de movimientos y los recibos antes y después de restaurar el respaldo.
- `tests/payments/ownership-matrix.mjs` verifica permisos, conflictos simultáneos, revocación, reautorización, interrupciones y cada captura contra su inscripción. El tiempo medido incluye la espera de conexión y las RPC hasta confirmar. Excluye la interacción del corredor y la red de los bancos.
- `tests/payments/ownership-edge.ts` comprueba las cabeceras de Stripe y los tokens de vendedor de Mercado Pago, la recuperación de pedidos y la repetición de confirmaciones. El transporte intercepta todos los destinos y el proceso sólo permite red hacia el puerto PostgreSQL local.

## Antes de cualquier entrega

Revisar por separado las cuentas históricas y los casos con dos canales. Definir cuentas compartidas, conexiones simultáneas permitidas, selección predeterminada, métodos y comisiones, desconexión y responsabilidad por devoluciones. Para homologación externa se necesitan dos vendedores de prueba independientes por proveedor y evidencia de los depósitos y devoluciones. Ninguna decisión pendiente se da por aprobada.

En una entrega futura autorizada coordinar la migración, los manejadores y el portal. El portal nuevo requiere los campos de permisos de la migración. Conservar auditoría y pedidos. Ante un incidente, pausar las ventas afectadas, investigar con ACTV y corregir hacia adelante sin deshacer movimientos ni reintentar un cobro ambiguo.
