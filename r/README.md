# caqdas: núcleo R

Paquete R del CAQDAS abierto. Guarda cada proyecto en un archivo SQLite con el esquema v0 (`inst/migraciones/001-esquema-inicial.sql`), y atiende a la extensión de Positron con el contrato de `../contract/`. El nombre `caqdas` y el prefijo `qda_` son provisionales.

## Uso desde R

```r
library(caqdas)
qda_open("estudio.qda", user = "Javier")
segmentos <- qda_segments()
```

Para probar sin datos propios, `qda_example("referencia.qda")` crea el proyecto sintético de `referencia/` (5 fuentes, 13 códigos, 26 codificaciones).

| Función | Qué hace | Método del contrato |
| --- | --- | --- |
| `qda_create()`, `qda_open()`, `qda_close()`, `qda_project()` | Crear, abrir (migra o abre en solo lectura) y cerrar | `project.create`, `project.open` |
| `qda_changes()` | Fuentes, códigos y memos afectados desde una revisión | `project.changes` |
| `qda_import_text()`, `qda_sources()`, `qda_source()` | Importar texto y leer fuentes | `source.import`, `source.list`, `source.get` |
| `qda_codes()`, `qda_code_add()`, `qda_code_update()`, `qda_code_move()`, `qda_code_merge()`, `qda_code_delete()` | Libro de códigos | `code.*` |
| `qda_coding_add()`, `qda_coding_remove()`, `qda_selection_update()` | Codificar tramos | `coding.*`, `selection.update` |
| `qda_segments()` | Tabla de segmentos | `segments.query` |
| `qda_notes()`, `qda_note_save()`, `qda_note_delete()` | Memos | `note.*` |
| `qda_search()` | Búsqueda literal | `search.text` |
| `qda_sync()` | Deja `segmentos` al día en la sesión, sin imprimir | (la llama la extensión en la consola) |
| `qda_export_text()`, `qda_restore_text()` | Exportar a texto plano para git y reconstruir | |
| `qda_serve()` | Servidor JSON-RPC local para la extensión | los 20 métodos |
| `qda_record_responses()` | Regenera `contract/recorded/` | |

## Reglas que fija el núcleo

- Posiciones en puntos de código Unicode sobre el texto canónico (UTF-8, LF, sin BOM), inicio 0, final exclusivo.
- Cada escritura es una transacción: sube la revisión en uno, anota usuario y fecha y deja filas en `change_log`. Registrar un codificador nuevo al abrir no cuenta como escritura.
- `code.delete` con subcódigos vigentes da `E_CONFLICT`. Borrar un código borra sus codificaciones y los tramos que quedan sin codificaciones ni memos.
- `code.merge` cuelga los subcódigos del destino y borra la codificación repetida cuando un tramo ya tenía ambos códigos del mismo codificador; `moved` cuenta solo las trasladadas.
- `coding.add` repetido (mismo tramo, código y codificador) da `E_CONFLICT` con `details.coding_guid`; con `guid` propuesto ya existente e igual, devuelve lo existente sin escribir.
- `project.changes` da `full_reload: true` solo si `since` es mayor que la revisión actual.
- `segments.query` filtra por código exacto (sin subcódigos); `users` acepta GUID o nombre; `text` no distingue mayúsculas.
- Parámetros que no cumplen el esquema del contrato dan `E_VALIDATION` (-32003) con `details.errors`.

## Servidor

La extensión lo lanza con `QDA_TOKEN` (16 caracteres o más) en el entorno:

```sh
Rscript -e "caqdas::qda_serve()"
```

Escucha solo en `127.0.0.1`, en un puerto libre al azar, y escribe una línea en la salida estándar al quedar listo:

```json
{"event":"qda-ready","port":53124,"protocol":"0.1.0","pid":4242,"package_version":"0.0.0.9000"}
```

Atiende `POST /rpc` con `Authorization: Bearer <QDA_TOKEN>` y exige la cabecera `Host` local. Responde 401 sin clave, 403 con otro `Host`, 404 fuera de `/rpc`, 405 si no es POST y 202 sin cuerpo para notificaciones (no 204: httpuv 1.6 rompe la conexión reutilizada después de un 204). Admite lotes y `rpc.discover`, que devuelve el documento OpenRPC.

## Pruebas

```sh
R CMD INSTALL r
Rscript -e 'testthat::test_local("r")'   # incluye las pruebas contra ../contract y ../referencia
R CMD check --no-manual caqdas_*.tar.gz  # NOT_CRAN=true para incluir la prueba del servidor HTTP
```

Si cambia algo que afecta las respuestas, regenerar las grabaciones desde la raíz del repositorio con `Rscript -e 'caqdas::qda_record_responses("contract/recorded")'`; una prueba falla si quedan desactualizadas.
