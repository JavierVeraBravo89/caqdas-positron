# Prueba con un proyecto de tamaño real

Mide velocidad, respaldo y recuperación de Codifica con entrevistas sintéticas. Primera medición: 2026-11-30, en la nube (Linux, R 4.3.3, RSQLite 2.3, disco local). En Windows con OneDrive o un disco lento los tiempos pueden ser mayores; las proporciones deberían mantenerse.

## Cómo repetirla

```sh
Rscript evaluacion/proyecto-grande/generar.R /tmp/corpus 50          # 50 entrevistas de ~9.000 palabras
Rscript evaluacion/proyecto-grande/medir.R /tmp/corpus /tmp/trabajo  # escribe resultados.csv
```

`generar.R` escribe entrevistas en español con turnos de entrevistadora y participante, tildes, eñes y emojis, y un `casos.csv` con edad, sexo, comuna y grupo. `medir.R` crea el proyecto, importa, arma un libro de 10 temas con 8 subcódigos (90 códigos), codifica 80 tramos por entrevista (un tercio con un segundo código superpuesto), escribe 100 memos, corre todas las consultas y análisis, exporta, respalda, exporta a texto plano y restaura.

## Proyecto de 50 entrevistas

2,4 MB de texto, 90 códigos, 5.312 codificaciones, 50 casos con 4 variables. Archivo `.qda` de 15,4 MB.

| Paso | 0.1.1 | 0.1.2 |
| --- | ---: | ---: |
| Importar 50 archivos | 0,3 s | 0,3 s |
| Codificar un tramo (mediana; p95) | 10 ms; 16 ms | 10 ms; 16 ms |
| Abrir una fuente | 0,1 s | 0,2 s |
| Tabla de segmentos completa | 1,1 s | 0,3 s |
| Frecuencias | 0,7 s | 0,5 s |
| Coocurrencia (superposición) | 9,9 s | 0,6 s |
| Coocurrencia (proximidad 200) | 9,7 s | 0,5 s |
| Matriz código por fuente | 1,4 s | 0,2 s |
| Red de códigos | 11,8 s | 1,1 s |
| Palabras frecuentes | 1,0 s | 0,7 s |
| Exportar segmentos a CSV | 1,5 s | 0,3 s |
| Exportar a texto plano (git) | 7,5 a 10,9 s | 0,7 s |
| Restaurar desde texto plano | 1,1 s | 1,4 s |
| Respaldo con `qda_backup()` | (no existía) | 0,04 s |

Respuestas JSON-RPC a la extensión, serialización incluida (promedio de 3 llamadas), mismo proyecto:

| Método | 0.1.1 | 0.1.2 |
| --- | ---: | ---: |
| `segments.query` sin filtro (3,2 MB) | 2,5 s | 0,5 s |
| `analysis.frequencies` | 0,8 s | 0,5 s |
| `analysis.cooccurrence` | 9,6 s | 0,5 s |
| `analysis.matrix` (716 KB) | 2,3 s | 0,3 s |
| `analysis.network` | 10,9 s | 1,1 s |
| `search.text` | 0,24 s | 0,10 s |
| `source.get` | 0,16 s | 0,17 s |

Todas las salidas de 0.1.2 son idénticas a las de 0.1.1 (frecuencias, coocurrencias en los cuatro modos, matrices, redes, segmentos y el JSON de cada respuesta, comparado byte a byte), salvo el orden de los pares de tramos dentro de una celda de coocurrencia, que el contrato no fija.

## Proyecto de 200 entrevistas (prueba de estrés, 0.1.2)

9,6 MB de texto, 16.000 codificaciones, archivo de 50,6 MB. Codificar sigue en 11 ms por tramo. El análisis más lento es la red de códigos (3,3 s); palabras frecuentes 2,8 s; coocurrencia 1,7 s; tabla de segmentos 0,9 s; exportar a texto plano 2,0 s; restaurar 4,7 s. Crear 200 casos uno a uno con sus 800 valores tardó 13,5 s (desde la extensión se usa la importación de planilla, que va en una sola escritura).

## Respaldo y recuperación

| Prueba | Resultado |
| --- | --- |
| Exportar a texto plano y restaurar | Segmentos y frecuencias idénticos (50 y 200 entrevistas). |
| Cortar R a la fuerza (`kill -9`) en medio de una codificación | El proyecto abre, `integrity_check` y `foreign_key_check` limpios, se conservan todas las escrituras confirmadas. |
| Copiar solo el `.qda` con el proyecto abierto (como el Explorador de Windows, OneDrive o Dropbox) | **0.1.1: la copia perdía los últimos cambios** (hasta 4 MB de registro WAL; en un proyecto recién creado, la copia no tenía ni las tablas). **0.1.2: la copia está al día**, porque cada escritura pasa al `.qda` al confirmarse. |
| Respaldo con el proyecto abierto | `qda_backup()` usa `VACUUM INTO`, comprueba la copia con `quick_check` y la deja en `<proyecto>-respaldos/`. La copia se abre como cualquier proyecto. |
| Respaldo automático | Al abrir, si el último respaldo tiene más de 24 horas; se guardan los 5 más recientes. Con 50 entrevistas tarda 0,05 s. |

## Hallazgos sin corregir

- El archivo pesa unas cinco veces el texto (15 MB para 2,4 MB; 50 MB para 9,6 MB): guarda el texto canónico, el archivo original en `original_blob` y un `change_log` con cada cambio. No es un problema de velocidad. Reducirlo es un cambio de esquema y queda para decidir.
- La tabla `source` no tiene rowid y guarda el texto completo en cada fila. Por eso cada cruce con `source` en SQL recorre el texto entero; las consultas corregidas leen cada fuente una vez. Conviene tenerlo presente en consultas nuevas.
- Crear casos y valores uno por uno es lento con cientos de casos (13,5 s con 200). La importación de planillas no tiene ese problema.
- No hay comando de la extensión para «Respaldar ahora» ni para abrir un respaldo: necesitaría un método nuevo en el contrato (versión 0.3). Mientras tanto el respaldo automático cubre el caso común y `qda_backup()` está en la consola.
- No se midió en Windows ni con la extensión real: los tiempos de la extensión salen de llamar al despachador JSON-RPC directamente.
