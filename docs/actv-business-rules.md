# ACTV business rules · 2026-12-31 · Master Plan 8.2

Use this decision record when designing, building, reviewing or testing ACTV. It describes approved behavior. The live legacy app, older implementation plans, synthetic fixtures, proposed architecture and observed production data can differ. Identify gaps explicitly. Keep existing receipts and obligations recoverable. An owner decision changes the relevant rule only. These rules confer no access, deployment, live payment or sales authorization.

The repository copy is docs/actv-business-rules.md. Keep the installed actv-modernization reference identical when maintaining both. If versions diverge, compare dated decisions against the latest explicit owner direction before relying on a disputed rule. Communicate the applicable rule, what the current build does, and the evidence for the proposed change.

## Work order for the build

At the 8.2 handoff business logic, architecture, database D01 to D22 and security S01 to S30 are approved. Apply RT01–RT05 and carry A01–A16 into future acceptance. Stage 5 payment implementation has begun locally. Apply P01–P10 below and keep pending items separate from owner decisions. Later stages are pending. Start from the current owner request. Use the map below to place decisions and explain dependencies. Proposals and old evidence do not authorize implementation, imply current test coverage or advance the roadmap. Keep the existing release gates. For documentation-only work, validate the documents only.

| Stage | Decision to document |
| --- | --- |
| 1. Business logic | Who can act, what the runner receives, what the seller owes and how exceptions are resolved. Read the domain sections below. |
| 2. Architecture | Preserve the staging UI and the approved architecture below. Hosting vendor, final native integration, detailed schema and queue products await validation. |
| 3. Database | Apply D01 to D22 below for central and local contracts, ownership, uniqueness, history, sync receipts and migration compatibility. Preserve identifiers and prior obligations. |
| 4. Security | Apply S01 to S30. Map actor, organization, edition, device and resource. Cover server and data policies, private evidence, revocation while disconnected and export scope. |
| 5. Payments | Establish separate seller, provider, mode, confirmed amount, financial corrections and settlement evidence. Preserve counter flows without online providers. |
| 6A. Performance | Define user-visible workload and isolate connection, SQL, device, queue and network time. Historical timings are baseline context only. |
| 6B. In-depth testing | Future acceptance stage. Keep synthetic, seller sandbox, device and recovery evidence separate. Use the scenarios below when that work is in scope. |
| 7. DevOps | Version application, device protocol, database, functions, jobs and configuration together. Preserve recovery and controlled cutover. |

## Architecture accepted by the owner

- Preserve the existing staging frontend, visual identity, Spanish labels, navigation, components, HTML and CSS. It uses Next.js, React and TypeScript compiled to JavaScript. Prefer small compatible changes to data access and simple interfaces. No redesign or framework replacement without a new decision. Preserve web routes and interactions. A schema review confers no implementation permission.
- Keep the runner, organizer and admin experience on the existing web frontend. Staff use an installed Android field client for counter and kit work. PT210 is confirmed hardware. Evaluate reuse of React components with Capacitor and native SQLite first. Isolate server-dependent Next.js paths. React Native or Kotlin with Room are fallbacks if peripherals or reliability require them. Hardware compatibility is not yet certified.
- One modular TypeScript business API, shared central PostgreSQL with organization and edition isolation, Supabase initially behind replaceable adapters. Maintain separate providers, scoped RLS, private objects, durable workers and internal contracts for future integrations. A failure in email, reporting, photos or sync must not block an otherwise authorized sale. Preserve unrelated channels and allow verified recovery of prior purchases. No automatic substitution of payment providers.
- Infrastructure budget USD 200–400 per month excluding payment processing. This is planning capacity, not an instruction to spend. No cloud vendor switch, subscription, build or deployment follows from these decisions.
- Stage 3 design must cover both databases, stable cross-device operation identities, lot custody, independently versioned price and fee, participant-level history, scoped queries, compatibility of old orders and the existing frontend. Treat proposed table names and index candidates as design options.

## Database decisions approved by the owner · D01 to D22

These are design contracts. They do not attest current deployment, throughput or data retention compliance.

