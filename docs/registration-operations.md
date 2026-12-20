# Registration snapshots and event operations

Source candidate 0.2.0-rc.4 builds on the private evidence, sale receipt and sales recovery baseline. The release remains unqualified for production until the existing W6/W7 gates pass.

## Registration facts

Migration 125 captures participant, shirt, package, price, event edition and configured document acceptance when an online, cash or terminal order is accepted. Physical sales read the athlete under a transaction lock at that point. Payment confirmation attaches the already accepted snapshot to the registration. Changing a profile or event afterwards cannot rewrite the accepted record, its receipt or its kit choices. Reusing a request preserves its original payload and snapshot even after a policy update.

The required-field policy always retains the existing five mandatory fields: name, surname, phone, emergency phone and shirt size. An active manager can explicitly configure additional fields and notice/participation document text with version identifiers. Guest and counter forms display the actual configured documents and record separate acknowledgements for each participant. Direct API requests enforce the same requirements and exact policy revision, including when text changes under the same version label. Refreshing documents clears prior acknowledgements. Storing a policy does not establish legal approval or a participant's personal account ownership; counter acceptance is attributed to the recording operator.

Legacy registrations are preserved, including valid folios without an athlete link. Unknown acceptance dates, document versions or missing facts remain unknown. Where historical accepted item data exists, it is retained as partial evidence; other effective values are explicitly observed at upgrade. These observations are frozen for operational continuity and never relabelled historical acceptance.

## Corrections

`actv_registration_record` provides current scoped facts, original acceptance and the correction history. Only an active manager can call `actv_correct_registration`; every correction needs a reason, request UUID and expected revision. Concurrent stale edits fail. A lost response can replay the same request and payload. The append-only audit retains actor, time, before/after and applied revision.

Allowed corrections address participant name/contact, birth date, gender, city, club or shirt choice for this registration. They preserve original values and cannot transfer athlete/account ownership or change event, package, price, payment, folio or consent. Unknown legacy fields need not be invented to correct another known field. Corrections do not alter the reusable athlete profile. Receipts, kit lists and workspace rosters use the effective snapshot; corrected receipts explicitly show the revision.

## One event operations workspace

`/operaciones` is the shared staff/organizer entry. The old root entry redirects there; organizer signup and payment-account setup remain available and lead to the same event workspace. The server derives capabilities from current staff authority and organizer memberships. Membership alone never grants cashier, manager or correction authority.

Select an event, then use the authorized registration/attendance, sale recovery, kit, report or settings actions. Registration search and pagination run on the server within the event scope. Global retained administration is loaded on demand through its appropriate permissions; there is no root 50,000-athlete preload. Permission failures clear data and remain visible. Existing merchandise-store destinations remain unchanged.

Event settings use one authorized event/configuration contract with an explicit test/live choice and payment readiness checks. Existing obligations prevent unsafe identity/date/mode changes or reducing capacity below committed use. A permitted environment change invalidates the old reader configuration. Pausing new sales uses the existing sales gate/publication controls and preserves accepted-payment callbacks and reconciliation.

## Verification and deployment boundary

The existing `npm run verify` adds actual Auth/PostgREST snapshot/correction, workspace and bounded club contracts to the full Supabase stage, retaining financial, evidence, receipt and staff regressions. The API schema readiness barrier waits for the new RPC inventory after asynchronous PostgREST reload; it never retries a failed write or accepts a missing RPC as authorization denial. Clean and retained-data adoption must reach the same schema and keep original identifiers/folios.

The browser contract launches an owned headless Chromium profile and isolated Next development output against the same disposable local Supabase services. It exercises real authentication and workspace actions, retains synthetic desktop/tablet screenshots and records its browser version. External application/provider requests are blocked; the font loader uses an explicitly recorded local test fallback. Private temporary files and app processes are removed. This UI evidence supplements the production build and database contracts; it does not establish Android/printer/provider qualification.

Deploy matching migrations, functions and app only through the approved staging/release procedure. Old direct event writers are retired by the new contract. Hosted mode/account/reader configuration, approved fields/documents/correction procedures, all retained operator tasks, actual equipment, privacy/consumer decisions, recovery/alerts and the coordinated cutover still need their own evidence. No production deployment, charge or print is authorized by candidate verification.

## Landing design rollout

