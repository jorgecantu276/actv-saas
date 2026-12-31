# Conexiones y cobros simultáneos

Prueba local de ACTV del 30 de diciembre de 2026 en `codex/actv-audit-remediation`. La versión anterior incluye los cambios locales hasta 20261230180300. La nueva añade 20261230180400 y los cambios de Edge. Se usaron datos sintéticos y PostgreSQL desechable en loopback. No se desplegó.

## Qué protege cada cambio

- Cada instancia de Edge regula las escrituras por carrera antes de solicitar conexión. Las reservas y confirmaciones tienen filas FIFO independientes. Se libera cada lugar incluso si falla la consulta. Las llamadas al proveedor ocurren fuera de la fila. La coordinación entre instancias sigue en PostgreSQL.
- La emisión mantiene los bloqueos del pedido y la carrera, revisa cancelación antes de emitir y reutiliza los planes de consulta. Los montos, elegibilidad, devoluciones y disputas se vuelven a evaluar. No se guardan saldos en memoria.
- La consulta de estado valida el token privado, el canal y el modo antes de cargar la carrera, los participantes de grupos y el recibo. Si la lectura conjunta no está disponible se vuelve a autorizar la lectura anterior. Un rechazo de acceso o de modo es definitivo.
- Stripe conserva la validación de firma. El registro del aviso y la asignación exclusiva del trabajo se confirman juntos. Solo el proceso que recibió la concesión puede concluirlo. El procesamiento vuelve a consultar al proveedor. Una entrega repetida no otorga otra concesión activa.
- Los clientes de plataforma se reutilizan en una instancia mientras coincidan configuración y transporte. La identidad del vendedor, sus credenciales de Mercado Pago y las claves de idempotencia siguen siendo específicas de la operación. Los nuevos procedimientos son exclusivos de `service_role`.

## Cómo interpretar las pruebas

El cronómetro empieza antes de entrar en la fila por carrera. La espera para obtener conexión se mide después de salir de esa fila. Los percentiles de etapas distintas no se suman. El p95 de la inscripción completa incluye la espera, las tres operaciones y sus commits. Los reenvíos se comprueban después y forman parte del tiempo del lote.

Para repetir la prueba integral en un entorno local aislado se ejecutan `npm run test:staging:native -- --scale` y `npm run verify`. El primero crea su propio clúster local. El segundo comprueba además la aplicación y los flujos del navegador sobre datos sintéticos. Las mediciones aisladas y el ensayo completo tienen distinta carga inicial.

## Resultados

Se ejecutaron tres repeticiones por versión de cada matriz aislada. Las cifras son las medianas de los tiempos o de los p95 individuales. Todas las pruebas de cuatro carreras generaron 10,000 folios con dos organizadores, cuatro cuentas de vendedor, 500 compras concurrentes y 2,003 reintentos. La columna de cambio se calcula sobre la versión anterior. Los valores positivos indican más tiempo.

| Cuatro carreras | Anterior | Final | Cambio |
| --- | ---: | ---: | ---: |
| Espera p95 de conexión por RPC, ms | 526.12 | 0.06 | -99.99 % |
| Tiempo p95 con conexión ocupada, ms | 62.37 | 22.93 | -63.2 % |
| Inscripción completa p95, ms | 1743.33 | 1110.37 | -36.3 % |
| Lote completo, s | 21.41 | 19.98 | -6.7 % |

La nueva espera p95 de admisión más conexión para las escrituras de reserva y confirmación fue de 806.41 ms. La espera anterior de conexión abarca todas las RPC, incluidas las intermedias. Las filas reservan dos lugares por fase y por carrera en cada instancia y permiten una tercera confirmación en una ráfaga. La ventaja es que una carrera llena deja conexiones libres para las demás. Aún hay espera por carrera. Los tres p95 completos originales fueron 1,244.01, 1,743.33 y 1,867.35 ms. Los finales fueron 1,314.82, 1,091.69 y 1,110.37 ms.

