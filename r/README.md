# codifica: núcleo R

Paquete R del CAQDAS abierto. Guarda cada proyecto en un archivo SQLite con el esquema v0 (`inst/migraciones/001-esquema-inicial.sql`), y atiende a la extensión de Positron con el contrato de `../contract/`. Las funciones llevan el prefijo `qda_`.

## Instalación

La extensión de Positron trae este paquete y lo instala con un clic. A mano:

```r
install.packages(c("DBI", "RSQLite", "jsonlite", "httpuv", "openssl", "blob", "uuid"))
install.packages("codifica_0.1.0.tar.gz", repos = NULL, type = "source")
```

El tarball se construye con `scripts/empaquetar.sh` desde la raíz del repositorio. La versión la fija `node scripts/version.js`, que la mantiene igual a la de la extensión.

## Uso desde R

```r
library(codifica)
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
| `qda_cases()`, `qda_case_save()`, `qda_case_delete()`, `qda_case_assign()` | Casos (fuentes o tramos agrupados) | `case.*` |
| `qda_variables()`, `qda_variable_save()`, `qda_variable_delete()`, `qda_variable_set_values()` | Variables y sus valores por caso o fuente | `variable.*` |
| `qda_frequencies()` | Frecuencia de códigos, agrupada por fuente, caso, codificador o variable | `analysis.frequencies` |
| `qda_cooccurrence()` | Coocurrencia por superposición, cercanía, fuente o caso | `analysis.cooccurrence` |
| `qda_matrix()` | Matriz de códigos por fuente, caso, valor de variable o codificador | `analysis.matrix` |
| `qda_network()` | Red de códigos (jerarquía, coocurrencias y relaciones con nombre) lista para `igraph` | `analysis.network` |
| `qda_words()` | Frecuencia de palabras en fuentes o en lo codificado | `analysis.words` |
| `qda_graphs()`, `qda_graph()`, `qda_graph_save()`, `qda_graph_delete()` | Mapas conceptuales (vértices ligados a códigos, fuentes, casos, memos o tramos, o libres, y flechas con nombre) | `graph.*` |
| `qda_relations()`, `qda_relation_save()`, `qda_relation_delete()` | Relaciones con nombre entre códigos («causa», «es parte de»…) | `relation.*` |
| `qda_export()` | Guarda un análisis o la tabla de segmentos en CSV o Excel | `analysis.export` |
| `qda_serve()` | Servidor JSON-RPC local para la extensión | los métodos implementados; el resto da -32601 |
| `qda_record_responses()` | Regenera `contract/recorded/` | |
| `qda_import_text(paths, format, case_guid)` | Importa txt, md, docx, odt, rtf, html, pdf, srt y vtt | `source.import` |
| `qda_import_preview()` | Vista previa de la conversión, sin escribir | `source.importPreview` |
| `qda_table_preview()`, `qda_import_table()` | Planillas CSV y Excel: filas a casos, columnas a fuentes y variables | `table.preview`, `table.import` |
| `qda_codebook_import()`, `qda_codebook_export()` | Libro de códigos REFI-QDA (`.qdc`) | `codebook.importQdc`, `codebook.exportQdc` |

## Importación (contrato 0.2, etapa A)

- Word, ODT, RTF y HTML pasan por Pandoc. El núcleo lo busca en `options(codifica.pandoc)`, `QDA_PANDOC`, `RSTUDIO_PANDOC`, el `PATH` y el Quarto que trae Positron (`<Positron>/resources/app/quarto/bin/tools/`), o el de `QUARTO_PATH`. PDF usa `pdftools`; Excel, `readxl`; `.qdc`, `xml2` (los tres en Suggests).
- Si falta una dependencia, la respuesta es `E_MISSING_DEPENDENCY` (-32012) con `details.dependency`, `details.needed_for` y `details.install`, y no se importa ningún archivo del lote.
- Un archivo de formato desconocido o ilegible queda en `skipped` con su motivo en `source.import`, y da `E_UNSUPPORTED_FORMAT` (-32010) en `source.importPreview`. Un PDF sin capa de texto (escaneo) da `E_EMPTY_IMPORT` (-32011) en la vista previa y queda omitido en la importación.
- Subtítulos: una intervención por párrafo y `<v Nombre>` de VTT queda como «Nombre: texto». Importados solos son texto; junto a un audio o video, son su transcripción sincronizada (ver «Multimedia»).
- Planillas: CSV con coma, punto y coma o tabulador, en UTF-8 o Windows-1252. Las filas sin identificador o con identificador repetido quedan en `skipped_rows`. Un valor que no cabe en el tipo elegido detiene la importación con `E_VALIDATION` y la lista de celdas en `details.cells`. Reimportar la misma planilla actualiza los casos y no duplica fuentes. Los valores se guardan como texto: `TRUE`/`FALSE`, fechas ISO 8601 y punto decimal.
- `.qdc`: un código con el mismo GUID se actualiza; sin GUID conocido pero con el mismo nombre en el mismo nivel, se reutiliza. Los `Sets` se ignoran con aviso. La exportación omite los códigos candidatos.

## Multimedia (contrato 0.2, etapa B)

| Función | Qué hace | Método |
| --- | --- | --- |
| `qda_import_text(paths)` | Con formato `auto` acepta imágenes (PNG, JPEG, GIF, BMP, WebP), audio (MP3, WAV, OGG, Opus, FLAC, M4A, AAC) y video (MP4, M4V, MOV, WebM, OGV) | `source.import` |
| `qda_source_media(guid)` | Tipo, ruta, tamaño, ancho y alto, duración y huella SHA-256 del archivo | `source.media` |
| `qda_coding_add_media(source_guid, code_guid, region = , time = )` | Codifica una región `list(x, y, w, h)` en píxeles de la imagen, o un intervalo `list(start_ms, end_ms)` | `coding.addRegion` |
| `qda_sync_points(source_guid)`, `qda_sync_points_save(source_guid, points)` | Lee o reemplaza las marcas que unen la transcripción con el tiempo | `sync.list`, `sync.save` |
| `qda_media_dir(path)` | Carpeta de medios del proyecto | (solo R) |

- Los archivos se copian a la carpeta `<proyecto>.qda-media/` junto al `.qda` (por ejemplo `estudio.qda-media/`), con el nombre `<guid>.<ext>`. Para mover el proyecto hay que llevar las dos cosas. Un archivo con la misma huella que otro ya importado se omite.
- MP4, M4V y MOV se convierten a WebM (VP9 y Opus) y M4A y AAC a Ogg, porque Positron no trae los códecs H.264 ni AAC. La conversión usa el paquete `av` (Suggests) o `ffmpeg` del `PATH`; sin ninguno, el archivo se importa tal cual con un aviso. El original queda como `<guid>.original.<ext>`. `options(codifica.media_convert = FALSE)` la desactiva.
- Transcripción: un archivo de texto del mismo lote con el mismo nombre (entrevista.mp4 y entrevista.vtt), o un `.vtt`/`.srt` con el mismo nombre en la misma carpeta, pasa a ser el texto de la fuente de audio o video, y se codifica como cualquier texto. El inicio de cada subtítulo queda como marca de tiempo, más una al final. Una transcripción sin tiempos (.docx, .txt) entra sin marcas, que se pueden poner a mano en el visor.
- TIFF, HEIC, SVG, AVI, WMV, MKV y WMA quedan en `skipped` con el motivo y el formato al que convertirlos.
- Segmentos y análisis: una región se lee como «[región W × H en (x, y)]» y un intervalo como «[m:ss – m:ss]» seguido del trozo de transcripción que cubre. En coocurrencias, dos intervalos se cruzan por tiempo y dos regiones por área; un intervalo se cruza con texto codificado por medio de las marcas de tiempo.
- La transcripción automática es de la etapa C y no está incluida.

## Reglas que fija el núcleo

- Posiciones en puntos de código Unicode sobre el texto canónico (UTF-8, LF, sin BOM), inicio 0, final exclusivo.
- Cada escritura es una transacción: sube la revisión en uno, anota usuario y fecha y deja filas en `change_log`. Registrar un codificador nuevo al abrir no cuenta como escritura.
- `code.delete` con subcódigos vigentes da `E_CONFLICT`. Borrar un código borra sus codificaciones y los tramos que quedan sin codificaciones ni memos.
- `code.merge` cuelga los subcódigos del destino y borra la codificación repetida cuando un tramo ya tenía ambos códigos del mismo codificador; `moved` cuenta solo las trasladadas.
- `coding.add` repetido (mismo tramo, código y codificador) da `E_CONFLICT` con `details.coding_guid`; con `guid` propuesto ya existente e igual, devuelve lo existente sin escribir.
- `project.changes` da `full_reload: true` solo si `since` es mayor que la revisión actual.
- Mapas (migración 003): `graph.save` reemplaza el mapa completo en una escritura; los GUID de vértices y aristas los pone quien llama y no pueden pertenecer a otro mapa (`E_CONFLICT`). Un vértice que apunta a algo borrado se conserva y la interfaz lo marca. Cambiar una relación actualiza la etiqueta y la dirección de las flechas que la dibujan; borrarla las deja como flechas simples. `relation.list` solo da relaciones cuyos dos códigos están vigentes. Los memos pueden vincularse a un mapa.
- Las migraciones que reconstruyen tablas llevan `-- qda-migracion: foreign_keys=off`: el motor desactiva las llaves foráneas antes de la transacción, corre `PRAGMA foreign_key_check` antes de confirmar y las vuelve a activar.
- `segments.query` filtra por código exacto (sin subcódigos); `users` acepta GUID o nombre; `text` no distingue mayúsculas.
- Análisis: la unidad es la codificación vigente. Con `include_descendants` (por omisión `TRUE`) cada código suma las de sus subcódigos, y la coocurrencia omite los pares padre-hijo. Las funciones `qda_frequencies()` a `qda_export()` reciben el proyecto como primer argumento `p` (`NULL` = el abierto, una ruta o el resultado de `qda_open()`), no escriben y no cambian la revisión. Cada resultado trae `r_call`, la llamada que lo reproduce (`codifica::qda_frequencies(p, group_by = "source")`).
- Agrupar o cruzar por variable: el valor de un tramo sale de su fuente y de sus casos; los tramos sin valor van con clave `"NA"` y etiqueta `"(sin valor)"`.
- Variables: los valores se guardan como texto (`TRUE`/`FALSE`, punto decimal, ISO 8601). Cambiar el tipo convierte o falla con `E_VALIDATION` sin tocar nada. Borrar una variable renombra la fila a `<nombre> [borrada <guid>]` para liberar el nombre.
- `analysis.export` escribe CSV UTF-8 con BOM (Excel lo abre bien) o `.xlsx` con 'writexl' u 'openxlsx'; sin ellos da `E_MISSING_DEPENDENCY`. Una ruta relativa se toma desde la carpeta del proyecto.
- Un método del contrato que el núcleo aún no implementa responde `-32601` (método no encontrado).
- Parámetros que no cumplen el esquema del contrato dan `E_VALIDATION` (-32003) con `details.errors`.

## Servidor

La extensión lo lanza con `QDA_TOKEN` (16 caracteres o más) en el entorno:

```sh
Rscript -e "codifica::qda_serve()"
```

Escucha solo en `127.0.0.1`, en un puerto libre al azar, y escribe una línea en la salida estándar al quedar listo:

```json
{"event":"qda-ready","port":53124,"protocol":"0.2.0","pid":4242,"package_version":"0.1.0"}
```

Atiende `POST /rpc` con `Authorization: Bearer <QDA_TOKEN>` y exige la cabecera `Host` local. Responde 401 sin clave, 403 con otro `Host`, 404 fuera de `/rpc`, 405 si no es POST y 202 sin cuerpo para notificaciones (no 204: httpuv 1.6 rompe la conexión reutilizada después de un 204). Admite lotes y `rpc.discover`, que devuelve el documento OpenRPC.

## Pruebas

```sh
R CMD INSTALL r
Rscript -e 'testthat::test_local("r")'   # incluye las pruebas contra ../contract y ../referencia
R CMD check --no-manual codifica_*.tar.gz  # NOT_CRAN=true para incluir la prueba del servidor HTTP
```

Si cambia algo que afecta las respuestas, regenerar las grabaciones desde la raíz del repositorio con `Rscript -e 'codifica::qda_record_responses("contract/recorded")'`; una prueba falla si quedan desactualizadas.
