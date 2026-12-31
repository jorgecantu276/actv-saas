# Acceso a la plataforma ACTV

Supabase Auth identifica a la persona. La tabla de personal activa y sus asignaciones en `actv_payments.staff_events` autorizan la operación del PDV. `perfiles.rol` refleja el estado de la cuenta. El alta pública crea el perfil con «Sin acceso» al personal.

| Cuenta | Acceso |
| --- | --- |
| Visitante | Catálogo, agenda y carreras públicas, fichas publicadas y sus flyers. Inscripción pública y consulta de una compra mediante las credenciales de recuperación correspondientes. |
| Corredor | Perfil propio y compras o inscripciones vinculadas según las comprobaciones de identidad del portal Mi ACTV. |
| Organizador | Carreras de su organización mediante la membresía, incluyendo la configuración de sus carreras. Decisión de ACTV del 18 de diciembre de 2026: el padrón de cada carrera propia muestra nombre, folio, paquete, talla y asistencia. La membresía no otorga acceso a los contactos, datos de identidad adicionales, evidencia de entrega, detalles financieros ni historial privado de correcciones de los participantes. Las acciones de asistencia permanecen bajo su autoridad de carrera. Las cuentas con una asignación explícita de personal tienen la autoridad independiente que les corresponde. |
| Cajero | Caja, folios, asistencia y entrega de kits en carreras asignadas. Padrón y clubes compartidos únicamente con una asignación vigente. |
| Moderador | Las mismas operaciones asignadas más edición de logística (sede, salida y entrega), con auditoría. Precio, publicación, proveedor, reembolso y gestión de usuarios requieren otra autoridad. |
| PDV ACTV | Cajero con alcance de todas las carreras y directorios compartidos. |
| Administrador | Operación general, gestión de personal en **Usuarios y asignaciones**, conciliación, clientes, servicios y cotizaciones. Puede editar, publicar y vincular al PDV fichas del calendario y gestionar sus flyers. |

Las RPC de operaciones usan `actv_operations_context`, la asignación activa y la membresía del organizador. El padrón de corredores y el historial de compras tienen fronteras distintas. Administración ve el padrón completo. PDV global ve fichas resumidas y el personal asignado solo ve atletas inscritos en sus carreras o sin inscripción. La ficha resumida muestra nombre, club, talla y las últimas cuatro cifras del teléfono. La consulta de inscripciones y los datos de operación se limitan a las carreras autorizadas. La eliminación de clubes queda reservada a administradores. La asignación perdida o revocada se comprueba de nuevo por petición. Las compras del corredor se resuelven mediante RPC con control de titularidad o pruebas de recuperación.

Las tablas públicas heredadas tienen privilegios explícitos y RLS. El esquema privado `actv_payments` incluye pagos, webhooks, turnos, membresías, evidencia, reembolsos y auditorías. Las tablas de ese esquema tienen RLS y las cuentas del navegador entran por las RPC públicas autorizadas. Las Edge Functions de pago, conexión, conciliación y evidencias operan con los controles existentes de sesión, credenciales de proveedor o identidad de servicio según la entrada. La entrega de kits escribe mediante el flujo de reserva y confirmación de evidencias.

Storage mantiene privados los buckets `calendar-flyers` y `evidencias_kits`. Los visitantes pueden obtener URLs firmadas de flyers vinculados a fichas publicadas. El acceso a evidencias de kit requiere autoridad de personal sobre la carrera.

El contrato `tests/staging/platform-access.sql` se ejecuta con el esquema de referencia en `npm run test:staging:full`. Comprueba permisos directos, autorización en RPC y políticas de Storage con cuentas y carreras sintéticas. Los contratos de pagos, portal, conciliación, caja y entrega de kits cubren sus respectivos flujos.

## Decisión de acceso del organizador

El 18 de diciembre ACTV eligió el alcance mínimo de datos por participante: nombre, folio, paquete, talla y asistencia, exclusivamente en carreras de su organización. La proyección debe aplicarse en las RPC y permisos del servidor, además de los controles visibles. El candidato de acceso se califica con cuentas sintéticas propias, ajenas, revocadas y de personal asignado. La decisión operativa no cierra por sí sola los restantes requisitos de privacidad y aceptación de lanzamiento.

## Cierre de permisos residuales del candidato

Las migraciones 159 y 160 protegen las secuencias heredadas y la configuración de los buckets privados. El folio de cotización se conserva mediante su secuencia original y un valor por defecto autorizado para administración. Las escrituras de carreras pasan por las RPC de configuración y ciclo de vida, las altas de atletas registran al actor autenticado y las correcciones se limitan a las columnas utilizadas por el padrón. La eliminación de un perfil de atleta requiere administración y conserva las restricciones de referencias históricas. El alta propia admite corrección directa hasta la primera inscripción. Las demás correcciones de identidad requieren administración.