1. Design for 500 organizers, 100 open races, 2,000 concurrent buyers, 100 simultaneous cashiers and 10,000 participants in a large race. Scale cost with actual demand.
2. Target p95 below 30 ms for frequent SQL, 100 ms for local athlete lookup or QR validation, 200 ms for offline registration save, 300 ms for navigation with available data or online runner search, 500 ms for first roster rows, 800 ms for dashboard or normal registration, and 1,500 ms for heavy-load registration. Separate bank and physical print time. Investigate repeatable regressions above 5% on comparable workloads.
3. Immediate authorized availability, verified payment, folio and local handover. Dashboard sales within 5 seconds, statistics 30 seconds, historical finance and public race data 60 seconds after central recording. Expose pending sync and as-of times. Never use those display windows to extend authority.
4. One central runner identity with organizer-specific access. Distinguish buyer, account, athlete, guardian, entry and pickup authority.
5. Verify possible duplicates before supervised, reversible, audited merges. Never use a shared contact alone.
6. Keep editable profiles separate from original registration snapshots and their correction history.
7. Age criteria by race default to competition date. Organizer reviews and confirms category changes after rescheduling.
8. One race series with independent editions. Reuse configuration, isolate stock, folios, money and cuts.
9. Typed, validated, bounded custom fields per race alongside standard fields. Preserve their accepted definition.
10. Support price by date, volume, distance, package and channel. Freeze through the valid hold and preserve confirmed prices.
11. Honor the authorized offline schedule. Preallocate volume-tier units by station.
12. Apply the agreed MXN 15 before applicable VAT per eligible web participant to paid discounts, packages, relays and eligible online sponsored entries. No web fee for fully complimentary, cash or external-terminal sales. No new fee for transfer. Limit and authorize discounts and complimentary entries with reason and actor.
13. Keep active race data on the device. Default configurable local cleanup of unnecessary personal data seven days after reconciled close. Preserve unresolved and unsynced records.
14. Pending devices permit operational close, provisional reports and justified partial settlements. Final financial close needs reconciliation or formal resolution of incidents and losses.
15. Report by effective sale time, flag late capture and audited corrections. Keep capture, sync, confirmation, delivery, shift, device and timezone distinct.
16. Sync in the background, prioritizing payments and entries, folios and stock, handovers, cuts and incidents, then optional photos. Keep the effects of each operation atomic. Continue within authorized inventory.
17. Mandatory movement ledger with source, recipient, seller, edition and concept. Include fees, taxes, tenders, deposits, advances, costs, corrections, disputes and differences. Reconcile derived balances and summaries.
18. Only the ACTV owner publishes the platform tariff. Preserve versioned terms. Promotions cannot reduce the fixed ACTV fee on eligible new web sales. Do not reprice history.
19. Only authorized ACTV administration sees per-race and per-organizer profitability, online adoption, fees due, reconciliation differences, revenue per participant and recorded operational costs, including equipment and staffing. Flag incomplete costs.
20. Migrate recoverable athletes, races, registrations, folios, handovers, payments and history. Isolate uncertain matches. Protect archival copies of the rest.
21. Keep authorized sports and operational history accessible. Separate cold data when justified. Set retention by data class and obligations.
22. Delete unused drafts only. Archive races with activity. Keep corrections, cancellations and compensating movements traceable. Deactivate accounts and remove or anonymize unnecessary personal data under applicable rules.

Preserve compatible measured improvements in queries, admission per race, connection reuse, webhook processing and scoped reads. Use narrow projections, bounded pages, exact lookups, indexed predicates, short transactions and incremental summaries where justified. Reauthorize access to cached results. Measure queue, connection, database, provider and user-visible time separately with controls enabled. No performance exception overrides ownership, custody or financial integrity. Use forward compatible migrations and preserve the staging UI.

## Security decisions approved by the owner · S01 to S30

The numbered Spanish text below is the operative decision record. Design approval does not certify controls or authorize changes. The ACTV owner is distinct from a seller's financial owner.

