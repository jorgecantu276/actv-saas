# ACTV · Recuperación operativa y conexiones locales

Base local 64da39cbde776875b3b8bc02e2da3ae8f85e827d de codex/actv-audit-remediation. Los ensayos usan datos sintéticos. No hubo acceso a proveedores, al proyecto alojado ni a sus colas. No hay autorización para ejecutar estas operaciones en un entorno remoto.

## Cómo tratar las señales

Una orden puede contribuir a varias señales. Mantener la referencia de pedido, organizador, carrera, cuenta y modo del pago original. Cualquier movimiento monetario nuevo requiere la aprobación financiera correspondiente.

| Señal | Condición de resolución |
|---|---|
| provider_orders_overdue | El barrido cierra una reserva vencida solo si la orden no tiene captura, inscripción ni intento que pueda cobrar. Un intento reclamado y sin respuesta permanece abierto. |
| mercadopago_attempts_overdue | El gestor de envíos reclama una sola vez, incluso con navegadores simultáneos. El barrido recupera también una interrupción entre el registro de un rechazo definitivo de tarjeta y la transición a rechazado. Requiere HTTP 400, bad_request, una sola causa permitida, cero avisos, ningún pago asociado y el envío reclamado. |
| mercadopago_lookup_unmatched_overdue | Una búsqueda vacía sigue en conciliación. Verificar con la cuenta original el ID de pago, intento, monto, moneda y estado. Si se conoce el ID por soporte, ACTV puede solicitar la recuperación auditada de la referencia. Un error de precio, red o tiempo de espera no permite cerrar la orden ni enviar otro cargo. |
| orders_require_review | Revisar con el administrador si quedan cupos, movimientos, disputas, kits entregados o folios pendientes. Una devolución parcial no habilita ni cancela automáticamente las demás inscripciones. |
| captured_without_eligible_folios | Nunca inventar un folio. Para un pago tardío sin plaza, la prueba reproduce autorización previa y confirmación del reembolso original. Una captura que no se pueda conciliar permanece visible. |
| refund_recovery_attention | El conciliador de MP ahora incluye devoluciones tardías y de cargos adicionales con identificador ya asociado. Verifica el historial completo del pago usando la cuenta original. Conserva el estado final ante avisos antiguos. Stripe mantiene su conciliador independiente. Sin referencia comprobable, el operador debe obtener evidencia. |
| kit_evidence_cleanup_not_enabled | El archivo supabase/operations/schedule-sandbox-evidence-cleanup.sql es opcional y separado de las migraciones. Requiere el rol propietario, cron, net, Vault, la referencia de proyecto en actv.sandbox_project_ref y el secreto dedicado actv_sandbox_evidence_cleanup_secret. El trabajo usa la función Edge cada seis horas. El alta no escribe un éxito. La aprobación del plazo de retención y los bloqueos legales siguen teniendo efecto. |

La prueba tests/payments/recovery-monitor.sql ejecuta el agregado de salud real en una transacción local desechable. Reproduce 19 vencimientos, 18 búsquedas vacías y tres capturas tardías. Las respuestas de los proveedores y las autorizaciones económicas son sintéticas. La última fase verifica la ausencia de alerta después de una ejecución sin objetos eliminables. Ningún script borra la cola para obtener un resultado favorable.

## Conexiones

La reserva continúa bajo el bloqueo de carrera. Se evitan cálculos de elegibilidad por participante antes de que existan inscripciones, proyecciones duplicadas y una ida y vuelta en la preparación de Mercado Pago. Los clientes anteriores conservan sus dos RPC. El nuevo cliente usa actv_acquire_mp_dispatch con rol de servicio. La preparación, las comprobaciones de pausa y la reclamación se realizan juntas. Ante pérdida de la respuesta se recupera el intento previo.

La cola local usa 32 conexiones del mismo grupo. Cuando ambas colas tienen trabajo, concede un turno de cada cinco al escaneo. Cuando hay una sola clase de trabajo puede usar los 32 turnos. El cronómetro incluye tanto la espera de admisión como la espera de pg. El código opera donde el programa controla el grupo PostgreSQL. PostgREST administra sus propias conexiones y no usa la cola del laboratorio. Su comportamiento requiere una medición independiente antes de adoptar cualquier configuración de infraestructura.

- npm run test:staging:native -- --scale ejecuta la matriz con admisión ponderada.
- npm run test:staging:native -- --scale --fifo mantiene las mismas RPC con orden de llegada.
- npm run test:staging:native -- --scale --isolate-scans conserva el ensayo de reparto fijo 28 + 4.
- npm run verify cubre los contratos de la aplicación, Edge, la base y el entorno integral desechable. Las corridas del árbol local no aceptan una versión comercial.

Para una entrega futura autorizada, aplicar primero las migraciones en orden y después el cliente. Nunca volver a enviar solicitudes de pago inciertas al revertir un cliente. Conservar el historial y resolver un problema de esquema con una migración posterior.
