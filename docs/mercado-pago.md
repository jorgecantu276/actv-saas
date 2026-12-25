# Mercado Pago en ACTV

## Integración vigente en staging

ACTV usa Checkout API Payments dentro de la inscripción en MXN. La app de prueba
está vinculada por OAuth al vendedor mexicano de ensayo. Se comprobó el cobro,
la recuperación del mismo pedido, los avisos repetidos y la devolución de un
cobro tardío. La simulación de Contracargos del panel recibió HTTP 200. El
recorrido de conciliación y bloqueo de kits se ensayó con un caso simulado.
La prueba con un contracargo emitido por Mercado Pago sigue abierta.

Ante un pago sin confirmar, **Pagos → Detalle del pago → Conciliación de
Mercado Pago** muestra la referencia del intento y la próxima hora de consulta.
Buscar el intento original en el proveedor antes de considerar otro cobro.
La acción **Consultar intento con el proveedor** verifica la cuenta original,
moneda, importe, referencia y estado. Una búsqueda sin coincidencias conserva
el intento; fuera de la ventana de búsqueda del proveedor requiere conciliación
manual. Para un intento vencido vinculado a un pago rechazado o cancelado, o
pendiente exclusivamente de autenticación sin captura, un administrador de
staging puede registrar el motivo y resolverlo. ACTV vuelve a consultar el
proveedor, solicita cancelación solo para el mismo pago pendiente de
autenticación y confirma el resultado terminal antes de cerrar el pedido.
La solicitud duradera queda disponible si se pierde la respuesta o llega un
aviso simultáneo. El conciliador también cierra en lotes las reservas vencidas
sin intento activo, captura, folio ni aviso pendiente. Una captura posterior
verificada sigue el proceso de recuperación del pedido original.
Si el detalle muestra un movimiento adicional, cotejar sus referencias en el
panel de Mercado Pago y conservar el cargo que financia los folios. Una
devolución externa solo cuenta tras verificarla en el proveedor.

La configuración de Checkout API en ACTV es de prueba. El candidato incluye
soporte para credenciales de prueba con prefijo TEST o APP_USR, después de
verificar la identidad del vendedor mexicano de prueba y rechazar el modo real
en OAuth. Los avisos de pago que llegan desde la aplicación sin attempt_id
pueden reactivar la consulta del pago previamente vinculado. El trabajador de
conciliación verifica el vendedor, monto, moneda, intento y estado del cargo
antes de actualizar los folios y reembolsos.

Para aceptar el piloto con el cliente, confirmar en un ambiente hospedado y
aislado la vinculación de su vendedor de prueba, una compra de $350 y otra
de $700 con comisión efectiva, la recuperación de pedidos, rechazo y 3DS,
notificaciones con y sin attempt_id, reversión y devolución sin folios nuevos.
Conservar por separado la evidencia del vendedor y del integrador. Las pruebas
sintéticas del candidato no acreditan un abono real de comisión.

### Modo real · trabajo de implementación pendiente

El candidato mantiene Mercado Pago limitado a pruebas. No existe todavía una
ruta completa de cobro, contracargo y devolución en modo real que se pueda
activar de forma confiable. La implementación debe ser una siguiente
revisión integrada de estos contratos, con las ventas reales cerradas.