The December landing design is shared by the public, staff and payment shells through the existing ACTV tokens, commands and navigation. The 22-screen review inventory treats steps on a single route as separate screens:

| Area | Screens |
| --- | --- |
| Public (5) | Landing, calendar, published race detail, archived race detail, shared achievement |
| Runner (4) | Race checkout, payment status and receipt, Mi ACTV passport, mis folios |
| Organizer (2) | Access and profile, race publication and payment-account setup |
| Operations (11) | Event picker, participant lookup, participant record, counter sales and recovery, kit handover, reports, event settings, athlete register and intake, clubs, staff access, financial reconciliation |

The quotes station uses the same operations shell. Merchandise storefront, cart and checkout routes retain their previous WordPress destinations.

Local verification on the design worktree based on `40f3c80` used an isolated synthetic race and roster on loopback. The guest path opened the race and its registration deep link, focused the first registration step, restored a draft after reload and surfaced required-field validation. The staff path searched an assigned race by folio, opened the participant record and showed a no-results state for an unmatched query. Route smoke covered the public and signed-out entry screens, archived race and unavailable achievement, plus existing store redirects. The app build, TypeScript checks, lint on edited TypeScript files and 35 unit tests passed. This review did not qualify hosted provider payment, authenticated administrative mutations, or a physical kit handover. Staging re-verification remains with ACTV release operations.

The lower-page pass adds one shared footer for the public and runner shells and a shorter workspace footer for Operations and Payments. Shared photo galleries use a lead image with supporting photo panels. Calendar, runner and organizer sections use stronger rules and clearer separation between headings and records. The existing store redirects continue to own the merchandise checkout.

Browser checks on the local synthetic preview covered the calendar, race detail, Mi ACTV, organizers, registration status, Operations and Payments footer variants. The gallery advanced and closed, the footer returned to the masthead, the registration shortcut focused the form, and folio search opened the selected record. The homepage content fit the 449 CSS-pixel viewport without horizontal page scrolling. These checks cover the shared layout and representative interactions.

The next desktop and mobile review rendered all 22 inventory entries at 1460 and 480 CSS pixels, including both the athlete register and intake within their shared inventory entry. It used synthetic public, runner, organizer and operations records. The review found no document-level horizontal overflow. The confirmed folio now precedes the payment breakdown on mobile and sits beside it on desktop. Organizer headers use ACTV archive photography, and staff headings, reports, the achievement poster and workspace footers use the shared visual treatment. These checks exercised the UI and fixture responses. Hosted payment processing, staff mutations and physical kit handover still require their separate acceptance evidence.

The mobile refinement returned to the approved landing prototype's photo carousel, compact masthead, simple event rows, featured race photo and short footer. Runner pages use in-flow navigation, with folios ahead of the secondary race promotion on phones. Staff station tabs stay in the page and remain available during scrolling. The final local build used synthetic data to recheck the 22-screen inventory in a 360-pixel frame, with 320-pixel spot checks for the landing page, registration form, Mi ACTV and participant lookup. No full-page horizontal overflow was observed. Carousel navigation, checkout draft restoration, participant detail, counter, reports and staff access were exercised locally. The production build and 35 unit tests passed.

The follow-up uses the restored landing's page insets and heading rhythm on the shared route families. Mi ACTV marks the current section and keeps race-day logistics beside the folio list on desktop and within it on phones. Checkout separates the package overview from the form with the existing start action. Local synthetic checks covered section links, the start-to-review transition, provider handoff visibility, and draft restoration and reset focus. The public, organizer, Operations and Payments entry pages were checked at phone width after the shared spacing changes.

The race detail and participant lookup pass uses the restored homepage masthead, photo treatment, section rules and page width. Mi ACTV now keeps runner records on the full content grid and gives its passport one archive photograph. Local production-build checks against the fixture covered the public and archived race, the race-day and order anchors, gallery navigation, checkout entry and focus, folio search, the status selector, the participant record, and passing the selected folio into kit lookup. Lookup fit a 320-pixel frame after the staff masthead fix. The 35 unit tests passed. The verification used synthetic registrations and stopped before payment, attendance, or kit delivery.

