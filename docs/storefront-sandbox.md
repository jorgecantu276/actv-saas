> Archivo de exploración anterior. Los trabajos de tienda, cronometraje externo y migración descritos aquí quedaron fuera de la entrega el 21 de noviembre de 2026. Requieren cotización y aprobación adicionales. Véase [alcance vigente](project-scope.md).

# Compra de prueba en la tienda ACTV

La tienda obtiene las fotos, variantes y precios públicos de WooCommerce. El carrito reside en el navegador. Antes de iniciar el pago, el servidor valida las variantes, cantidades y precios vigentes directamente con WooCommerce. La confirmación consulta Stripe y requiere la cookie del navegador que inició esa compra. Pagar una playera no crea una inscripción ni una comisión de folio.

## Inicio local

En el checkout de ACTV, instala dependencias con `npm ci`. Configura las variables públicas de Supabase local que usa el sitio, incluyendo `NEXT_PUBLIC_SUPABASE_URL` y `NEXT_PUBLIC_SUPABASE_ANON_KEY`. Ejecuta:

```powershell
powershell -NoProfile -File scripts/start-store-sandbox.ps1
```

Se piden la clave secreta `sk_test_` y la pública `pk_test_` del mismo sandbox. La clave secreta se escribe en entrada oculta y se usa solo en el proceso local. El servidor limita esta modalidad a la URL local configurada. En el [panel de claves de Stripe](https://dashboard.stripe.com/test/apikeys), comprueba que estás en el entorno de prueba de ACTV.

1. Abre `http://127.0.0.1:41332/tienda`. Selecciona el corte y la talla de Neon Flow, agrega una unidad y elige **Ir a pagar**.
2. Revisa el total y la recogida gratuita. Usa un correo ficticio y una [tarjeta de prueba oficial de Stripe](https://docs.stripe.com/testing#cards).
3. Al volver a ACTV, comprueba que la confirmación solo aparece cuando Stripe indica `complete` y `paid`. Comprueba el mismo importe y un único pago de esa sesión en el sandbox.
4. Comprueba una tarjeta rechazada y vuelve a intentar desde la misma sesión. Revisa que el historial legado siga accesible desde **Mis pedidos**.

En esta modalidad la confirmación se conserva en Stripe. Falta registrar nuevos pedidos en el sistema operativo de la tienda y validar el flujo de inventario, impuestos, cupones, envío y correos. Las cuentas y compras anteriores siguen en WooCommerce. [Plan de conservación de cuentas](woo-account-preservation.md)