| Contrato | Cambios pendientes y prueba de aceptación |
|---|---|
| Configuración desplegada | Crear una configuración de Mercado Pago ligada a entorno, proyecto, aplicación y modo. Mantener las credenciales de prueba actuales. En `ops/source-candidate.json`, las validaciones de configuración y el adaptador de release, separar las referencias y secretos reales. Introducir autorización explícita para **nuevos** cobros reales, desactivada por defecto. La conciliación de obligaciones anteriores debe poder continuar aunque se cierre el canal. Probar configuración ausente, equivocada y cruzada con fechas vigentes. |
| Onboarding y desconexión | En `mercado-pago-oauth.ts` y `actv-mercadopago-connect/index.ts`, ligar el modo de la sesión a `actv_mp_oauth_begin/consume/save/credentials/claim_refresh/finish_refresh`. Incluir modo en el cifrado de PKCE y tokens, preservar cuenta, generación y organización, comprobar que el vendedor mexicano retornado corresponde al modo solicitado y que las credenciales de prueba jamás sirven para modo real. La API de OAuth debe usar los parámetros del modo elegido. La selección de cuenta para un pedido anterior debe conservar su vendedor original cuando se deshabilite un evento; una revocación del vendedor exige conciliación con la cuenta original y escalamiento. Probar dos organizaciones y ambos modos, actualización de tokens, retorno obsoleto, revocación y rechazo de cuenta cruzada. |
| Apertura y capacidad | Cambiar conjuntamente `actv_mp_configure_event` (135), `provider_change_impact` y `guard_provider_publication` (18301), los criterios efectivos de catálogo y reserva y `mercadoPagoAvailableForEvent`, `handleMercadoPagoDirect`, `reserveMercadoPagoDirect` y `submitMercadoPagoDirect`. Usar una única decisión de disponibilidad de modo, vendedor autorizado, capacidad y reglas de evento. El panel de organizadores hoy deshabilita Mercado Pago en modo real y lo etiqueta de prueba. El bloqueo adicional debe impedir venta por RPC aunque la interfaz cambie. Verificar activación/rechazo, cambio de proveedor y fecha, reserva parcial, último lugar, recuperación y reintento del intento original. Mantener la autorización de venta del piloto 18302 restringida a pruebas. |
| API de pago y avisos | En `mercado-pago-direct.ts` seleccionar URL/secret del modo y reemplazar `submitMercadoPagoSandboxPayment` por un adaptador con modo explícito y diagnósticos saneados. Confirmar condiciones del Split 1:1 y la identidad de la aplicación y vendedor. En `actv-mercadopago-webhook` distinguir aviso y simulación según el modo del despliegue; validar firma y recuperar pago del proveedor. Verificar en la misma consulta cuenta, intento, modo, monto, MXN y comisión. Revisar unicidad de `mercadopago_attempts.payment_id` y consultas de intentos y pagos vinculados (132 y 174) para que contrato y recuperación no dependan de coincidencias de identificadores entre modos. Probar notificaciones duplicadas, desordenadas y cruzadas, 3DS, expiración y captura posterior. Conservar Checkout Pro histórico separado. |
| Contracargos | El esquema `mercadopago_chargebacks` (142) identifica casos solo por `case_id`; las cuatro RPC de cola/reclamación/anotación/aplicación carecen de parámetro de modo. Migrar registros históricos a modo de prueba e incluir modo en la clave y las consultas, reclamos, versión y lease. `getMercadoPagoChargeback` y el reconciliador deben validar modo, organización/collector y referencias de capturas antes de modificar elegibilidad. Probar el mismo identificador entre modos, notificación de organización ajena, pérdida/reintento de lease y retención solo de folios correspondientes. |
| Devoluciones y excepciones | Extender `actv_admin_record_mp_refund` (141), `actv_begin_mp_scoped_refund` (145), `actv_read_mp_refund_recovery` (150), `actv_admin_mp_reconciliation` (178) y las RPC de despacho, cancelación, registro, rechazo de correo y consulta de referencias de la serie 20100–20102. El modo debe participar en la identidad original, las credenciales y la verificación de cada movimiento; conservar el registro durable previo al POST, la cancelación demostrablemente no enviada, la retención de movimientos inciertos y la conciliación sin POST. En el handler de administración eliminar las negativas a modo real únicamente junto con esos cambios. Probar devolución tardía, parcial, completa y duplicada, pérdida de respuesta y reversión/disputa. Comparar pagos, folios y netos por vendedor. |
| Operación y liquidación | `actv-mercadopago-reconcile` sigue cerrado en modo real; `schedule-mercadopago-reconciliation.sql` y `schedule-payment-health.sql` requieren enrolar cada modo y comprobar señales y destino. Probar caída de configuración, retraso y reanudación del trabajador, falta de avisos y persistencia de obligaciones anteriores. Integrar reporte de movimientos/abonos del vendedor con esperado, observado, liquidado, moneda, comisión, devolución y referencia de liquidación. La comisión registrada en una orden no acredita el abono bancario. |

Evidencia previa a cualquier apertura real