### Stripe con los manejadores Edge

Se alternaron las versiones en una misma serie aislada, en el orden anterior, final, final, anterior, anterior, final. Cada corrida usó PostgreSQL nuevo, 1,500 compras, 28 compradores simultáneos y 300 reenvíos firmados. Se comprobó un folio único con captura por compra.

| Flujo alojado simulado | Anterior | Final | Cambio |
| --- | ---: | ---: | ---: |
| Llamadas a la base | 20700 | 14100 | -31.9 % |
| Inicio de checkout p95, ms | 331.29 | 278.48 | -15.9 % |
| Webhook p95, ms | 180.71 | 53.27 | -70.5 % |
| Lote completo, s | 14.05 | 10.48 | -25.4 % |

Los tiempos de los lotes anteriores fueron 14.05, 13.79, 16.63 s. Los finales fueron 10.48, 10.66, 10.26 s. La serie preliminar con mediciones separadas dio 14.20 y 14.62 s. Otra serie, superpuesta con la verificación de navegador, dio 23.90 y 19.01 s. Se conserva la variación porque un cambio de 2.9 % en una sola muestra no basta para determinar el rendimiento. La referencia histórica era 15.41 y 15.86 s. Los tiempos de esta sección excluyen la red de los bancos y los proveedores.

### Repetición completa de SQL

Una ejecución por versión en secuencia, con carga previa de datos y otras pruebas financieras. Cada proveedor tuvo también una prueba de 1,500 inscripciones con dos carreras, una con 1,200 compradores y otra con 300. El grupo de 30 carreras tuvo diez organizadores, 10,000 órdenes, 50 operadores y 3,350 escaneos.

| Operación p95 en ms | Anterior | Final | Cambio |
| --- | ---: | ---: | ---: |
| Inscripción en cuatro carreras | 1082.61 | 828.62 | -23.5 % |
| Stripe Elements en la carrera principal | 310.58 | 227.04 | -26.9 % |
| Mercado Pago directo en la carrera principal | 320.74 | 257.21 | -19.8 % |
| Inscripción en 30 carreras | 853.09 | 892 | 4.6 % |
| Escaneo en 30 carreras | 107.96 | 42.18 | -60.9 % |
| Espera de escaneo | 89.19 | 26.81 | -69.9 % |

Con 30 carreras el lote subió de 15.67 a 16.46 s. Queda pendiente recuperar velocidad en ese escenario sin perder la mejora de escaneo. Las 50 consultas fuera de carrera fueron rechazadas y los totales de cupo cuadraron. Los tiempos de dos ensayos nativos en momentos distintos también variaron. El de cuatro carreras pasó de 730.72 a 892.61 ms, el de 30 carreras de 689.45 a 821.02 ms, y el de Stripe Edge de 17.37 a 11.80 s.

### Integridad

El ensayo nativo b7961047-cdae-47d1-8d62-b71fcf92bb60 pasó 359 pasos y restauró 26,029 recibos idénticos, con coincidencia del registro financiero y de las secuencias. Se comprobaron ocho entregas simultáneas con una sola concesión válida, el rechazo de un token de otro organizador y de un modo incorrecto, los avisos repetidos, la recuperación de cobros inciertos y la revocación de permisos. La verificación integral pasó 10 etapas, 120 pruebas unitarias, 72 de Edge, 138 aserciones de portales y 40 fases de Supabase local y aplicación.

## Límites

El límite de 32 conexiones pertenece al cliente de prueba. Cada instancia de Edge tiene su propia fila. La presión global depende del número de instancias, de PostgREST y del pool del entorno alojado. Antes de una futura entrega, medir en un entorno autorizado las esperas de admisión y conexión, los bloqueos por carrera, el tiempo hasta el folio, los avisos pendientes y los reintentos. Aplicar la migración antes de actualizar las funciones. No se han validado tiempos bancarios, conciliación externa ni latencia desde dispositivos reales.