- S01 · **Acceso total**. Solo el dueño de ACTV tiene acceso integral, publica tarifas, crea superadministradores y controla código, GitHub, CI/CD, base, servidores, secretos, despliegues y recuperación técnica. El dueño, Rudy y Pedro administran operación, organizadores, carreras, corredores y cajeros. Pueden consultar ingresos y rentabilidad y participar en aprobaciones financieras. Nadie hereda el acceso total.
- S02 · **Soporte**. Vista equivalente a la del organizador de solo lectura, limitada en tiempo, con motivo y registro. Corregir mediante funciones administrativas identificadas.
- S03 · **Recuperación del dueño**. Dos dispositivos de autenticación, códigos de recuperación fuera del sistema y procedimiento documentado. Sin transferencia automática de autoridad.
- S04 · **Bitácoras**. Administradores ACTV con acceso a la bitácora operativa. Solo el dueño consulta la técnica. Sin edición ni eliminación de acciones propias desde el panel.
- S05 · **Organización**. Varios administradores y un propietario financiero principal por organización. Distinguir al propietario del organizador del dueño de ACTV.
- S06 · **Invitaciones**. El propietario del organizador invita a administradores adicionales mediante verificación, autenticación reforzada y aviso al propietario. ACTV conserva el alta inicial y las excepciones.
- S07 · **Cajeros**. Dos tipos de cuenta de organizador, administrador y cajero. El cajero inscribe, registra efectivo y terminal externa, reimprime recibos propios y consulta sus ventas. Entrega y asistencia configurables. Supervisión y correcciones requieren facultad explícita. Sin exportación, precios ni ajustes financieros por defecto.
- S08 · **Personal temporal**. Acceso por periodo, edición y función. El personal permanente conserva su asignación hasta revocación. Aplicar las condiciones descargadas sin imponer un vencimiento general por días sin red.
- S09 · **Varias organizaciones**. Una identidad con facultades independientes por contexto. Al cambiar de organización o edición, separar permisos, resultados, fondos e inventario.
- S10 · **Segundo factor**. Obligatorio para administración ACTV, administradores de organizador y propietarios financieros. Cajeros al habilitar equipo y recuperar acceso. Corredores opcional. Preferir aplicación autenticadora o passkeys compatibles. PIN individual sin red.
- S11 · **Mi ACTV**. Google, Apple y código por correo como vías de ingreso de corredores. Mantener recuperación de compras anteriores y cuenta para nuevas compras web.
- S12 · **Sesiones**. Corredor en dispositivo de confianza hasta 30 días con renovación controlada. Administradores máximo 12 horas y bloqueo tras 30 minutos inactivos. Cajero durante el turno. Tablet bloqueada tras tres minutos inactiva. Reautenticación reciente para acciones financieras sensibles.
- S13 · **Simultaneidad**. Varias sesiones de corredor. Administradores consultan y cierran sesiones. Avisar al incorporar dispositivo administrativo. Un turno activo de cobro por autorización de cajero. Asignaciones previas independientes y controladas para tablets aisladas.
- S14 · **Dispositivos**. Tablets de ACTV o del organizador registradas y autorizadas, sujetas a requisitos técnicos. El organizador puede habilitar sus propios equipos.
- S15 · **PIN local**. Seis dígitos individuales, protección local, espera progresiva ante errores e identificación propia al cambiar de cajero.
- S16 · **Descarga mínima**. Solo carreras, tarifas, lotes, padrón necesario, delegaciones de retiro y operaciones asignadas. Lista limitada de recurrentes con autorización y necesidad concreta. Sin directorio completo, banca, credenciales, rentabilidad ni historial ajeno.
- S17 · **Baja offline**. Revocar en central, avisar al responsable presencial y retirar nuevas asignaciones. Preservar pendientes. Al reconectar actualizar permisos antes de operar y revisar movimientos dudosos por separado.
- S18 · **Pérdida o robo**. Deshabilitar equipo en central, aislar folios inciertos, usar lote distinto y reconstruir con talones e inventario supervisado. Evaluar borrado remoto solo cuando sea seguro para la evidencia.
- S19 · **Respaldos**. Excluir datos de operación de copias personales y transferencias genéricas. Recuperar mediante mecanismos controlados por ACTV sin duplicar la custodia.
- S20 · **Campos visibles**. Administrador y cajero en su ámbito ven nombre, folio, distancia, categoría, talla, club, pago y entrega. Teléfono y correo completos solo con autorización específica o captura necesaria. Nacimiento completo excepcional o durante captura. Emergencias con facultad. Sin banca ni historial ajeno. Comunicaciones operativas sin descargar contactos.
- S21 · **Exportaciones**. Administrador de organizador con plantillas mínimas por carrera para cronometraje, kits, números y finanzas según facultad. Emergencias con permiso especial. Registrar persona, fecha, motivo, edición y volumen.
- S22 · **Publicación**. Privacidad inicial para nombre, historial y asistencia. Perfil voluntario, lista y resultados solo con autorización correspondiente. Menores, contacto, fecha completa de nacimiento y finanzas individuales privados.
- S23 · **Menores**. Adulto registra al menor, declara relación y responsabilidad y acepta términos con evidencia. Cambio de tutor con revisión asistida. Sin fotos de documentos por defecto.
- S24 · **Evidencia**. Foto de entrega privada y opcional. Objetivo de conservación central de 90 días desde el cierre conciliado, sujeto a validación de privacidad. Suspender eliminación por incidencia. Conservar el hecho de entrega. Diferenciar limpieza local D13.
- S25 · **Doble aprobación**. Dos personas distintas para cambiar destinatario, reabrir corte, ajuste manual excepcional, transferir propiedad financiera o reasignar fondos entre organizadores. Si falta segundo administrador local, participa un aprobador financiero ACTV. La corrección automática de duplicado verificado, venta, cierre ordinario y consulta no exigen dos firmas.
- S26 · **Comisión**. Solo el dueño de ACTV publica tarifas. Reautenticación, simulación, fecha efectiva, versiones, aviso a administración ACTV y preservación histórica. Siguen vigentes $15 MXN más IVA aplicable por participante elegible.
- S27 · **Alertas**. Vigilar cambios de cuenta y propietario, cuotas esperadas frente a recibidas, duplicados, cobros sin inscripción, diferencias de conciliación y caja, contracargos, desconexiones con obligaciones y ajustes excepcionales. Riesgo de dinero inmediato y resumen diario de incidencias menores. El dueño recibe SMS y correo de las fallas y su resolución.
- S28 · **Auditoría**. Registrar actor, acción, hora, ámbito, dispositivo, motivo y resultado de permisos, inscripciones, traspasos, kits, lotes, exportaciones, tarifas, pagos, sincronización e intervenciones. Excluir secretos, PIN y tarjetas. Objetivo inicial de 24 meses consultables, con conservación diferenciada según obligaciones.
- S29 · **Continuidad**. Nivel B. Objetivos centrales de restauración en una hora y pérdida máxima de cinco minutos de datos. Meta de cero pérdida económica tras reconstrucción y conciliación. Validar con presupuesto y simulacro. Los pendientes aislados necesitan respaldo independiente.
- S30 · **Pausas**. El organizador pausa ventas propias. Administración ACTV puede pausar carrera, organizador o canal. Solo el dueño puede detener la plataforma completa y sus integraciones técnicas. Una pausa a un equipo aislado requiere intervención local o reconexión.

## Payments P01–P10 · Master Plan 8.2

The first statement in each entry records owner direction. The second states a constraint, proposal or unresolved detail. Do not treat illustrative prices, settlement times, tax rates or proposals as approved settings. Preserve existing obligations.

