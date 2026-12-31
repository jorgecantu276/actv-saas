# ACTV | Fase 0. Revisión de arquitectura

Base revisada en codex/actv-audit-remediation, c01deb84c0526318a3f1e08f5e058e11188beccd. Diagnóstico anterior al trabajo de esta fase. Solo ACTV-Staging y ensayos sintéticos locales. El alcance es una revisión estructural y de flujos críticos. No certifica cada combinación de permisos, dispositivo o banco.

## Dictamen

Conservar el monolito modular y la transacción PostgreSQL de inscripción. Dividir por proveedor las decisiones sobre el pago, conservar una sola asignación de cupo y folio en base de datos. Una cola por proveedor puede recuperarse sin volver a cobrar. No mover el inventario a otro servicio. La salida comercial sigue bloqueada por la aceptación bancaria, la política de excepciones y el ensayo físico.

La revisión estática recorre 41 entradas de página o manejador, 11 áreas de producto y 11 funciones Edge. El esquema efectivo de la [verificación inicial](https://github.com/jorgecantu276/actv-saas/actions/runs/52769759170) contiene 399 funciones SQL (303 SECURITY DEFINER), 407 restricciones, 39 políticas y 90 tablas de aplicación. RLS activo en las 90. En el esquema privado de pagos, cero tablas con lectura o escritura directa para authenticated. En public, nueve con SELECT y cinco con algún permiso de escritura para authenticated, sujetos a políticas. Ninguna de las 90 con SELECT directo para anon. Las RPC privilegiadas deben comprobar el actor aunque haya RLS. Se verificó la identidad de staging, las 138 entradas del historial (incluida la base) y los 32 archivos de ejecución descargados. La coincidencia de artefactos no certifica todos los datos ni descarta alteraciones manuales.

## Mapa operativo y decisiones de ingeniería

| Área y evidencia | Conservar | Riesgo y acción |
|---|---|---|
| Catálogo, calendario y crónicas. features/race-discovery | Ficha pública por edición, lotes pequeños, caché editorial separada | Solo mostrar canales comprobados. Evitar que una falla de OAuth en una carrera retire otras. Nunca cachear la disponibilidad de compra como si fuera contenido editorial. |
| Registro. checkout.tsx y actv-checkout | Recuperación privada por pedido, precio calculado en servidor y admisión pública | La interfaz de 864 líneas decide acciones por proveedor. Sacar decisiones de recuperación del manejador general. Evitar dos lecturas de una misma orden y paralelizar datos independientes. |
| Cuenta. runner-space.tsx, linking-contracts | Identidad verificada y atribución explícita de compra y corredor | Comprador y participante son personas distintas. No deduplicar por correo del comprador. Faltan reglas para menores, extranjeros e identidad duplicada. |
| Organizadores. organizers.tsx y actv_organizer_signup | Membresías por organización, control por evento y confirmación de impacto | Alta actual con solo correo verificado y payment_admin. Contradice decisión 7. Interponer aprobación ACTV antes de crear derechos. Preservar cuentas existentes y revisar su titularidad por separado. |
| Configuración de cobro. can_manage, actv_mp_organizer_status | Comprobar cuenta, entorno y vendedor al cobrar | El portal de Stripe depende de la lectura de estado de MP. La selección afecta toda la organización. payment_admin no prueba propiedad legal. No inferir propietario de membresías antiguas ni activar otra cuenta sin resolver A3 y A4. |
| Operación. EventOperations.tsx, actv_operations_roster_scan | Alcance por carrera, lecturas de QR acotadas y edición concurrente | El directorio de atletas sin inscripción y exportaciones requieren propósito y permisos explícitos. Mantener pruebas de revocación, segunda carrera y alcance de campos. |
| Caja. CajaCobros.tsx, TabCaja.tsx, actv-stripe-terminal | Caja por turno, pedido, trazabilidad y lector verificado | Una terminal física compartida no garantiza la cuenta correcta. Probar cambio de operador y venta interrumpida con hardware. Sin red ni cupo preasignado no prometer una venta definitiva. |
| Finanzas. AdminPayments.tsx, actv-admin-payments | Estado de cobro, bitácora, conciliadores y devoluciones por proveedor | 1,448 líneas de interfaz. Mover políticas antes de rediseñar. No dar por pagado desde una redirección, ni reintentar una devolución sin referencia. Medir búsquedas históricas de intentos MP. |
| Kits. TabEntregaKits.tsx, actv-kit-evidence | Comprobación de elegibilidad, evidencia privada y cadena de custodia | Las excepciones tras disputa o reembolso requieren política. Mantener verificación de autorización en servidor y limpieza separada. No activar eliminación sin retención aprobada. |
| Personal. TabUsuarios.tsx, staff-actions.ts | Staff activo por asignación y controles en servidor | El nombre de rol en perfiles no da derechos de caja. Separar la aprobación de organizadores del alta de personal y evitar autoaprobaciones. Falta resolver MFA y doble control. |
| Cotizaciones. TabCotizaciones.tsx | Cálculo monetario y versión de cotización independientes | Una cotización no acredita un pago. Conservar el seguimiento separado y las pruebas de integridad y concurrencia. |
| Tienda. features/legacy-store, proxy.ts | Redirección al origen histórico, sin importar pedidos | Verificar en una futura revisión autorizada de tienda destino, recuperación y ausencia de ciclos. No mezclar sus sesiones con las de carreras. |
| Despliegue. ops/source-candidate.json, scripts/releases | Historial inmutable, CI por SHA y recibo del destino | Verificar en una base limpia y otra con datos retenidos. Nunca hacer una segunda entrega por perder la respuesta de la primera. |

## Separación de responsabilidades y deuda

- **P0 antes de abrir ventas**. Aprobar altas, verificar titulares históricos, probar Stripe y Mercado Pago con vendedores independientes y resolver intentos sin evidencia. El bloqueo de cobros reales de MP es deliberado. No quitarlo. La aprobación de estructura no equivale a una prueba con bancos.
- **P1 independiente**. Validar el contrato del pedido al cruzar un adaptador, mantener el secreto de recuperación fuera de las respuestas públicas, dividir consultas independientes, aislar los errores y agregar pruebas de presión con vendedores y personal distintos. El índice parcial de intentos activos no cubre el histórico por order_id. Medir antes de añadir más índices.
- **P1 condicionado**. El cierre tardío de Stripe mantiene cobros en revisión y MP puede emitir con cupo. Las preguntas 53 y 54 definen el resultado objetivo, pero A1, B3, B6 y 68-69 determinan cuándo expira una reserva y quién absorbe la devolución. No automatizar movimientos de dinero incompletos. Mantener el motor actual de reservas hasta probar el reemplazo.
- **P2**. Extraer tipos compartidos para cortar el ciclo registro/pagos. Mover la lectura de pagos del organizador hacia un contrato neutral. Conservar rutas antiguas de Checkout para pedidos históricos. Eliminar un adaptador solo después de acreditar ausencia de pedidos recuperables, avisos y devoluciones pendientes. Nunca borrar migraciones aplicadas.

## Contratos para la evolución

1. Carrera, pedido, intento, captura, inscripción y kit tienen identidades distintas. Conservar la clave de idempotencia, moneda, importe y vendedor del pedido en recuperación. No sustituir el proveedor en caliente.
2. La carrera es dueña del cupo. La confirmación bancaria es evidencia externa. Bajo el bloqueo de la carrera se debe poder repetir la confirmación sin duplicar inscripción. Verificar a nivel de cada pedido y de la pareja carrera/folio.
3. Operación financiera, devolución, contracargo y depósito no se reducen a un booleano. Distinguir orden pendiente, intento no confirmado, movimiento aceptado y abono conciliado. Tratar cada fallo del proveedor sin trasladarlo a la otra pasarela.
4. No enlazar dos vendedores por coincidencia de cuenta bancaria. Mantener sin activar cuentas compartidas, pago multicarrera, comisiones por canal, impuestos, terminal sin conexión y permisos financieros extensos. Consultar las preguntas A1-B6 y 67-100 del documento del propietario.
5. El actor se obtiene de Auth. El manager actual de ACTV es la autoridad operativa para revisar solicitudes nuevas. La aprobación concede membresía de la organización nueva, nunca acceso a PDV ni a una entidad preexistente con nombre parecido. No reciclar un identificador después de rechazar una solicitud.

## Migración y aceptación

Aplicar solo cambios hacia delante. Desplegar esquema antes que los clientes, sin abrir ventas. No duplicar funciones de emisión ni copiar datos privados. Comprobar acceso autorizado, rechazo cruzado, reintentos, concurrencia, restauración y paridad del código publicado. En una incidencia pausar el flujo afectado, conservar historial, solicitudes y movimientos. Corregir con otra migración compatible. No restaurar una versión que vuelva a autoaprobar altas. Mantener el estado de aceptación en implementation-readiness.json y conservar la evidencia de cada SHA separada.

El ejercicio propuesto de 10,000 compradores es una prueba sintética de base de datos con concurrencia lógica y conexiones acotadas. Las pruebas externas, correo operativo, depósitos, impresoras, terminal física y cortes reales requieren aceptación independiente. Sin esos resultados no corresponde una calificación de disponibilidad comercial de 90/100.