1. Nueva migración hacia adelante en base desechable, actualización desde los
   datos de prueba conservados, inventario efectivo y pruebas negativas de
   límites entre dos vendedores y dos modos con adaptadores simulados.
2. Recorridos completos hospedados en sandbox de los dos vendedores de
   prueba. Verificar OAuth y 3DS con el proveedor, cuenta y comisión efectiva,
   recuperación tras perder respuestas, devoluciones y contracargos, con la
   misma referencia original y ninguna emisión de folios sin cobro.
3. Reconciliar los resultados contra los movimientos del proveedor y ejercer
   las alertas y recuperación operativa con responsables nombrados. Separar
   esta evidencia de las pruebas locales de código y del ensayo físico.
4. Aceptación de configuración, cuenta vinculada, liquidación y obligaciones
   comerciales y fiscales por ACTV y el organizador. La futura activación
   requiere autorización del responsable del entorno real. El candidato de
   staging conserva las restricciones de sandbox.

### Recuperación de devoluciones y comisiones

En **Pagos > Incidencias**, revisar las devoluciones en seguimiento y las
comisiones sin observación o con diferencia en Mercado Pago. El detalle del
pedido muestra el importe de comisión previsto y el observado. Para confirmar
el abono y el neto, cotejar el estado de cuenta del vendedor original con
referencias del pedido, devoluciones y cuenta de liquidación. Los folios
pagados conservan sus reglas de elegibilidad.

Una devolución por participante registra de forma duradera la autorización
de envío antes de la solicitud al proveedor. El administrador puede
cancelar una solicitud nueva cuando ACTV demuestra que no autorizó su envío.
Las solicitudes previas sin evidencia de envío se tratan como dudosas.
Consultar movimientos sin enviar devolución y verificar la referencia del
proveedor antes de vincularla. El conciliador consulta automáticamente las
referencias ya conocidas. Cuando el resultado siga incierto, conservar la
solicitud original y escalar al responsable de cobros.

Un rechazo inicial documentado HTTP 400, bad_request y causa 4050 se puede
resolver en el detalle del pedido. El administrador registra su motivo y
ACTV vuelve a consultar la cuenta del vendedor. Solo se permite cerrar el
pedido si sigue pendiente, sin captura, sin avisos ni pago vinculado y con
el rechazo original comprobado. Un aviso posterior impide ese cierre. El
corredor puede volver a inscribirse con el correo correcto tras cerrar el
pedido anterior.

El siguiente candidato distingue la preparación del intento de la autorización
durable del envío al proveedor. Si la preparación quedó sin autorización y no
ha recibido un aviso ni identificado un pago, se puede usar su misma referencia
para continuar o cerrar la reserva vencida. Una autorización ya registrada o un
intento antiguo sin esa evidencia exige conciliar el pago original. El cierre
preserva el intento y permite procesar un aviso auténtico posterior. Si un intento
anterior del mismo pedido tiene un aviso pendiente, se verifica antes de autorizar
otro envío. Una consulta con `pending_challenge` y un indicador `captured=true`
requiere conciliación; la interfaz presenta ambos datos del proveedor.

Esta mejora forma parte del lote de trabajo en revisión. Los pedidos antiguos
sin resultado de envío permanecen bajo conciliación hasta obtener evidencia de
su cuenta vendedora. Los recuentos, responsables y siguientes pruebas se mantienen
en `docs/implementation-readiness.json`.

## Investigación histórica de Checkout Pro

## Qué se habilita

El comprador podrá elegir Stripe o Mercado Pago antes de abrir el pago de una carrera. Stripe ya se probó en sandbox con tarjetas de México, EE. UU. y Canadá en MXN. Para Mercado Pago queda pendiente verificar una venta y el abono a ambas cuentas en el sandbox de ACTV. No anunciar cobertura de emisores extranjeros por Mercado Pago hasta confirmarla para la cuenta mexicana y el producto contratado.