Los contratos `legacy-access-acl.sql` y `scoped-operational-writes.sql` comprueban las denegaciones y las operaciones permitidas en SQL. La contención temporal del PDV anterior es una alternativa independiente, descrita en [contención del sistema legado](legacy-interim-containment.md), con una cohorte de personal revisada y las acciones privilegiadas antiguas suspendidas. La calificación hospedada de cada frontera y la autorización para producción permanecen pendientes.


## Permisos del candidato 164–167

El 18 de diciembre ACTV aprobó la baja de clubes solo por administradores, el moderador como responsable operativo y logístico de carrera asignada y el acceso a los directorios compartidos condicionado a una asignación vigente para cajeros y moderadores no globales. La matriz de SQL usa cuentas sintéticas de visitante/corredor, organizador, personal asignado y sin asignar, PDV global, revocado y administrador. Verifica también la edición limitada de logística, el rechazo a modificaciones de configuración general y la revocación de la última asignación en la misma sesión.

La bandeja de solicitudes de cotización (164) es de administración. El archivo reversible requiere motivo y el servidor impide convertir una solicitud archivada. La consulta de evidencia de kits (165) distingue una referencia histórica, ausente, ambigua o confirmada, dentro de la carrera autorizada. Las migraciones 166 y 167 implementan las decisiones de clubes y asignaciones.

En esta rama las exportaciones operativas masivas requieren administración y se auditan. La baja de un operador se valida al volver a consultar. La revocación no retira copias descargadas. Cada cierre de evento requiere revisar las asignaciones y retirar al personal temporal.

## Protección de datos en la revisión 168–172

La política de privacidad global se prepara, publica o retira mediante administración, con revisión esperada, bitácora inmutable y referencia del documento aprobado. La lectura pública solo devuelve el aviso publicado y su contacto ARCO. La configuración de borrador y la publicación son acciones distintas. Un aviso aplicable de la carrera prevalece en la inscripción, y el aviso global publicado funciona como base para carreras reales. La aceptación conserva versión, texto y origen; una nueva venta real exige publicación global vigente. Las obligaciones existentes y su recuperación siguen su autorización original.

El sistema vincula órdenes y participantes de forma independiente. Un comprador puede recuperar la orden que pagó. El correo destinado a una invitación creada por otra persona se limita al creador autorizado, destinatario verificado y personal de la carrera con autoridad. La revocación de una invitación pendiente ajena requiere autoridad de personal; la identidad ya vinculada se conserva según el contrato existente. Envío individual de folio y envío del recibo grupal requieren identificación y confirmación explícita del destinatario antes de abrir WhatsApp.

El administrador puede consultar un resumen histórico de importes nominales de registros sin elemento de orden, incluidas cifras de valores no interpretables y falta de operador. La autorización se verifica en servidor y la respuesta carece de identificadores personales. El seguimiento comercial de cotizaciones se registra por administrador con revisión, actor, motivo e idempotencia, conservando los importes y el expediente de la propuesta.

La publicación de la política requiere datos reales del documento aprobado. Las pruebas de permisos y los controles de código son evidencia técnica. La base jurídica de cada campo, representación de menores, conservación y facultades de exportación, emisión fiscal, contratos de proveedores y obligaciones específicas por relación comercial requieren calificación de ACTV.

## Captura pública por proyecto (173)

La base exige un aviso publicado antes de insertar una nueva identidad en `auth.users` o una solicitud de cotización. La misma protección cubre registro directo, OTP que crea cuenta y altas mediante administrador. Las altas de personal nuevas también requieren aviso vigente; el inicio de sesión, recuperación y revocación de usuarios existentes continúan. Una solicitud de cotización previamente aceptada conserva su reintento exacto. El permiso de captura es inmune a metadatos enviados por el usuario.

El valor predeterminado es exigir el aviso. Únicamente el operador de una base sintética aislada y verificada puede activar su excepción de pruebas con `update actv_payments.public_capture_configuration set sandbox_enabled=true where singleton;`. La excepción no habilita ventas reales y debe permanecer desactivada en producción. El controlador de entrega de staging puede inscribir exclusivamente el proyecto sintético previamente validado con ventas pausadas y registra su comprobación; ninguna ruta de producción aplica esta inscripción. El servidor web compara esta configuración con su modo; una divergencia impide capturar. La suscripción a novedades de una instalación sintética valida los campos, muestra el resultado simulado y evita enviar datos al WordPress retenido. El servicio real mantiene la comunicación con el formulario original cuando la política está publicada. El WordPress externo conserva sus propias responsabilidades y configuración de privacidad; esta migración no modifica su operación.