- **P01 · Precio**. Los $500 representan el neto objetivo del organizador. El precio al corredor debe cubrir también el procesamiento y la cuota ACTV. **Control o pendiente.** El organizador conserva el excedente y absorbe el faltante frente al costo real. No prometer garantía ni aplicar un recargo por tarjeta.
- **P02 · Cuota e IVA**. $15 MXN por participante elegible más el IVA aplicable. Un relevo de tres genera $45 más IVA. **Control o pendiente.** Confirmar tasa, facturación y retenciones. La ubicación fronteriza por sí sola no fija la tasa del ejemplo.
- **P03 · Saldo MP**. El saldo de Mercado Pago genera la misma cuota ACTV que una tarjeta. **Control o pendiente.** Verificar soporte y separación efectiva para cada cuenta antes de habilitarlo.
- **P04 · Precio bajo**. Cuota fija sin excepciones en ventas web elegibles, incluso con descuento. Cortesías gratuitas, efectivo y terminal externa quedan fuera. Traspasar o reimprimir no vuelve a generar cuota. **Control o pendiente.** Bloquear descuentos de pago que impidan cubrir ambas comisiones. Las cortesías del 100% siguen exentas.
- **P05 · Frontera**. Stripe sugerido para la frontera. El organizador decide qué proveedor usar por carrera. Las tarjetas de EE. UU. son prioritarias. **Control o pendiente.** Validar cada vía de cobro por separado. No sustituir el proveedor automáticamente ni dar por certificado el débito bancario estadounidense.
- **P06 · Contracargo**. El organizador asume la pérdida comercial definitiva. La inscripción sigue vigente con la disputa abierta. **Control o pendiente.** Separar la cuenta que debita el proveedor del responsable económico. Ante una pérdida total definitiva, mantener vigentes las inscripciones con kit entregado y cancelar las demás. Antes de enviar el padrón, liberar de inmediato. Tras enviarlo, bloquear la reventa hasta que la estación responsable confirme en forma definitiva qué entregó. Resolver por folio automáticamente, incluso en familias. El organizador absorbe la pérdida completa. Sigue pendiente la atribución de pérdidas parciales ambiguas.
- **P07 · Saldo insuficiente**. El organizador debe pagar el faltante por contracargo de inmediato. ACTV no lo descuenta de liquidaciones futuras. **Control o pendiente.** Registrar deuda, cobro y comprobante. Definir aparte la financiación de correcciones urgentes y conciliar todo débito que ya haya hecho el proveedor.
- **P08 · Terminal**. El organizador cubre el costo acordado de la terminal. ACTV no aplica cuota web al efectivo ni a una terminal externa aunque la venta se registre en una tablet. **Control o pendiente.** Identificar quién recibió el dinero. Evitar una segunda liquidación cuando el proveedor deposita directo al organizador.
- **P09 · Entrega**. El dueño pide entrega inmediata del dinero que ACTV administra para el organizador. **Control o pendiente.** ACTV entrega al disponer de los fondos. El organizador espera los plazos del proveedor. ACTV nunca adelanta dinero. Falta definir la evidencia de entrega de efectivo sin red.
- **P10 · Elección**. No pedir al organizador pronósticos de ventas ni porcentajes de tarjetas extranjeras. **Control o pendiente.** Pendiente definir presentación. Propuesta de mostrar costos y plazos conocidos del proveedor elegido, sin clasificación automática ni proyecciones obligatorias.

Track verified capture, organizer availability, ACTV fee availability and both bank receipts independently. A confirmed eligible registration must not wait on payout reconciliation. Preserve seller, currency, provider mode, provider references, timestamps and fee basis. Treat a release estimate as an estimate. An offline cash receipt is distinct from later sync and physical handover. Never infer automatic approval for advances, duplicate payouts or future offsets.

## Payments review and operational continuity

Tie each accepted quote to the charged total, processor fees, taxes, expected ACTV fee per eligible participant, actual fee, seller net and settlement evidence. Respect the current agreements and do not infer permission for a payment-method surcharge. Reconcile Stripe Connect and Mercado Pago separately by original seller and mode. A sandbox guard is intentional. Do not weaken it to certify a live flow. Distinguish historical tests, local fixtures, hosted provider evidence, bank settlement and activation authority. Preserve legacy obligations. Payment recommendations remain under review.

Plan for agent-assisted maintenance using the repository, exact revision, reproducible CI evidence, a runbook, owner approvals and recovery criteria. Keep owner alerts out of the checkout path, send minimal incident metadata only through approved channels and track incident, acknowledgement, delivery, retry and recovery separately. Never treat proposed monitoring as already active. This plan confers no remote, notification, spending or deployment permissions.

ACTV cashiers have assigned multi-organizer scope only. Never interpret a historical global PDV role as the target permission model.

## Actors and scope

- The owner, Rudy and Pedro have ACTV operational administration. Only the owner has technical control, including secrets, infrastructure, deployments and technical recovery. Never derive technical authority from an operational role.
- ACTV invites an organizer administrator. The administrator creates cashiers. The two organizer account types are administrator and cashier. Ownership and supervision are capabilities. Only the designated organization owner links its payment accounts. Changing payout destination, exceptional manual financial adjustments and reopening cuts require two different approvers. With one organizer admin, use an authorized ACTV financial approver as the second.
- An ACTV cashier may serve assigned races across organizers. An organizer cashier serves only assigned races in that organization. Cashiers see their own shift. Supervisors see assigned operations. Equipment possession confers no role. Enforce scope on server, database, storage, exports and the offline manifest. Minimize the roster each device holds.
- Physical-only, online-only and hybrid races are supported. Physical operation needs no payment provider. Offline privileges are ordinary, configurable by the organizer without special ACTV approval. ACTV also serves multiple races at its own desks.

## Edition, offer and capacity

- Stable edition ID survives rescheduling. Keep published and actual dates, timezone, registration and kit windows, distance, package, eligibility, price stages and numbered lots distinct. One athlete per edition by default. Allow combinations only when the race rules expressly permit them.
- A human-readable folio can recur across editions. Scope every lookup. A preassigned physical unit binds a number, kit and size or a no-shirt entitlement. A paid registration receives one participant entitlement and folio reference. Relays may share a base with individual suffixes. Never equate headcount, base numbers, kits, order lines, charges and commissions.
- Enforce edition, distance, package and compatible physical stock limits together. Approved new lots preserve history. Allow a buyer to select the people who fit before charging. No default waitlist, partial order payments or mixed tender. Split a multi-race basket into independent orders and charges per race and seller. Retry only the failed one.
- Default sales open at publication. Web closes 24 hours before the start by default. Organizer sets per-race windows, onsite closure and optional race-day sales. At payment start reserve 45 minutes online or 15 minutes in person. Expiring a buyer hold never releases a disconnected station's stock. Delayed payment methods require their own validated policy.
- Freeze transfers, distance changes and pickup authorizations before distributing offline rosters. Respect any earlier organizer cutoff or kit handover. After the freeze, late online sales require separate inventory and a connected desk able to validate them. A fully isolated venue closes that edition's late web sales. Other races remain independent.

