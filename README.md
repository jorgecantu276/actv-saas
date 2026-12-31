# ACTV

[Plan de implementación](docs/implementation-plan.md) · [Estado y decisiones](docs/implementation-readiness.json) · [Alcance vigente](docs/project-scope.md)

Sustitución total del sistema de carreras y punto de venta: una aplicación Next.js en Hostinger y un núcleo operativo Supabase. Conserva las cuentas operativas, IDs y folios existentes. La tienda de mercancía permanece sin cambios; los nuevos módulos de tienda, resultados externos y migración histórica quedan fuera del alcance vigente.

El plan define el orden de trabajo y las condiciones del cambio. El archivo de estado concentra responsables, decisiones pendientes, defectos y aceptación; los informes históricos son evidencia de apoyo. La investigación sigue abierta y la sustitución todavía no está calificada para producción. Una compilación o prueba local aprobada no equivale a aceptación del sistema completo.

Los comandos actuales están en package.json: desarrollo, compilación, lint y pruebas de pagos. Usa configuraciones y bases desechables de desarrollo/prueba; las suites de base pueden modificar su destino. La configuración necesaria, los destinos y las versiones deben verificarse antes de ejecutar pruebas. No copies credenciales de producción al entorno de pruebas ni a los informes.

`npm run verify` y la comprobación de evidencias de despliegue son entregables de W1; todavía no son comandos/controles implementados. W2–W5 incorporan sus contratos y W6 exige las pruebas completas del candidato, incluidas las del esquema real, permisos, pagos, dispositivos, alertas y recuperación.

Los documentos de pagos y salida a operación son referencias técnicas. La salida requiere una versión compatible de aplicación, esquema, funciones y configuración, y el cambio coordinado del plan. Los informes anteriores de piloto y las propuestas del panel compartido de mantenimiento no sustituyen estas condiciones.