The public cleanup uses the standalone ACTV prototype's masthead and utility links, Arial type hierarchy, photo-led landing, event rows and compact footer. The public calendar, published and archived race details, and achievements use the same page grid. Archived photos and links are matched against the known event coverage. The achievement card and PNG both display the actual race and date. On the local production build with synthetic records, the five public screens fit both desktop and phone, including the 320-pixel frame. Verification covered carousel and archive navigation, schedule availability and failure states, calendar search and clear, registration and kit anchors, checkout review and draft restoration, an existing issued order, PNG generation, the invalid achievement image response and the existing marketplace redirects. The build and 35 unit tests passed. No payment provider transaction or deployment was performed.

## Staff and organizer workspace review (18 December 2026)

Read-only SQL on the legacy **ACTV-SaaS** production project (`ndjqyootqtnygyzhbjrz`) yielded the following exact counts. ACTV-Staging (`fwbvbppwixzbearrlsza`) is a separate test project. No production records, personal details, or settings were copied or changed.

| Existing workflow | Aggregate evidence |
| --- | --- |
| Counter | 3,538 registrations across 33 races, all with an amount, a folio and recorded cash method. Zero duplicate event/folio combinations. 2,156 have a historical user ID and none have the seller field populated. |
| Athlete directory | 2,552 profiles. All have phone, emergency phone and shirt size. 89 have email, 1,324 have a club and 3 have a recorded personal best. 588 participants have registrations in more than one race. |
| Kit delivery | 205 recorded deliveries and 205 evidence photo references across five races. This measures recorded history, not the number of physical deliveries. |
| Club directory | 93 clubs with a primary responsible person and phone. Logo, Facebook, Instagram and site fields are empty in all 93. |
| Business requests | 36 quotes with client and service breakdown, all labeled Borrador. There are 21 clients, 13 services and no recorded discounts. |
| Race setup | 34 races with images. Five have a second price. Route URL and external shop URL are empty. 27 past races still have the active flag, so it cannot alone establish open registration. |
| Staff access | 2 administrators, 5 cashiers and 3 race moderators. |

Implications for the workspace: prioritize cash, folio lookup, participant contact, size and camera-based kit delivery. Keep repeat-race history and quotes discoverable. Keep personal bests and club media available in explicitly labeled optional controls. Preserve discount calculations and registration/refund permissions. The legacy payment and delivery fields represent observed records, not independently verified settlement or complete attendance.

The UI work in the local design worktree based on `40f3c80` applies the operational styling to portal-rendered task windows, detail tabs, optional fields, destructive confirmations, and the staff/organizer navigation. The preview uses synthetic fixture data and does not submit destructive actions or contact payment providers. ACTV release operations retains responsibility for hosted acceptance and equipment checks.

Local acceptance for the private-console review passed at 1440, 375 and 320 CSS pixels for staff cash and folio stations, including opening and closing quick athlete registration, receipt, participant detail and kit-evidence dialogs. The admin fixture opened, edited fields and cancelled client/service quotation dialogs, athlete editing, club media, staff access and destructive confirmations at desktop and phone widths. Payment filters, payment detail, refund disclosure and incidents opened successfully with fixture responses. Organizer signup, sign-in, creation draft, logistics and test provider settings passed at desktop and phone widths. No live payment, print, camera capture or deletion was exercised.

## Evidence-led task flow and workspace frame (18 December 2026)

The actual production usage informs navigation: staff can open Caja, Folios or Kits directly for an assigned race, with today's and upcoming dates ordered before past races. Past races prioritize folio lookup. The race switch guards a selected but uncharged participant list. The cash station searches existing profiles by phone/name, keeps the selected package while adding another athlete, displays the contact and size, and offers exact cash input plus change calculation. The operator still explicitly confirms the original order. Kit lookup can return to the matching folio and search the other delivery state without losing the query. Staff-only contact fields remain scoped to existing sales authority.

Organizer race pages open their own race overview, with a direct scoped folio link, participant logistics and optional online payment configuration. Community calendar entries may be saved with no linked PDV race. Quote requests and new quotations are immediately accessible, and the original WhatsApp and two printing actions have visible labels. The private console uses a continuous charcoal shell, selected-race navigation, a light working surface and a distinct payment pane. No backend rules were changed. The existing quote-request migration was added to the candidate inventory because the source composition test identified that omission.