## Purchaser, participant and pickup

- Require a buyer account for new online race orders. Retain secure recovery for prior guest orders. Counter registration works without a runner account or mandatory email. Collect name, surname, birth date and Mexican or US phone, plus applicable category, shirt size and emergency data. Club optional. Treat historical contact matches as leads only. Use a receipt, individual recovery code or assisted verification before linking history. No phone-only or name-only account claim.
- Buying for another person and transferring an existing registration are distinct. The buyer or current holder retains control until acceptance. Pending invitations may be corrected, revoked and resent. On acceptance revoke all former holder control, preserve the payer's receipt and record the new holder. A parent or guardian manages minors. Enforce eligibility again at transfer. Show and retain the original kit and size.
- A distance change needs an eligible unit with compatible kit. Secure destination and any positive price difference before releasing the original. A downgrade has no voluntary refund or credit. Preserve the original if the change fails.
- An adult holder authorizes a proxy per kit. A guardian can collect for their minors. A family QR groups entitlements. Mark only kits handed over. First valid handover closes that kit for holder and proxy. A receipt alone does not authorize collection for another adult. Support manual lookup and visual ID verification without storing ID photos.
- Record operator, desk, device, time and kit. Delivery photo is optional, private, justified and subject to consent and approved retention. Missing photos never reopen a kit. Supervisor corrections retain who, when, desk, reason and prior state. Escalate unverified exceptions to ACTV.

## Offline custody and conflicts

- Approved data boundary is SQLite per tablet and PostgreSQL centrally. Operate without Wi-Fi, internet or LAN while authorized stock and valid local authority remain. No automatic block based solely on days disconnected. Allow offline shift changes for preauthorized users with individual local PINs. Limit rosters to assigned duties. Allow local lookup, sales, delivery, print and reprint, shifts, reports and incident capture. Keep event setup, prices, users, banking and financial refunds online. Persist the sale, folio, kit state, shift, consecutive receipt and pending sync durably before confirming. Allow immediate cash sale and kit release at the same authorized station. Reprint the existing receipt after uncertain printing.
- Support manual or automatic allocation. For ordinary transfers between stations require connectivity and acknowledgment by both. No offline inter-tablet transfer in the initial scope. Keep consecutive fallback receipts and a control copy. Sync on reconnect, app open, during online work, on shift close and on manual request. Show status at 24 hours, notify an admin at 72 hours and escalate for review at 7 days. Longer absence prompts follow-up, not automatic stock release.
- Allocate disjoint lots and exclusive kit custody before departure. A QR or local copy can establish only what the station knows. Only its designated custodian releases a kit. Never let two isolated devices consume the same unit. Stop at exhaustion. Web inventory excludes delegated lots.
- Keep the original operation ID, device, sequence, shift, edition, actor and separate occurrence, capture, receipt by server, payment confirmation and kit timestamps. Retry safely, preserve unresolved work through restarts, shift changes and other races. Never resolve conflicting money or custody by last write wins.
- Custodian bears the operational risk of pending movements. On loss, theft or failure, use a backup with a distinct lot. Quarantine uncertain numbers. Reconstruct from consecutive physical records and stock under supervision before reuse. A destroyed device may lose unsynced data without an independent record. Platform-caused errors remain ACTV's responsibility.
- Two isolated sellers may unknowingly register the same athlete under different valid folios. Warn on locally known matches. Preserve both sales, flag the collision on sync and have a supervisor verify person, edition, eligibility and payments. Offer transfer of the extra folio subject to ordinary cutoffs. If already locked or handed over, record an incident. No automatic cancellation, merge or voluntary refund. This differs from a replay of one operation and from two captures for one order.

## Money and exceptions

