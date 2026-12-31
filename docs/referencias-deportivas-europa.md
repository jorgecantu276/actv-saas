> Archivo de exploración anterior. Los trabajos de tienda, cronometraje externo y migración descritos aquí quedaron fuera de la entrega el 21 de noviembre de 2026. Requieren cotización y aprobación adicionales. Véase [alcance vigente](project-scope.md).

# Flujos de carreras y tienda para ACTV

## Alemania

| Referencia | Recorrido verificado | Aplicación en ACTV |
| --- | --- | --- |
| SCC Events y Maratón de Berlín | Una cuenta administra datos personales, inscripciones activas y extras. La guía muestra selección de prueba, extras, revisión y pago. El historial se consulta desde la cuenta. | Dejar claro si el usuario está comprando un folio o un producto. Separar comprador de participante y mostrar una confirmación con el estado de pago y la siguiente acción. [Guía de inscripción](https://www.scc-events.com/unsere-events/anmeldung/schritt-fuer-schritt-anmeldung) |
| RACE RESULT | La inscripción puede guardarse en el archivo de la carrera y los resultados se actualizan automáticamente si opera en línea. También admite trabajo local y publicación posterior. La página del evento separa información, participantes y resultados. | Dar al organizador un padrón de esa edición y una entrada de resultados. Aceptar CSV oficial revisado cuando el proveedor todavía no ofrece API. La asistencia, el cronometraje y el cobro se registran por separado. [Manual](https://www.raceresult.com/de/support/kbexport2?id=7165) · [Ejemplo](https://my.raceresult.com/362573/) |
| adidas Alemania | La ficha de la playera del Maratón de Berlín coloca galería, precio, tallas y acción de compra juntos. | Usar la fotografía original de ACTV, corte, talla y acción en la misma ficha. El carrito muestra la variante y cantidad. El pago muestra un total verificado. [Ficha de producto](https://www.adidas.de/en/bmw-berlin-marathon-2026-event-t-shirt-women/HZ9486.html) |

## Francia

| Referencia | Recorrido verificado | Aplicación en ACTV |
| --- | --- | --- |
| time to y Maratón de París | La renovación conservó historial e inscripciones activas. El primer acceso pedía confirmar el correo existente con un restablecimiento. El corredor encuentra su inscripción y el QR de recogida en la cuenta. | Preservar las cuentas y pedidos de WooCommerce mientras se prueba la migración. Para los folios, el panel del corredor conserva su referencia y estado. El organizador valida el retiro o asistencia. [Cambio de plataforma](https://www.timeto.com/fr/welcome) · [Recogida del dorsal](https://www.schneiderelectricparismarathon.com/en/information/race-number-retrieval) |
| Finishers | Descubrimiento por lugar, deporte, distancia y fecha. El modelo con gestión de inscripción contempla la conexión del organizador a Stripe y la liquidación aplicable a su evento. | Mostrar fecha, distancia y plaza disponible antes de abrir el formulario. El organizador crea un borrador, conecta su cuenta de cobro y revisa el evento antes de publicar. ACTV mantiene su propio importe de comisión. [Calendario](https://www.finishers.com/en) · [Condiciones de organizadores](https://legal.finishers.com/finishers/cgv-organisateurs) |
| My UTMB | El corredor verifica su correo, relaciona resultados con el perfil y puede reclamar faltantes. El organizador aporta o corrige los resultados. | Presentar resultados oficiales al participante vinculado. Separar coincidencias seguras y casos por revisar. Dejar que el corredor elija qué compartir. [Cuenta My UTMB](https://utmb.world/myutmb/get-started) · [Resultados faltantes](https://utmb.world/utmb-index/results-info) |

La aplicación conserva sus colores y fotografías de Matamoros. La tienda aplica la ficha, el carrito y el resumen anterior al pago. La vinculación con el cronometrador depende del padrón autorizado y del archivo original. [Contrato propuesto para Mi Tiempo Chip](actv-timing-sync.md)
