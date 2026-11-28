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
| `qda_serve()` | Servidor JSON-RPC local para la extensión | los métodos implementados del contrato |
| `qda_record_responses()` | Regenera `contract/recorded/` | |
| `qda_import_text(paths, format, case_guid)` | Importa txt, md, docx, odt, rtf, html, pdf, srt y vtt | `source.import` |
| `qda_import_preview()` | Vista previa de la conversión, sin escribir | `source.importPreview` |
| `qda_table_preview()`, `qda_import_table()` | Planillas CSV y Excel: filas a casos, columnas a fuentes y variables | `table.preview`, `table.import` |
| `qda_codebook_import()`, `qda_codebook_export()` | Libro de códigos REFI-QDA (`.qdc`) | `codebook.importQdc`, `codebook.exportQdc` |

## Importación (contrato 0.2, etapa A)

- Word, ODT, RTF y HTML pasan por Pandoc. El núcleo lo busca en `options(caqdas.pandoc)`, `QDA_PANDOC`, `RSTUDIO_PANDOC`, el `PATH` y el Quarto que trae Positron (`<Positron>/resources/app/quarto/bin/tools/`), o el de `QUARTO_PATH`. PDF usa `pdftools`; Excel, `readxl`; `.qdc`, `xml2` (los tres en Suggests).
- Si falta una dependencia, la respuesta es `E_MISSING_DEPENDENCY` (-32012) con `details.dependency`, `details.needed_for` y `details.install`, y no se importa ningún archivo del lote.
- Un archivo de formato desconocido o ilegible queda en `skipped` con su motivo en `source.import`, y da `E_UNSUPPORTED_FORMAT` (-32010) en `source.importPreview`. Un PDF sin capa de texto (escaneo) da `E_EMPTY_IMPORT` (-32011) en la vista previa y queda omitido en la importación.
- Subtítulos: una intervención por párrafo, `<v Nombre>` de VTT queda como «Nombre: texto», y las marcas de tiempo se descartan hasta la etapa B (`sync_point`).
- Planillas: CSV con coma, punto y coma o tabulador, en UTF-8 o Windows-1252. Las filas sin identificador o con identificador repetido quedan en `skipped_rows`. Un valor que no cabe en el tipo elegido detiene la importación con `E_VALIDATION` y la lista de celdas en `details.cells`. Reimportar la misma planilla actualiza los casos y no duplica fuentes. Los valores se guardan como texto: `TRUE`/`FALSE`, fechas ISO 8601 y punto decimal.
- `.qdc`: un código con el mismo GUID se actualiza; sin GUID conocido pero con el mismo nombre en el mismo nivel, se reutiliza. Los `Sets` se ignoran con aviso. La exportación omite los códigos candidatos.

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