- The organizer sells and invoices. An owner may link both providers. Choose one online provider per race. Allow first activation after physical sales if there are no pending online obligations. Lock the provider once online payments begin. Show the selected provider and freeze seller, connected account, provider, mode, amount, currency, fee basis and accepted terms per order. Keep Stripe and Mercado Pago credentials, validation, reconciliation, refunds and dispute flows independent. Disconnecting must preserve prior obligations. Pause the affected channel and escalate to ACTV when necessary.
- Initial currency MXN. Prioritize Mexican and US debit and credit cards. Launch may proceed with US cards while direct payments from US runners' bank accounts await certification. Bank payments remain in scope. US organizers and US payout accounts are excluded. Do not equate card support or SPEI with US bank debit. Validate seller country, currency, confirmation delays, returns and custody before enabling. Apple Pay, Google Pay and Mercado Pago balance require eligible integrations. Defer OXXO until expiry, stock, late payment and correction handling are approved and tested.
- For new chargeable online registrations ACTV earns MXN 15 per registered participant plus applicable VAT, including packages and shared-base relays. This supersedes per-base pricing in older plans. Three runners on a single relay base earn MXN 45 before VAT, two runners in one bundle earn MXN 30. Count eligible confirmed participants exactly once. Do not infer the unit from a product, order, kit or printed number. Freeze terms per order. Preserve old agreements and avoid recharging on reprint, transfer or retry. The business intends to cover processing and ACTV costs in the runner price. This includes eligible card, wallet and Mercado Pago balance purchases. Reconcile actual processing variance separately. The organizer receives any surplus and bears any shortfall. ACTV never advances funds. Display the permitted final total before authorization. Validate pricing, tax and provider terms before activation. Do not assume approval for a card-specific surcharge. No web commission for counter cash or external terminals.
- Record external terminal through the counter workflow, separately from cash, only with terminal approval. A tablet being offline does not approve a card. Record the actual receiver, transaction reference and shift. Never initiate a second provider charge for external tender. No confirmed registration on an unverified payment, return page, browser state or mere export marker.
- Deduplicate callbacks and payment effects. Verify authoritative provider state against the correct seller, amount, currency and mode. Preserve the valid capture and automatically correct a verified excess duplicate where supported. For a paid expired reservation issue only if compatible stock remains, otherwise correct where supported or escalate to ACTV. Never reassign delegated stock. Preserve unaffected participants during partial corrective refunds.
- No voluntary refunds, subject to applicable obligations. Prefer rescheduling. The organizer bears commercial chargebacks and cancellation responsibility under applicable agreements. Participation stays valid while a dispute is open. Retain the ACTV fee as permitted. ACTV handles payment exceptions and platform errors.
- Separate cashier shift, physical tender, recipient, seller liability and net deposit. Shortages follow the operating party. ACTV settles funds it collects for organizers. A terminal paying the organizer directly creates no second payout. Track bank fees, VAT, advances, authorized expenses, partial and final settlements, cash due, disputes and differences. Preserve closed cuts, append linked corrections, never erase financial history.

## Red Team · RT01–RT05 and A01–A16

Se aprobaron cinco reglas operativas y se incorporaron 16 escenarios de aceptación. Las pruebas siguen pendientes. Las asignaciones de responsables y las respuestas de ensayo son propuestas de trabajo. Los incidentes externos no acreditan fallas actuales de ACTV.

- **RT01 · Referencia antes de cobrar**. Antes de cobrar con terminal externa, conservar en la tablet una referencia durable con edición, vendedor, receptor, importe y turno. Vincularla al comprobante independiente de la terminal. Si el resultado es incierto, recuperar el intento original antes de volver a cobrar. Una reimpresión nunca ejecuta una venta. Casos A03 · A07 · A15.
- **RT02 · Pago incierto al vencer la reserva**. Mantener 45 minutos en web y 15 en caja. Distinguir una reserva abandonada de un cobro sin resolver. Proteger solo la unidad afectada durante una verificación acotada, comparar la hora del proveedor con la de recepción y escalar si sigue incierto. Cuando ya no hay unidad compatible se aplica la corrección prevista. No tomar stock delegado. Casos A01 · A02 · A11.
- **RT03 · Inventario después de una restauración**. Antes de reabrir, cotejar lotes y movimientos posteriores al respaldo con evidencia de custodia independiente de la copia restaurada. Aislar unidades dudosas. Si se desconoce el alcance, pausar esa edición hasta aclararlo. Conciliar contra las referencias originales para evitar duplicados. Casos A04 · A08 · A10.
- **RT04 · Novedades de cronometraje**. Entregar un padrón versionado por edición y distancia. Incorporar altas y correcciones posteriores en un anexo consecutivo con acuse del cronometrista antes de la salida. Sin conexión usar una relación física mínima controlada. Vincular participante, folio, distancia y chip cuando aplique. El cronometraje y los resultados siguen siendo externos. Casos A05 · A06 · A13.
- **RT05 · Vigilancia de la operación**. Vigilar pagos confirmados sin emisión, importe y antigüedad del más antiguo por carrera, organizador, proveedor y modo. Controlar el último acuse de cada equipo, separando datos pendientes conocidos de trabajo offline aún invisible. Detectar la falta de latido del monitor por una vía independiente. Avisar al dueño por SMS y correo fuera de la operación de cobro. Casos A09 · A14 · A16.

### Escenarios de aceptación pendientes para 6B

Usar los casos pertinentes al alcance autorizado. P0 y P1 expresan prioridad de ensayo. Registrar versión, entorno, evidencia depurada y resultado por caso. Mantener los objetivos D02 con los permisos activos, medir la espera por mesa, la cola por carrera y los recorridos sin terminar. No confundir simulación con ejecución en equipos o proveedores.

#### A01 · P0 · El banco confirma cerca del vencimiento

Reserva web de 45 min. El proveedor confirma en el minuto 44. La notificación se procesa en el 51. Otra persona pide el último lugar.

- Respuesta propuesta · Comparar momento del proveedor, vencimiento, recepción y custodia. Retener el último recurso afectado durante una verificación acotada de intentos inciertos. Si ya se reasignó, aplicar la regla de pago tardío sin exceder cupo.
- Para aprobar · Un único derecho por unidad. Todo cargo queda vinculado a folio o caso de corrección con responsable. Medir edad del pago confirmado más antiguo sin emisión.
- Responsable propuesto · Pagos ACTV. Referencia · D10 · D15 · S27.

#### A02 · P0 · El corredor paga y vuelve a empezar

Se corta la conexión al confirmar. Abre Mi ACTV en otro teléfono y hace clic de nuevo. Al mismo tiempo llegan dos avisos.

- Respuesta propuesta · Mostrar intento recuperable y consultar su estado. Separar reenvío de la misma operación, segunda captura y compra legítima para un tercero. No deduplicar por pagador y carrera.
- Para aprobar · Un efecto por cargo válido. Dos compras familiares distintas sobreviven. Todo exceso verificado sigue la corrección prevista.
- Responsable propuesto · Pagos ACTV. Referencia · D04 · S11 · S27.

