> Archivo de exploración anterior. Los trabajos de tienda, cronometraje externo y migración descritos aquí quedaron fuera de la entrega el 21 de noviembre de 2026. Requieren cotización y aprobación adicionales. Véase [alcance vigente](project-scope.md).

# Cuentas y pedidos de WooCommerce

La red WordPress tiene una sola base de datos, usuarios compartidos y pedidos de WooCommerce por sitio. El inventario anterior de solo lectura contó 905 pedidos en HPOS. `actv.mx` registró cero en esa captura. El catálogo público responde, pero los listados de clientes y pedidos de `/wp-json/wc/v3/` devuelven HTTP 401 sin una sesión autorizada. [Usuarios de WordPress Multisite](https://developer.wordpress.org/advanced-administration/multisite/administration/) · [HPOS](https://woocommerce.com/document/high-performance-order-storage/) · [Autenticación de WooCommerce](https://developer.woocommerce.com/docs/apis/rest-api/authentication/)

| Tienda | Pedidos en la captura |
| --- | ---: |
| `actv.mx` | 0 |
| `corriendoporunasonrisa.actv.mx` | 151 |
| `faconsa.actv.mx` | 7 |
| `gacelasreynosa.actv.mx` | 402 |
| `imparables.actv.mx` | 300 |
| `corazonesazules.actv.mx` | 45 |
| Total | 905 |

## Acceso actual

`/tienda/cuenta` lleva al historial y a la recuperación de contraseña existentes mediante las rutas `/ajustes/orders` y `/ajustes/lost-password`. WooCommerce autentica al comprador y comprueba a quién pertenece cada pedido. Mi ACTV sigue mostrando las inscripciones que el corredor puede consultar con su correo confirmado. No se ha importado ningún pedido ni cuenta de WooCommerce. [WooCommerce Mi cuenta](https://woocommerce.com/document/configuring-woocommerce-settings/advanced/)

## Ensayo con copia privada

1. Identificar en hPanel la instalación WordPress Multisite y la base común. Registrar fecha, host y conteos de la captura de solo lectura por tienda y por estado. Separar pedidos, devoluciones y pedidos de invitado, y conservar las referencias de pago junto con las del proveedor. Los conteos sirven para reconciliar la copia. El estado de WooCommerce por sí solo no confirma una liquidación. [Gestión de pedidos](https://woocommerce.com/document/managing-orders/)
2. Preparar un destino privado independiente con su propia base MySQL/MariaDB y su propio sistema de archivos. Hostinger documenta que su herramienta de staging no admite Multisite, así que la copia se prepara de forma manual. Descargar el respaldo autorizado de la base de toda la red y de `wp-content`. Conservar versiones de núcleo, temas, plugins, archivos de configuración y mapeos de dominio. Tratar la copia como datos privados. [Staging de Hostinger](https://www.hostinger.com/support/5720286-how-to-create-a-wordpress-staging-environment-in-hostinger/) · [Respaldo de WooCommerce](https://woocommerce.com/document/backup-wordpress-content/)
3. Antes del primer arranque de WordPress, bloquear conexiones salientes de la copia a los procesadores, correos reales, webhooks y Apps Script. Deshabilitar cron y tareas de Action Scheduler hasta revisar sus destinos. Restaurar y cambiar dominios con herramientas que conserven los valores serializados. Revisar los mapeos Multisite y URLs canónicas de cada tienda. Usar cuentas sintéticas, buzón de pruebas y llaves sandbox de cada procesador. [Migración de WordPress Multisite](https://developer.wordpress.org/advanced-administration/upgrade/migrating/) · [WP-CLI search-replace](https://developer.wordpress.org/cli/commands/search-replace/)
4. Verificar los conteos por sitio y estado, la relación entre cuenta y pedido, los artículos y variaciones, devoluciones, direcciones, envíos, impuestos, cupones y notas. HPOS es la fuente de los pedidos en el inventario observado. Una exportación de entradas de WordPress o del catálogo no incluye el historial completo. Mantener los identificadores y las pertenencias por sitio. [Almacenamiento de pedidos HPOS](https://developer.woocommerce.com/docs/features/orders/high-performance-order-storage/)
5. En la copia, entrar con dos cuentas de prueba y comprobar que cada una solo ve sus pedidos. Probar recuperación de contraseña, compra como invitado, enlaces de confirmación y seguimiento, pedido pendiente, reembolso, correo y registro histórico. Los pedidos de invitado se recuperan mediante el mecanismo de WooCommerce con clave de pedido y correo de facturación. El correo de pedido por sí solo no vincula los historiales de dos sistemas. [Endpoints de WooCommerce](https://developer.woocommerce.com/docs/best-practices/urls-and-routing/woocommerce-endpoints/) · [Consulta de pedidos de invitados](https://developer.woocommerce.com/docs/apis/store-api/resources-endpoints/order)

## Al cambiar el dominio

Usar una sola base WooCommerce como fuente de pedidos y cuentas. Si el nuevo sitio sirve el dominio principal, enrutar los endpoints de cuenta, pago, confirmación y seguimiento al WooCommerce autorizado con su sesión intacta. Configurar `ACTV_LEGACY_WORDPRESS_ORIGIN` con el origen HTTPS que atiende WordPress. Confirmar las URL y cookies con el dominio final antes de activar tráfico. No publicar la copia del ensayo sobre una base que recibió pedidos después del respaldo.

Para una futura pantalla de pedidos dentro de ACTV, la consulta debe ejecutarse en un backend autorizado y filtrar por la identidad WooCommerce y tienda comprobadas. Usar una vinculación que autentique al usuario de WordPress y al de ACTV antes de unirlos. Mantener el acceso de invitados por su clave original y aplicar `Cache-Control: private, no-store` a todas las respuestas con historial, credenciales, claves o datos del comprador. Ninguna contraseña de WordPress tiene que pasar por Next.js para este plan. [Store API de WooCommerce](https://developer.woocommerce.com/docs/apis/store-api/) · [WooCommerce REST API](https://developer.woocommerce.com/docs/apis/rest-api/authentication/)