Mercado Pago admite Split de Pagos 1:1 en México. Cada venta va a un organizador que vincula su cuenta por OAuth, y Mercado Pago separa la comisión de ACTV. La documentación del split para Checkout Pro indica crear una preferencia con la autorización del organizador. Para una inscripción de $350 MXN, `marketplace_fee` vale `15` en pesos. Dos inscripciones de $350 en un solo pago aplican `30`. Se descuenta primero la tarifa de Mercado Pago del saldo del organizador. La API de Orders es la recomendación general de Mercado Pago para Checkout Pro, pero la documentación específica del split indica Preferences y `marketplace_fee`. [Split de Pagos 1:1](https://www.mercadopago.com.mx/developers/es/docs/split-payments/split-1-1/integration-configuration/integrate-marketplace) · [Opciones de API para Checkout Pro](https://www.mercadopago.com.mx/developers/es/reference/online-payments/checkout-pro-orders/overview)

Checkout Pro general lista SPEI y OXXO. El producto Split 1:1 advierte que no acepta transferencias de instituciones financieras externas. Mantener fuera los medios diferidos hasta confirmar su compatibilidad y definir qué hacer si se paga después de vencer la reserva. Checkout Pro indica que el saldo de Mercado Pago no se puede excluir en una preferencia. Comprobar qué métodos ofrece la aplicación de ACTV y cuáles conservan el reparto. [Medios disponibles en Checkout Pro](https://www.mercadopago.com.mx/developers/es/docs/checkout-pro-preferences/overview) · [Exclusión de medios de pago](https://www.mercadopago.com.mx/developers/es/docs/checkout-pro-preferences/additional-settings/payment-methods)

## Vinculación por organizador

La persona responsable abre **Organizadores → Cobros**, elige **Conectar Mercado Pago** e inicia sesión con la cuenta del organizador. Mercado Pago verifica la identidad y solicita autorización para la aplicación Marketplace de ACTV. ACTV asocia la cuenta autorizada al organizador y muestra si está lista para cobrar. El dinero del vendedor se acredita en su cuenta de Mercado Pago según el plazo de liberación de esa cuenta. El vendedor administra el retiro a su banco desde Mercado Pago. [Requisitos de Split 1:1](https://www.mercadopago.com.mx/developers/es/docs/split-payments/split-1-1/prerequisites) · [Transferencias bancarias desde Mercado Pago](https://www.mercadopago.com.mx/blog/retirar-efectivo-cuenta-negocio-mercado-pago)

Para Stripe, el organizador completa la verificación y agrega su cuenta bancaria en Stripe Connect. El cobro directo se registra en su cuenta conectada y Stripe liquida al banco. En ambos proveedores, el evento usa las conexiones del organizador asignado. Cada proveedor separa los $15 por folio para ACTV. [Alta alojada en Stripe](https://docs.stripe.com/connect/hosted-onboarding) · [Cobros directos](https://docs.stripe.com/connect/direct-charges)

El piloto actual de Mercado Pago usa un vendedor de prueba configurado en el servidor. Para habilitar el alta por organizador, falta agregar el botón y estado de vinculación, guardar y renovar la autorización en el servidor por organizador y usar esa misma vinculación en el cobro, los avisos y el reembolso. El estado de sus cobros debe revisarse al volver de Mercado Pago, y marcarse para reconectar si revoca la autorización. [Renovación de OAuth](https://www.mercadopago.com.mx/developers/es/docs/security/oauth/renewal)

## Cuánto deja una venta de $350

| Liberación publicada en Checkout | Tarifa de Mercado Pago con IVA estimado | Comisión ACTV | Neto estimado del organizador |
| --- | ---: | ---: | ---: |
| Al instante, 3.49% + $4 | $18.81 | $15.00 | $316.19 |
| 14 días, 3.19% + $4 | $17.59 | $15.00 | $317.41 |
| 30 días, 2.95% + $4 | $16.62 | $15.00 | $318.38 |

Cifras en MXN con IVA del 16% sobre la tarifa de procesamiento. Verificar la tarifa, el tratamiento fiscal y la fecha de liberación contratados para cada cuenta en Marketplace. Las cifras estiman el saldo del organizador tras la venta. El depósito bancario se concilia por separado. [Precios públicos de Checkout en México](https://www.mercadopago.com.mx/landing/herramientas-para-vender/check-outs)

## Prueba y operación

1. En **Tus integraciones**, seleccionar o crear una aplicación mexicana de **Pagos online → Checkout Pro → Marketplace**. Separar prueba y producción. Preparar vendedor, comprador e integrador de prueba para comprobar el abono a ambas cuentas. En producción, el vendedor debe cumplir KYC 6. [Configuración Marketplace](https://www.mercadopago.com.mx/developers/es/docs/split-payments/split-1-1/integration-configuration/create-configuration) · [Requisitos](https://www.mercadopago.com.mx/developers/es/docs/split-payments/split-1-1/prerequisites) · [Cuentas de prueba](https://www.mercadopago.com.mx/developers/es/docs/split-payments/split-1-1/additional-content/your-integrations/test/accounts)
2. Registrar la URL exacta de retorno OAuth. Cada vendedor concede el acceso en Mercado Pago. Usar un estado de un solo uso ligado al usuario y organizador, y PKCE. Intercambiar el código en el servidor. Mantener claves y tokens fuera del navegador y de Git. Para OAuth de sandbox, Mercado Pago documenta `test_token=true`. Algunas credenciales de prueba de Checkout Pro ya se emiten con prefijo `APP_USR`; comprobar el entorno en el panel y la vinculación al vendedor, sin inferirlo del prefijo. En cada renovación, reemplazar tanto el token de acceso como el de refresco. [OAuth](https://www.mercadopago.com.mx/developers/es/docs/security/oauth/creation?scope=prod) · [Renovar token](https://www.mercadopago.com.mx/developers/es/docs/security/oauth/renewal) · [Credenciales por entorno](https://www.mercadopago.com.mx/developers/es/docs/split-payments/split-1-1/additional-content/your-integrations/credentials)
3. Configurar los retornos y la URL de webhook del ambiente **Prueba** con un dominio HTTPS. Supabase puede seguir local para pruebas con datos simulados. El sandbox real requiere un destino de prueba accesible para el webhook y un dominio para regresar al sitio, porque Mercado Pago rechaza `localhost` y `127.0.0.1` como retorno. Seleccionar **Pagos** en el panel y guardar la firma en los secretos del servidor. [Retornos de Checkout](https://www.mercadopago.com.mx/developers/es/docs/checkout-pro-preferences/configure-back-urls) · [Notificaciones de Checkout](https://www.mercadopago.com.mx/developers/es/docs/checkout-pro-preferences/payment-notifications)
4. Crear solo una sesión pagable por orden. Guardar el ID de preferencia y usar el UUID de la orden como `external_reference`. Si se pierde la respuesta de creación, buscar esa referencia antes de intentar otra sesión. Si una orden ya puede cobrarse por un proveedor, el cambio al otro requiere comprobar que el intento anterior no puede liquidarse. Registrar y conciliar un segundo cargo si llega de todos modos. [Buscar preferencias](https://www.mercadopago.com.mx/developers/es/reference/online-payments/checkout-pro-preferences/search-preferences/get)
5. Verificar el webhook con `x-signature`, `x-request-id` y `data.id` de la URL. El piloto consulta el pago con el token del vendedor y responde al guardar el resultado. Para producción, registrar primero el aviso en una cola durable y programar reintentos para fallas temporales. Confirmar vendedor, orden, modo, importe exacto, MXN y pago acreditado antes de emitir. Usar el mismo proceso transaccional de folios y conciliar por proveedor. Si se activan pagos con dos medios, también se necesitan las órdenes comerciales para confirmar lo pagado. [Notificaciones de Checkout](https://www.mercadopago.com.mx/developers/es/docs/checkout-pro-preferences/payment-notifications) · [Obtener pago](https://www.mercadopago.com.mx/developers/es/reference/online-payments/checkout-pro-preferences/get-payment/get)
6. Probar $350 y $700, rechazo, expiración, notificación duplicada, caída de la respuesta y reembolsos. Un reembolso requiere `X-Idempotency-Key` y lo ejecuta el proveedor original. En el split de Mercado Pago, se descuenta a ACTV y al organizador de forma proporcional. Un reembolso total puede quedar bloqueado por saldo insuficiente del organizador. Mostrar esos casos en Incidencias sin volver a cobrar o prometer la devolución hasta confirmarla. Correlacionar el cargo, importe del proveedor, tarifa, reparto y fecha de liberación con el reporte. Ver una preferencia que solicita $15 o simular el webhook no acredita que ACTV recibió los $15. [Crear reembolso](https://www.mercadopago.com.mx/developers/es/reference/online-payments/checkout-pro-preferences/create-refund/post) · [Reporte de Split de Pagos](https://www.mercadopago.com.mx/developers/es/docs/split-payments/split-1-1/additional-content/reports/sales-report/report-fields)

## Estado de la prueba de ACTV

- El checkout local ofrece ambos proveedores. El tablero en **Reportes → Pagos** distingue el proveedor y muestra el estado de cada intento.
- El vendedor mexicano de prueba de Sunwave permitió crear una preferencia de $350 MXN con una comisión solicitada de $15 MXN. Se abrió el checkout de Mercado Pago y se comprobó el importe antes de pagar. El intento pendiente conserva cero folios. En una prueba que descartó la respuesta al crear la preferencia, el reintento recuperó el enlace y Mercado Pago devolvió una sola preferencia para esa orden.
- El piloto se habilita por evento y solo en sandbox mediante `ACTV_MP_TEST_APP_ID`, `ACTV_MP_TEST_SELLER_TOKEN`, `ACTV_MP_TEST_COLLECTOR_ID`, `ACTV_MP_TEST_WEBHOOK_SECRET`, `ACTV_MP_TEST_WEBHOOK_URL` y `ACTV_MP_TEST_RETURN_URL`. Guardar el token y la firma en los secretos del servidor. El checkout coteja que Mercado Pago atribuya la preferencia a la aplicación configurada.
- Para completar la prueba, crear o abrir un **Comprador** de prueba mexicano en **Tus integraciones → Cuentas de prueba**, vincular el vendedor de prueba por OAuth a la aplicación Marketplace de ACTV y registrar su webhook de prueba en un destino HTTPS accesible. Verificar un folio emitido y $15 en el reporte del integrador. Probar un reembolso y tarjetas de EE. UU. y Canadá con ese mismo producto.

## Conciliación de excepciones en staging

- Para un intento sin pago localizado, busca en la cuenta de prueba del vendedor por la referencia externa del intento y fecha UTC. Conserva el identificador original del pedido, el vendedor y el monto en MXN. Una búsqueda vacía deja el expediente abierto. En Incidencias comprueba el ID original con el vendedor y revisa la coincidencia antes de vincularlo.
- Si el proveedor indica captura y a la vez rechazo, cancelación o autenticación pendiente, solicita el resultado final del cargo a soporte. Conserva el historial del intento y los folios. No repitas la autenticación ni generes un pedido para probar el estado.
- Separa la comisión de ACTV del costo de procesamiento. Un importe esperado de cero requiere evidencia explícita para conciliar. Pide el desglose de la liquidación al vendedor cuando falte o sea contradictorio.
- Para una devolución enviada sin respuesta, pide un caso que vincule la clave de la solicitud original, el pago, el ID del reembolso y los participantes afectados. Compara historial, importe, fecha de envío, moneda, vendedor y total devuelto. La consulta de movimientos y la vinculación manual usan lecturas del proveedor. Conserva el expediente si hay dos coincidencias, discrepancias o falta de prueba. Cada primera vinculación manual guarda operador, caso y alcance en la misma transacción que registra el movimiento.
- La actualización de una referencia ya vinculada vuelve a comprobar el historial y el total antes de confirmar el resultado. Conserva el estado pendiente ante discrepancias. Nunca repitas un reembolso para obtener evidencia.

Para el despliegue de revisión, mantén las ventas de prueba en pausa y verifica el proyecto ACTV-Staging. Instala primero la migración 20700 y luego las funciones de administración y conciliación del mismo candidato. El registro anterior solo puede volver a consultar una referencia ya conocida. Si falla la respuesta durante la transición, conserva la solicitud original, coteja el historial y escala el caso pendiente. Mantén el registro de atribución y las solicitudes en una reversión de interfaz. La conciliación de movimientos manuales debe permanecer deshabilitada si las funciones instaladas no tienen el contrato de revisión.
