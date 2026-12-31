> Archivo de exploración anterior. Los trabajos de tienda, cronometraje externo y migración descritos aquí quedaron fuera de la entrega el 21 de noviembre de 2026. Requieren cotización y aprobación adicionales. Véase [alcance vigente](project-scope.md).

# Resultados de Mi Tiempo Chip en Mi ACTV

## Fuente verificada

`EvId=76&Opt=2` abre la **2.ª Carrera 5K UAMVH «Yo Soy Correcaminos»**, del **1 de noviembre de 2026**, en Valle Hermoso, Tamaulipas. El portal de Mi Tiempo Chip publica esa ficha y enlaza los resultados de 5K. `EvId` y `Opt` identifican la vista consultada. El significado de `Opt` para otras distancias o clasificaciones debe confirmarse con el proveedor. [Ficha de Mi Tiempo Chip](https://www.mitiempochip.com/index.php?view=article&id=69:villafreinet-5k-17-octubre-2032&catid=2) · [Resultados publicados](http://resultados.mitiempochip.com/?EvId=76&Opt=2)

| Columnas publicadas | Uso en ACTV |
| --- | --- |
| `Bib` | Dorsal de cronometraje. Conservar como texto para preservar ceros y sufijos y verificar su equivalencia con el folio ACTV. |
| `Chip Time`, `Gun Time` | Tiempo neto desde el cruce de salida y tiempo desde la salida oficial. La vista usa `HH:MM:SS.mmm`. Guardar ambos como duraciones y confirmar que el archivo conserva la misma precisión. |
| `Gral`, `Cat Place`, `Gndr Place` | Posiciones general, por categoría y por rama, tal como las publica cronometraje. |
| `Category`, `Gender`, `Club` | Categoría, rama y club informados por el organizador. Importar únicamente lo que usa la vista del corredor. |
| `First Name`, `Last Name` | Datos del listado público. Para sincronizar hace falta una relación con la inscripción o con un padrón autorizado. |

La página pública usa una tabla paginada con búsquedas por dorsal, apellido y categoría. En la vista revisada no aparecen descarga CSV o Excel ni API documentada. El sitio de Mi Tiempo Chip funciona por HTTPS, pero en la prueba el servidor de resultados respondió por HTTP y rechazó la conexión TLS. No se exportaron ni guardaron filas de participantes durante la revisión. [Portal de Mi Tiempo Chip](https://www.mitiempochip.com/)

## Entrada y vinculación

1. Para el primer evento, pedir a Mi Tiempo Chip o al organizador el CSV oficial por un canal privado HTTPS. Solicitar la edición, la prueba o distancia, la revisión del archivo, si es provisional o final, el identificador del participante o resultado, el dorsal, los tiempos, las posiciones y los estados de salida. Si el proveedor ofrece API, mantener el mismo contrato, revisar su autenticación e identificar cómo comunica correcciones. El contacto público comprobado es el de la UAM Valle Hermoso, que puede canalizar con quien cronometró la carrera. [Contacto institucional](https://uamvallehermoso.uat.edu.mx/contacto)
2. Asociar `(proveedor, evento externo, prueba externa)` a un evento de ACTV mediante una asignación revisada. Antes de la carrera, compartir el mínimo del padrón mediante un canal autorizado con un `registration_id` opaco o acordar una tabla de equivalencias `dorsal de cronometraje → inscripción ACTV`. En el archivo público de 2026, la equivalencia tiene que venir del padrón oficial. Un dorsal puede repetirse entre distancias, ediciones y proveedores. Un nombre coincidente o un folio numéricamente igual no basta para asignar un resultado.
3. Importar primero a un área privada de revisión. Validar el alcance de la carrera, los duplicados, los dorsales, los tiempos, las clasificaciones y el estado (`finalizado`, `DNS`, `DNF`, `DSQ` o sin marca, según el contrato). Repetir el mismo archivo sin duplicar resultados usando proveedor, edición, prueba y un identificador estable de resultado. Si el proveedor carece de ID estable, usar dorsal normalizado dentro de la prueba solo tras confirmar que identifica un único resultado. Conservar la revisión vigente al recibir una más antigua. Revisión humana para coincidencias ambiguas, reasignaciones de dorsales y correcciones.
4. Mostrar el tiempo en Mi ACTV solo cuando el resultado se vincula con una inscripción que el usuario puede consultar. Un resultado, una asistencia, una inscripción y un pago tienen estados propios. Los resultados importados no emiten folios ni ajustan cobros o comisiones. Las fichas públicas de logros siguen siendo voluntarias. Un participante sin inscripción ACTV conserva acceso a su ficha pública del proveedor y puede solicitar una revisión con el organizador. Su nombre y dorsal publicados no prueban titularidad.

## Aceptación del piloto

- Un lote sintético prueba dos personas con el mismo nombre, el mismo dorsal en dos pruebas, un dorsal reasignado, archivo duplicado, corrección de tiempo y un participante sin inscripción ACTV.
- Una exportación autorizada de la carrera se revisa en staging, con conteos de resultados por prueba y estado, coincidencias únicas y casos pendientes. El organizador compara las marcas neta y oficial con su publicación antes de aceptar el lote.
- Dos usuarios de prueba verifican que sus paneles muestran resultados propios y que una corrección se refleja sin duplicar logros o modificar el estado del pago. Evitar incluir nombres o registros personales en diagnósticos y conservar solo los campos que exija la integración.

## Validación local del archivo

El validador toma dos CSV UTF-8, de hasta 16 MiB cada uno, y genera un reporte de revisión sin conectarse a internet ni a Supabase. El formato es de ACTV. Al recibir una muestra oficial, adaptar su exportación a estas columnas antes de validarla. El archivo de resultados contiene una sola fila por dorsal e identificador de resultado dentro de cada prueba. Una versión corregida se envía como un lote nuevo con una revisión mayor.

**Resultados**

```csv
provider,event_id,race_id,result_id,bib,revision,status,chip_time,gun_time,overall_place,category_place,gender_place
fixture,76,5k,r-01,001,1,finished,00:19:12.345,00:19:15.000,1,1,1
```

**Padrón de equivalencias**

```csv
provider,event_id,race_id,bib,registration_id
fixture,76,5k,001,00000000-0000-4000-8000-000000000001
```

Los nombres de columnas son exactos y el orden puede variar. Usar identificadores opacos y conservar `bib` como texto. `001` y `1` son distintos. `revision` y las posiciones, cuando existan, son enteros positivos. `status` admite `finished`, `dns`, `dnf`, `dsq` y `no_time`. Para `finished` se exige al menos un tiempo positivo. Se aceptan `HH:MM:SS.mmm` y `HH:MM:SS`, con horas de `00` a `99`. Las duraciones se convierten a milisegundos.

```sh
node scripts/actv-timing-dry-run.mjs resultados.csv padron.csv --output revision.json
node --test tests/timing-dry-run.test.mjs
```

El JSON incluye `schema_version`, los SHA-256 de ambos archivos, los conteos, `matched` con IDs, tiempos, estados y posiciones, y `review` con archivo, número de registro CSV y códigos. Los dorsales desconocidos, resultados duplicados y equivalencias ambiguas quedan en `review`. Código `0` indica resultado limpio, `2` indica que el reporte contiene incidencias y `1` indica que alguna entrada no se pudo procesar. Omitir `--output` para imprimir el JSON. La opción `--output` exige un archivo nuevo. Guardar el JSON en un espacio privado porque vincula dorsales con UUID internos.

## Publicación y perfil

En **Organizadores**, un miembro con acceso a la carrera descarga la plantilla, carga el CSV, comprueba las coincidencias y publica el lote. La carga admite hasta 2,000 filas y exige que cada fila coincida con un folio elegible de esa carrera. Si el resultado aún no tiene cuenta vinculada, queda privado. En **Inscritos**, el organizador genera un código individual de siete días y se lo entrega al participante. El corredor confirma su correo y canjea el código una sola vez en **Mi ACTV → Resultados oficiales**. El comprador de varios folios conserva acceso a su compra.

El rol de servicio también puede cargar una edición mediante `actv_publish_timing_batch(p_event_id, p_rows)` con un padrón que ya incluye `runner_user_id`. Si coincide con una marca del organizador, la carga autorizada del servicio prevalece y conserva la cuenta vinculada.

La publicación conserva la asignación revisada, aplica solo correcciones de revisión mayor y deja intacto un lote ya cargado. Cambiar el dorsal o la cuenta titular requiere revisar y corregir la asignación antes de publicar. Se comprobó en Supabase local con inscripciones sintéticas que una corrección actualiza una sola marca y que otra cuenta no puede consultarla. La primera publicación real sigue pendiente del archivo oficial, el padrón y el visto bueno del organizador.