Local fixture verification on the design worktree based on `40f3c80`: staff route selection, cash order creation and confirmation, exact tender and calculated change, receipt, cancellation of a race switch, kit-to-folio handoff, delivery-history lookup and permission-gated direct URLs passed at 1440, 375 and 320 CSS pixels. Organizer profile, race creation, logistics, test Stripe and Mercado Pago choices, opening and closing registration passed at those sizes. Calendar creation without PDV link and editing with a link passed at 1440 and 375, as did administrative dialogs and payment filters/details. TypeScript and 35 unit tests passed. These are synthetic responses in the loopback preview; production data was used only for aggregate read-only investigation. No real payment, print, camera capture, release or production record change was performed.

## Sprint integrado de descubrimientos y deuda

Consulte [ACTV – Sprint integral de modernización](actv-sprint-discoveries.md) para el inventario de comportamiento, hallazgos de acceso y dependencias, y trazabilidad de los cambios de esta sesión. La migración 154 agrega búsqueda de teléfono para staff bajo la autoridad existente; sus contratos de base de datos hospedada continúan pendientes.

### Segundo sprint de cierre de pendientes

Se agregaron las migraciones 155–158. La pausa central se proyecta al catálogo público, el padrón de personal consulta filtros/orden completos en el servidor, el organizador recibe la proyección aprobada de participantes y una ficha comunitaria puede tener varias opciones de inscripción independientes. Los contratos de roles, cotizaciones, modalidades, directorio y pausa se verificaron con PostgreSQL 18 en una base aislada de esquema heredado y dependencias Auth/Storage sintéticas. El inventario y el alcance exacto de las pruebas de carga, recuperación de pagos, rutas y archivo editorial se conservan en [ACTV – Sprint integral de modernización](actv-sprint-discoveries.md). La homologación real de Supabase, los proveedores, el personal y los dispositivos continúa en las puertas de aceptación del expediente.


## Compras de grupo: conducta observada y contrato actual

Lectura agregada del esquema anterior el 18 de diciembre de 2026 a las 16:21 h Matamoros: 3,548 inscripciones, 146 pertenecientes a dos carreras explícitas de prueba. Las 3,402 restantes corresponden a 31 identificadores de evento y 2,518 atletas distintos. Todas están registradas como efectivo, tienen folio numérico único por evento y atleta asociado; 2,083 registran usuario de captura y ninguna registra vendedor. El sistema anterior no conserva identificador de orden o comprador, ni una tabla de pago que vincule los registros individuales.

| Patrón agregado | Resultado |
| --- | --- |
| Mismo evento y segundo, atletas distintos | 67 grupos, 162 registros, máximo 7 |
| Mismo evento, usuario de captura conocido y minuto | 94 grupos, 205 registros, máximo 7 |
| Folios adyacentes, mismo club actual y usuario de captura, intervalo entre vecinos ≤5 min | 124 series, 315 registros, máximo 8 |
| Mismo evento y teléfono normalizado | 298 grupos, 749 registros, máximo 15 |
| Mismo evento, club actual y día | 225 grupos, 769 registros, máximo 60 |

El personal confirmó que equipos compran bloques de folios. Estos patrones describen captura grupal, con clubes actuales como aproximación, y no prueban una compra única ni su importe. La serie más larga de folios consecutivos dentro de 60 s entre vecinos contiene 38 registros, 37 teléfonos distintos, seis clubes reconocidos y más de 15 minutos de captura; puede representar una fila de ventas. Ningún folio real quedó sin atleta asociado. Tres grupos de tres miembros de relevos con sufijos de folio se observaron en TEST RELEVOS, de forma independiente de las ventas reales.

El candidato usa una orden común para uno a 20 participantes, con elementos por corredor, incluidos efectivo, terminal y pago en línea, e identificador de proveedor cuando aplica. La compra ordinaria emite folios individuales; los relevos de caja conservan la base compartida y sufijos. Registrar el pedido, pago, folios y entregas como hechos relacionados permite rastrear grupos y sus correcciones, manteniendo identidad individual y recibo recuperable. La compra en línea de relevos requiere contrato de evento, tamaño, capacidad, reserva y aceptación en ambos proveedores.

