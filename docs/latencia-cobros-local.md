# Latencia de inscripción y confirmación

Ensayo local del 30 de diciembre de 2026 en `codex/actv-audit-remediation`. La referencia es el árbol local que incluye las fases 1 y 2 y termina con la migración 20261230180200. El candidato añade 20261230180300. Se mantiene el contrato público de las RPC. No hay cambios en los proveedores externos, los importes, la interfaz o el número de conexiones.

## Qué se midió

El cronómetro de `tests/payments/ownership-matrix.mjs` empieza antes de la reserva y termina al recibir la confirmación de la inscripción. Incluye las esperas para obtener una conexión y los viajes a PostgreSQL. La prueba empieza con cuatro compras de control y continúa con grupos de hasta 500. Emplea 32 conexiones para 10,000 compras repartidas entre dos organizadores con cuatro carreras y cuatro cuentas sintéticas. Se repitieron 2,003 confirmaciones por corrida. Las respuestas bancarias se simularon. El p95 indica el tiempo en el que terminó el 95 % de las compras.

| Prueba | Antes | Después |
|---|---:|---:|
| Inscripción, p95 en el ensayo nativo completo | 2,513 ms | 730.72 ms |
| Inscripción, mediana de tres p95 con la matriz aislada | 1,723.62 ms | 1,087.96 ms |
| Matriz aislada, mediana del tiempo total | 29.00 s | 15.87 s |
| 30 carreras y 10 organizadores, p95 de inscripción | 1,149.67 ms | 689.45 ms |
| 30 carreras y 50 operadores, p95 de escaneo | 132.11 ms | 73.15 ms |
| Stripe Elements, carrera de mayor demanda con 28 compradores concurrentes | 353.01 ms | 173.70 ms |
| Mercado Pago, carrera de mayor demanda con 28 compradores concurrentes | 428.72 ms | 207.02 ms |

Los ensayos nativos completos usaron PostgreSQL 18.3. Referencia `753481e3-2bdb-416f-bcaf-35cad53247bd` y candidato `34e42396-6c08-4376-bc77-8f3bc6541971`. Para estudiar la variabilidad se ejecutó por separado la misma matriz en clústeres nuevos con las mismas funciones de prueba y sin activar el perfilador. Los p95 fueron 2,354.15, 1,654.12 y 1,723.62 ms en la referencia y 980.62, 1,087.96 y 1,145.88 ms en el candidato. La diferencia del 36.9 % entre medianas es una estimación más prudente para esta máquina que la diferencia del 70.9 % entre dos corridas individuales. No extrapolar a producción.

## Cambios y límites

- El emisor consulta las inscripciones por identificador de partida y comprueba duplicados de atleta cuando éste ya tiene identificador. La asignación del folio conserva el bloqueo de la carrera. Las consultas de estado de un pedido y cupo se planifican en PL/pgSQL sin almacenar respuestas entre clientes.
- La cuenta de inscripciones por carrera se inicializa con las filas históricas y se mantiene en la misma transacción de escritura, con RLS y sin acceso directo de los clientes. Cuenta también los folios inhabilitados. Las reservas pendientes se siguen sumando según su vencimiento. No se reduce el plazo ni se renueva con el reintento.
- El núcleo privado de reserva evita crear dos respuestas completas y reescribir el pedido nuevo para marcar su modalidad. Conserva la comprobación de la cesta y el bloqueo de la solicitud. Las rutas anteriores siguen disponibles. Stripe evita reescribir referencias idénticas. El control de tres rechazos recientes de Mercado Pago parte de los intentos observados y mantiene el filtro de vendedor, carrera, entorno y tiempo.
- La espera por conexiones sigue siendo importante. A 500 compras simultáneas, la mediana del p95 de espera de la reserva bajó de 693 a 360 ms en Stripe y de 696 a 361 ms en Mercado Pago. Una vez obtenida la conexión, la reserva individual de Stripe subió de 18 a 25 ms, mientras que la de Mercado Pago bajó de 159 a 61 ms. Los percentiles de pasos distintos no se suman.

## Controles

`npm run test:staging:native -- --scale` crea bases desechables y ensaya las migraciones, la carga de ambas matrices y la restauración. `npm run verify` incluye la aplicación, los manejadores Edge, el esquema limpio y con datos previos, Auth, Storage y los recorridos de navegador. Ninguno acredita cobros bancarios reales.

El control independiente al final de `tests/payments/staging-payments.mjs` compara el contador con las filas de inscripciones y la disponibilidad con esas filas más las reservas vigentes. `tests/payments/registration-totals.sql` comprueba permisos, rechazo de traslado y borrado de folios pagados, y conservación de cupo al cambiar elegibilidad. La carga retenida exige que cada inscripción histórica consuma un lugar aunque no exista una cuenta de cobro.

## Verificación de Edge

En el ensayo nativo, los p95 del checkout y el webhook de Stripe aumentaron de 319.18 a 468.03 ms y de 196.03 a 247.63 ms. La ejecución coincidió parcialmente con otras tareas locales. Al aislar las dos versiones en seis clústeres nuevos, sin compilaciones ni otras pruebas en paralelo, las medianas fueron 286.45 frente a 281.09 ms para el checkout y 187.56 frente a 178.69 ms para el webhook. El tiempo total mediano aumentó de 15.41 a 15.86 s para 1,500 compras. La variación no permite concluir que Edge sea más rápido. Las seis corridas validaron 1,500 folios únicos y 300 reenvíos firmados cada una, sin inscripciones sin captura.

El ensayo nativo completó 357 pasos, incluidos 26,029 recibos idénticos antes y después de restaurar. La verificación integral pasó sus 10 etapas, con 40 comprobaciones locales de la aplicación y el entorno. Los resultados no incluyen homologación externa.

## Para una entrega futura

La creación del disparador bloquea escrituras en inscripciones durante la inicialización del contador. Medir esa ventana en una copia representativa antes de autorizar un despliegue. Después de una importación que omita disparadores o una restauración parcial, cotejar los totales antes de abrir ventas. Si aparece una diferencia, pausar la carrera afectada, conciliar con las inscripciones originales y corregir mediante una migración posterior. No alterar capturas, pagos ni folios para ajustar el contador.

El equipo de ACTV debe repetir el ensayo en un entorno de pruebas autorizado con vendedores y bancos de prueba antes de definir un objetivo de latencia para usuarios reales.
