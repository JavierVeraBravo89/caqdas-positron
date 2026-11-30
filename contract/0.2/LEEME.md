# Contrato 0.2 y migraciones 002 y 003

Aprobados por Javier el 2026-11-28. Corresponden a la propuesta de ampliación (interfaz sin código, importación de más formatos, análisis y mapas), etapas A y B. Esta carpeta es la especificación congelada: los hilos de implementación la llevan a su lugar definitivo, no la rediseñan. Un cambio de fondo vuelve a ser un punto de decisión humana.

## Qué hay

| Archivo | Qué es |
| --- | --- |
| `qda-rpc.openrpc.json` | Contrato 0.2.0: los 20 métodos de 0.1 sin cambios de significado, 37 métodos nuevos, 34 esquemas nuevos, 3 errores nuevos. Cada método lleva `x-stage` (`0.1`, `A` o `B`). Cinco métodos traen `examples` con datos del proyecto de referencia |
| `migraciones/002-multimedia.sql` | Fuentes de imagen, audio y video (`source.kind`, `source_media`), `selection` reconstruida con `kind` (`text`, `region`, `time`), `sync_point` |
| `migraciones/003-mapas.sql` | `code_relation`, `graph`, `graph_vertex`, `graph_edge`, `saved_query`; `note_link` admite `graph` |
| `migraciones/prueba-002-003.sh` | Aplica 001, 002 y 003 con `sqlite3` sobre `datos-minimos.sql` y prueba 29 casos de aceptación y rechazo |

## Compatibilidad comprobada

- Las 20 respuestas grabadas de 0.1 (`contract/recorded/`) validan contra los esquemas de 0.2 con el validador del paquete.
- Los ejemplos de 0.2 validan contra sus esquemas.
- Todas las referencias internas resuelven. Solo se usan las construcciones de JSON Schema que entiende `json_validate()` del paquete.
- Los campos nuevos de esquemas existentes son opcionales. Para selecciones que no son de texto, `start` y `end` valen 0 y se ignoran; la forma real va en `region` o `time`.

## Cómo se activa

1. El contrato activo (`contract/qda-rpc.openrpc.json`, copiado en `r/inst/contract/`) sigue en 0.1 hasta que el primer hilo de la etapa A lo reemplace por este archivo. Ese mismo cambio ajusta la prueba «los 20 métodos responden» para que recorra solo los métodos implementados.
2. Un método del contrato que el núcleo aún no implementa responde el error estándar de JSON-RPC `-32601` (método no encontrado). La extensión lo muestra como «función aún no disponible en esta versión del núcleo» y sigue funcionando.
3. Cada método implementado agrega su respuesta grabada en `contract/recorded/` mediante `qda_record_responses()`. Hasta entonces, el simulador de la extensión usa los `examples` del contrato o datos propios que cumplan el esquema.
4. Las migraciones 002 y 003 pasan a `r/inst/migraciones/` en la etapa B (hilos de multimedia y de mapas), en ese orden. Hasta entonces no se aplican a ningún proyecto.

## Requisito para el motor de migraciones

002 y 003 reconstruyen una tabla (`selection` y `note_link`), porque SQLite no permite cambiar restricciones `CHECK`. Eso exige el procedimiento de 12 pasos de SQLite: con `foreign_keys = ON`, el `DROP TABLE` falla por las codificaciones que apuntan a `selection`, y `ALTER TABLE … RENAME` reescribe las referencias de `coding` hacia la tabla vieja (comprobado). Por eso los dos archivos llevan la línea `-- qda-migracion: foreign_keys=off`, y el motor (`r/R/migraciones.R`) debe, al encontrarla:

1. ejecutar `PRAGMA foreign_keys = OFF` antes de abrir la transacción;
2. ejecutar `PRAGMA foreign_key_check` antes del `COMMIT` y hacer `ROLLBACK` si devuelve filas;
3. volver a `PRAGMA foreign_keys = ON` pase lo que pase.

El respaldo previo con `VACUUM INTO` no cambia.

## Reparto por hilo

| Hilo | Métodos | Etapa |
| --- | --- | --- |
| Núcleo: análisis | `case.*`, `variable.*`, `analysis.frequencies`, `analysis.cooccurrence`, `analysis.matrix`, `analysis.network`, `analysis.words`, `analysis.export` | A |
| Núcleo: importación | `source.import` (parámetros `format` y `case_guid`), `source.importPreview`, `table.preview`, `table.import`, `codebook.importQdc`, `codebook.exportQdc` | A |
| Extensión: interfaz y vistas | Consume todos los de la etapa A | A |
| Multimedia | Migración 002, `source.media`, `coding.addRegion`, `sync.*` | B |
| Mapas | Migración 003, `graph.*`, `relation.*`, `analysis.network` con relaciones | B |
| REFI-QDA y consultas | `project.importRefi`, `project.exportRefi`, `query.*`, `analysis.agreement` | B |

Errores nuevos: `E_UNSUPPORTED_FORMAT` (-32010), `E_EMPTY_IMPORT` (-32011, por ejemplo un PDF sin capa de texto) y `E_MISSING_DEPENDENCY` (-32012, por ejemplo Pandoc no encontrado; `details` dice qué falta y cómo instalarlo).