ACTV debe confirmar si vende bloques sin nombres, si recibe un solo pago por todos los miembros y si una orden real supera 20. Si existe compra sin nombres, se necesita una obligación de cupo y asignaciones posteriores auditadas, con reglas de expiración, reembolso y titularidad. Si existen tamaños mayores, se necesitan límites de capacidad, paquetes, importes y confirmación de todos los miembros bajo el mismo pedido. No se crean órdenes históricas inferidas por cercanía temporal, club o teléfono.


### Evidencia de lote transaccional

La revisión de `components/TabCaja.tsx` del sistema anterior (commit f41d2f9) confirma que caja construía un arreglo de todos los atletas seleccionados, lo guardaba con una sola llamada `insert(ventas)` y generaba un comprobante con total y todos sus folios. La columna `inscripciones.created_at` es `timestamptz(6) DEFAULT now()`. De las 3,402 filas reales, ninguna tiene segundo exacto y solo cuatro tienen precisión exacta de milisegundo. La agrupación por carrera y marca de tiempo completa produce **66 lotes con 160 folios**, todos consecutivos en su evento y correspondientes a atletas distintos, sin mezcla de dos operadores conocidos. Distribución: 52 lotes de dos, siete de tres, cuatro de cuatro, uno de cinco y dos de siete. Aparecen en ocho eventos.

Los 66 lotes suman $57,650 MXN de importes nominales registrados. En 41 lotes (98 folios) coincide el operador conocido en todos los registros y suman $32,500 MXN. Los otros 25 lotes (62 folios) carecen de operador en todas las filas. En 16 lotes coincide club actual reconocido, en 21 teléfono; 41 tienen varios teléfonos. La combinación de precisión temporal, folios adyacentes y mecanismo de inserción demuestra una fuerte concordancia con la captura conjunta de caja. No conserva identificación independiente de cobro, comprador o liquidación para certificar un pago bancario. Caja heredada tenía como límite el cupo restante y ninguna cantidad fija por orden. El máximo observado de siete en estos lotes justifica la compra colectiva ordinaria dentro del límite actual de 20; sigue por confirmar si ACTV vende cantidades mayores o bloques sin nombres.

### Momento de captura y padrón

Los 66 lotes exactos ocurrieron en 38 fechas distintas, del 13 de mayo al 18 de diciembre de 2026, siempre antes de la carrera. Anticipación de 2–150 días, mediana 19. Dos lotes se capturaron 1–3 días antes, 22 entre 4 y 7, cuatro entre 8 y 14, 12 entre 15 y 30 y 26 con 31 días o más.

Ejemplos con operador registrado (hora de Matamoros):

| Captura | Carrera | Fecha de carrera | Folios | Importe registrado |
| --- | --- | --- | ---: | ---: |
| 16 dic 2026, 19:06 | Primer Reto | 3 ene 2027 | 7 | $2,450 |
| 4 sep 2026, 23:00 | Primer Reto | 3 ene 2027 | 5 | $1,750 |
| 15 dic 2026, 11:29 | Primer Reto | 3 ene 2027 | 4 | $1,400 |
| 20 sep 2026, 08:24 | 3er Acuatlón DM | 27 sep 2026 | 4 | $400 |
| 17 dic 2026, 13:45 | Primer Reto | 3 ene 2027 | 3 | $1,050 |
| 18 dic 2026, 16:13 | Primer Reto | 3 ene 2027 | 2 | $700 |

El máximo de siete también se observó el 14 de mayo a las 12:18 (Corriendo por una sonrisa, carrera del 14 de junio, $2,800 MXN de importes registrados, operador ausente). Los 160 perfiles de corredor ya existían al emitir el folio. 98 se habían creado en los cinco minutos previos, 55 tenían al menos un día y 51 de esos al menos 30 días; siete tenían una antigüedad intermedia. 35 lotes tenían todos sus perfiles recién creados (≤5 min), 19 tenían todos los perfiles de al menos un día, y nueve combinaban perfiles nuevos y existentes. La información registrada permite modelar una compra con participantes identificados, integrada al padrón reutilizable. La fecha de captura no prueba la fecha en que ACTV recibió físicamente el efectivo. No hay evidencia persistida de folios pagados pendientes de asignación. La venta sin nombres requiere confirmación independiente del proceso.