#### A03 · P0 · La terminal aprueba y la tablet se apaga

El cargo de terminal se completa. Antes de guardar la venta en SQLite, la tablet se apaga. La PT210 no imprime.

- Respuesta propuesta · Crear antes del cobro una referencia durable con importe, carrera y receptor. Guardar el comprobante independiente de la terminal. Al volver, cotejar el intento original antes de repetir o emitir.
- Para aprobar · Una aprobación externa produce un registro o una excepción rastreable. Ninguna reimpresión causa cobro, comisión o folio adicional.
- Responsable propuesto · Responsable de caja. Referencia · D16 · D17 · S18.

#### A04 · P0 · Una tablet con pendientes muere y vuelve después

A tiene 40 unidades, 27 movimientos locales y cero acuses. Se usa B como respaldo. A vuelve cuando ya se hicieron reconstrucciones manuales.

- Respuesta propuesta · B recibe otro lote. Conciliar talones e inventario con la misma referencia de origen. Relacionar cada reconstrucción con el movimiento tardío. Prohibir entregar el conjunto dudoso por simple copia.
- Para aprobar · Los 27 movimientos quedan una sola vez o en revisión individual. Las 13 unidades teóricas no vuelven a venta sin conteo físico y autorización.
- Responsable propuesto · Supervisor de campo. Referencia · D14 · S17–S19.

#### A05 · P0 · QR familiar repartido entre mesas

Cuatro kits de una familia pertenecen a dos mesas sin red. Titular y autorizado llegan a la vez.

- Respuesta propuesta · El QR indica qué mesa custodia cada derecho. Cada puesto cierra únicamente lo suyo. Agrupar familias al distribuir cuando no desequilibre la carga. No duplicar permisos de entrega.
- Para aprobar · Cuatro entregas como máximo y detalle individual. Una mesa aislada jamás muestra como definitivo el estado de otra.
- Responsable propuesto · Coordinación de kits. Referencia · S16 · custodia.

#### A06 · P0 · El corredor está pagado y recibió kit, pero falta en el archivo de salida

Se exporta a las 05:30. Doce altas físicas entre las 05:30 y las 06:20 no llegan al cronometrista. Sale la carrera a las 07:00.

- Respuesta propuesta · Cerrar un padrón inicial por edición y distancia. Entregar un anexo consecutivo de altas y correcciones, con acuse del cronometrista. Sin red usar talón controlado o entrega física de la lista mínima.
- Para aprobar · Doce altas conciliadas o excepciones nominadas antes de salir. Confirmar correspondencia folio, integrante, distancia y chip cuando aplique. Conservar resultado deportivo fuera de ACTV.
- Responsable propuesto · Organizador y cronometrista. Referencia · S21 · D15.

#### A07 · P0 · El mismo cajero trabaja para A y B

A y B tienen un folio 127. Se cambia de carrera, pero la terminal todavía deposita a A. Luego se reimprime el recibo anterior.

- Respuesta propuesta · Mostrar carrera, organizador y receptor al cobrar. Vincular cada terminal a sus receptores aprobados. Verificar comprobante independiente. La reimpresión recupera la venta original.
- Para aprobar · Un cobro de B que llegó a A queda marcado para conciliación. No se crea saldo ficticio ni se reasignan fondos sin doble aprobación.
- Responsable propuesto · Caja y finanzas. Referencia · S09 · S25 · D17.

#### A08 · P0 · Se restaura la base y vuelve a aparecer inventario delegado

La copia recuperada precede a la asignación de un lote. La tablet sin red ya vendió parte de él. El servidor restaurado lo interpreta como libre.

- Respuesta propuesta · Antes de reabrir ventas, cotejar el registro independiente de asignaciones, acuses y proveedores posteriores a la copia. Aislar solo lotes inciertos si se conoce el alcance. De lo contrario detener esa edición.
- Para aprobar · Tras la restauración ninguna unidad tiene dos custodios. Medir recuperación de servicio y conciliación del negocio por separado.
- Responsable propuesto · Dueño técnico y operaciones. Referencia · S29 · custodia.

#### A09 · P0 · El sitio abre pero una carrera no emite folios

Hay ocho carreras. Siete están sanas y otra acumula pagos verificados sin entrega digital. El promedio global se ve normal.

- Respuesta propuesta · Medir confirmación, emisión y edad de pendientes por edición, proveedor y modo. Aviso por SMS y correo al dueño. Verificar por un canal independiente el latido del monitor. En campo mostrar último acuse conocido.
- Para aprobar · Identificar la carrera afectada sin esperar un cambio del promedio. Cronometrar por separado detección, envío, recepción y resolución. Sin señal, activar responsable presencial.
- Responsable propuesto · Dueño técnico. Referencia · S27 · S30.

#### A10 · P0 · Una versión nueva llega mientras persisten ventas de la anterior

Dos tablets vuelven después de siete días con recibos del formato anterior. Alguien recomienda reinstalar la app para resolver un problema.

- Respuesta propuesta · Conservar lectura de formatos pendientes y migración recuperable. No desinstalar ni borrar datos con operaciones sin acuse. Ensayar actualización interrumpida y reversión sobre un conjunto ficticio.
- Para aprobar · Mismos recibos, movimientos, titularidad y secuencias antes y después. Si no puede importar un registro, se preserva íntegro para resolución.
- Responsable propuesto · Dueño técnico. Referencia · D13 · D16 · S19.

#### A11 · P0 · Falla el proveedor de una carrera durante el pico

Stripe tiene respuestas inciertas para A. B vende por Mercado Pago. La caja de A funciona independientemente.