Caja aplica el límite vigente de 20 participantes y el cupo restante conocido antes de agregar un atleta, al completar consultas simultáneas y en alta rápida. Si el cupo cambia mientras se arma el pedido, permanece la selección y se solicita quitar la cantidad necesaria; la recuperación del pedido original sigue disponible. El servidor conserva el límite y la comprobación de cupo bajo bloqueo. Pruebas sintéticas de navegador verificaron 20 de 100 lugares y tres de tres lugares, bloqueo del siguiente participante, liberación de un lugar, alta rápida y recuperación.

## Operación informada por datos, diciembre 2026

En el corte agregado de 18 de diciembre, 3,402 inscripciones reales registraron $1,382,770 MXN nominales. Los 571 corredores con inscripciones en al menos dos fechas representan aproximadamente 42.15% de ese nominal; 1,319 registros por $513,270 MXN carecen de usuario de captura. Se observaron 111 filas cuyas tarifas o etiquetas difieren de la configuración actual, y 196 registros de kits entregados con 43 referencias de metadatos coincidentes. Los importes históricos, los hechos de asistencia y los objetos privados se conservan con su procedencia y estados de verificación.

La administración financiera incorpora la vista Histórico para consultar esos importes por ficha de evento, con búsqueda y paginación. Se excluyen los folios vinculados a una orden del ledger actual, se identifica un importe histórico no interpretable y se cuenta la falta de operador. Los importes se leen del registro original, sin recalcular según la tarifa actual.

ACTV confirmó el modelo comercial de pagos de organizadores: el organizador recibe el pago directamente y ACTV cobra su comisión. En los movimientos verificados se distinguen importe de inscripción, comisión en la orden, comisión efectiva cuando existe evidencia del proveedor, neto del organizador y depósito conciliado. La calificación del emisor CFDI, impuestos, retenciones y las obligaciones aplicables de intermediación digital queda en el proceso fiscal aprobado. Pago y recibo de inscripción, comisión y cotización de servicios conservan hechos diferentes.

El seguimiento de cotizaciones permite registrar por personal administrador Borrador, Enviada, Aceptada, Rechazada o Cancelada, con motivo y auditoría; los presupuestos no se convierten automáticamente en pagos o autorización de ventas. Guardar una corrección registra una revisión nueva. El histórico conserva su estado e importe original. La revisión de fichas de atleta usa teléfono nacional, país, nombre y fecha de nacimiento cuando están disponibles; se necesita selección explícita de perfiles, y solo los duplicados de identidad fiables se rechazan al crear nuevos registros.

### Relevos en línea (176)

El usuario confirmó que el piloto debe admitir inscripciones deportivas de relevos con el mismo folio base y sufijos A/B/C de Caja. El organizador autorizado y el administrador de ACTV pueden configurar explícitamente una carrera para relevos de 2 a 20 integrantes por equipo, dentro del cupo de la carrera. Se configura desde Inscripción en línea; Operaciones también enlaza a ese control. El modo ordinario conserva compras individuales y grupales con folios independientes. La inscripción de relevo registra un equipo completo por pedido y cada corredor elige su propio paquete. Se suma el precio por corredor y se ocupa un lugar por corredor. El backend exige coincidencia entre la modalidad mostrada y la configuración vigente; los pedidos y folios anteriores conservan su modalidad y no se cambia la configuración una vez que existen pedidos en línea. El personal autorizado sigue usando los relevos de Caja conforme al contrato existente.

Stripe Elements y Mercado Pago Direct reservan el equipo en el mismo ledger y usan el asignador existente de folios únicamente después de captura confirmada. La misma identidad de pedido y los mismos datos se reutilizan al recuperar un intento; no se genera un folio adicional. Los casos de equipo incompleto, modalidad incorrecta, cupo insuficiente y pedido grupal ordinario están cubiertos por `tests/staging/online-relays.sql`. Esta prueba sintética no reemplaza una captura sandbox hospedada.

Verificación sintética de la interfaz a 375 y 1440 px, con API de prueba, sin proveedor externo: tres integrantes de relevos, total mixto de $350, una reserva con la marca de modalidad y folios base TEST-041-A/B/C para Stripe y Mercado Pago; compra ordinaria de dos personas, $200 y folios independientes. En móvil, el total se presenta inmediatamente antes de la acción de pago y la revisión identifica el equipo de relevos. Cuatro recorridos sin desbordamiento ni errores de navegador. Las capturas se conservan en el expediente de revisión; no representan transacciones de proveedores reales.