- Respuesta propuesta · Pausar el inicio de nuevos cobros afectados. Mantener consulta y recuperación original. No cambiar cargos entre vendedores ni abrir otra pasarela para un intento incierto. Cuando vuelva, escalonar trabajo acumulado.
- Para aprobar · B y las cajas conservan servicio. Cada cargo de A se rastrea al proveedor original. Medir también el pico posterior al restablecimiento.
- Responsable propuesto · Admin ACTV y pagos. Referencia · S30 · dinero.

#### A12 · P0 · Últimos lugares de paquete y tramo de precio

Un relevo tiene tres integrantes y una base. Quedan dos unidades compatibles. Dos tablets aisladas tienen etapas de precio descargadas.

- Respuesta propuesta · Exigir los tres derechos para el relevo completo. Separar umbrales de precio globales en unidades preasignadas. Contar cuota elegible por persona. No usar el conteo de bases para descontar stock.
- Para aprobar · Sin venta de relevo incompleto ni consumo doble del último descuento. Un relevo web elegible confirmado genera $45 MXN antes del IVA. Caja y terminal externa generan cero cuota web.
- Responsable propuesto · Organizador y finanzas. Referencia · D10–D12.

#### A13 · P1 · La fila no avanza aunque el QR sea rápido

Cuatro mesas de custodia y una de incidencias. Una mesa concentra 154 de 280 retiros. El personal de otra está libre.

- Respuesta propuesta · Preasignar según llegadas previstas y grupos, señalizar antes de formar fila y separar incidencias. Mover personal para preparar kits bajo el mismo custodio, sin duplicar la facultad de cerrar el retiro.
- Para aprobar · Medir espera real por mesa, entrega por minuto y cuántos faltan al disparo. Comparar con el QR local por separado.
- Responsable propuesto · Coordinación de kits. Referencia · D02 · S07.

#### A14 · P1 · Vuelven todas las tablets cuando abre otra carrera

Se recupera la red en A y entran varios días de movimientos. Simultáneamente B abre venta, se generan reportes y se reintentan avisos.

- Respuesta propuesta · Dar prioridad a confirmar pagos. Procesar pendientes por lotes y por carrera, respetar dependencias y diferir fotos y reportes. Conservar el orden lógico por operación.
- Para aprobar · Medir p95 extremo a extremo de B, edad de cola de A y errores. Investigar regresión repetible superior al 5% y todo incumplimiento del objetivo. La cola debe reducirse.
- Responsable propuesto · Ingeniería. Referencia · D01–D03 · D16.

#### A15 · P1 · El turno termina con huecos y correcciones posteriores

Central recibió las operaciones 101 y 103. El cajero ya cambió de turno. La 102 llega al día siguiente y se perdió un acuse.

- Respuesta propuesta · Mostrar faltantes por serie, turno y equipo. Repetir el acuse original. Registrar el movimiento donde ocurrió y enlazar correcciones. Congelar solo el saldo en duda.
- Para aprobar · Sin doble conteo de 103. La 102 pertenece al turno original. El reporte financiero definitivo exige resolución de los huecos.
- Responsable propuesto · Supervisor y finanzas. Referencia · D14–D17 · S25.

#### A16 · P1 · El dueño está incomunicado y una tablet pierde autorización

La mañana de la carrera se reporta una tablet perdida. El dueño no contesta y el equipo no tiene señal.

- Respuesta propuesta · El administrador operativo autorizado pausa el ámbito afectado, avisa al custodio y activa el respaldo con otro lote. La recepción de pendientes no rehabilita usuarios. La recuperación técnica sigue reservada al dueño.
- Para aprobar · Se aísla la operación afectada sin compartir credenciales. Registrar quién decidió, qué lote sigue en duda y cuánto duró. No prometer revocación instantánea a equipos aislados.
- Responsable propuesto · Admin ACTV y supervisor. Referencia · S01 · S17 · S18 · S30.

## Future acceptance scenarios

Select cases affected by the change. Distinguish synthetic, provider sandbox, hardware and live evidence. Historical data and green CI cannot certify payment accounts or disconnected devices.

- Compare earned, collected and settled fees per eligible participant with the frozen tariff and confirmed provider records. Report unexplained differences and distinguish VAT and processing cost from ACTV revenue. Never change price silently or charge a surplus to compensate for reconciliation gaps.
- Same operation uploaded twice yields one sale. Two captures for one order yield one registration and a verified correction. Two distinct sales for one athlete generate a review and possible transfer.
- A cash desk collects MXN 500 for A and records a MXN 350 external terminal payment deposited directly to B. Gross sales 850, cash 500, ACTV owes A 500 before authorized adjustments, no second payout to B.
- During a disconnected kit day, keep selling later races. A backup cannot reissue pending stock. An offline scan at another desk cannot consume the same kit. Restart after the local commit and before printing, then replay across shifts.
- With two organizers and overlapping races, prove tenant isolation, acceptance revocation, partial family pickup, last compatible unit, late payment, lost response and payment account separation. Both providers require hosted sandbox evidence using the right distinct sellers. Exercise actual hardware separately. Preserve the existing release gates.
- Make confirmed folios recoverable through the buyer profile, appropriate email and scoped order search. Track capacity, registrations, sales, folios, kits and cashier activity per edition. Expose recorded time and pending sync separately. Do not promise live global totals when stations are disconnected.
- Keep unrelated merchandise checkout, quotes, editorial content and external timing history separate. Keep attendance private. Cutover requires zero open races and no active-race handoff. Reconcile all pending obligations and preserve original IDs before switching writers.
