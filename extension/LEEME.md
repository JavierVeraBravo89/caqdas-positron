# Extensión de Positron

Análisis cualitativo dentro de Positron, sin escribir código. Habla con el núcleo R por el contrato (JSON-RPC 2.0 sobre HTTP local): los 20 métodos de 0.1 y los de la etapa A de 0.2 (`../contract/0.2/`). Con un núcleo 0.1, las funciones nuevas responden -32601 y la interfaz dice «función aún no disponible en esta versión del núcleo». Sin R, trabaja contra un servidor simulado en memoria que implementa todos esos métodos.

## Interfaz sin código (etapa A, U1-U6)

La barra lateral «CAQDAS» tiene cuatro paneles: **Inicio**, **Fuentes**, **Libro de códigos** y **Memos**. Todo se hace con botones, menús del botón derecho y arrastrar y soltar.

| Ítem | Dónde | Qué hace |
| --- | --- | --- |
| U1 | Inicio | Nuevo, abrir y cerrar proyecto; proyecto de ejemplo; simulador. Importar con «Elegir archivos…» o arrastrando (con Mayús en el panel Inicio, o directo sobre «Fuentes»). Los documentos pasan por una vista previa (`source.importPreview`) con caso opcional; las planillas (.csv, .tsv, .xlsx) abren el asistente (`table.preview`, `table.import`); los .qdc van a `codebook.importQdc` |
| U2 | Libro de códigos | Botón derecho: subcódigo, renombrar, color (paleta o hexadecimal), definición, agrupador, mover, fusionar, borrar, ver segmentos, memo. Arrastrar un código sobre otro lo vuelve subcódigo. Importar y exportar .qdc en el menú del panel. Íconos con el color exacto de cada código |
| U3 | Casos y variables | Tabla editable de casos con una columna por variable (editor según el tipo), alta y cambio de variables, asignar fuentes. En «Fuentes», botón derecho → «Asignar a un caso…» (admite selección múltiple) |
| U4 | Memos | Lista y editor de memos vinculados a proyecto, fuente, tramo, código o caso. Se crean desde el panel, desde el botón derecho de fuentes y códigos, desde la tabla de casos y desde el visor («Escribir memo sobre esta fuente o tramo…») |
| U5 | Recuperar y buscar | Segmentos por código (con subcódigos), fuente, caso y texto; búsqueda literal con contexto resaltado y «codificar todos los resultados». Un clic abre el pasaje seleccionado en su fuente. Exporta a CSV o Excel |
| U6 y A1-A6 | Análisis | Frecuencias (barras, agrupables por fuente, caso, codificador o variable), coocurrencias (mapa de calor), matriz (códigos por fuente, caso, valor de variable o codificador), red de códigos (Cytoscape.js, arrastrable, umbral deslizante) y palabras (nube y tabla, palabras vacías editables). Filtros comunes por códigos, fuente, caso y variable. Clic en una barra, celda, nodo o arista muestra los pasajes. Cada vista exporta la tabla (`analysis.export`, CSV o Excel) y el gráfico (PNG o SVG), y tiene «Ver código R» con la llamada `r_call` antecedida de `p <- codifica::qda_open(...)`, para copiar o ejecutar en la consola |

Las páginas están en `media/` (JavaScript sin compilar, una por panel, más `comun.js` y `comun.css`). Hablan con la extensión por mensajes: `rpc` reenvía un método del contrato y `host` pide lo que solo la extensión puede hacer (diálogos de archivos, abrir un pasaje, copiar, consola de R). `src/views/webview.ts` arma cada página con una política de seguridad que solo deja cargar archivos de la propia extensión. Vega-Lite 6, Vega 6 y Cytoscape.js 3 se copian de `node_modules` a `media/vendor/` en cada build (`scripts/copiar-vendor.js`, con sus licencias en `LICENCIAS.txt`), así que todo funciona sin conexión. La página de análisis permite `'unsafe-eval'` porque Vega compila sus expresiones; las demás no.

Para ver las páginas en un navegador, sin Positron: `npm run build && node scripts/vista-previa.js` y abrir http://127.0.0.1:7300/. Usa el simulador con el proyecto de referencia.

### Imágenes, audio y video (etapa B)

Se importan igual que los documentos (botón o arrastrar). Al abrir una imagen, un audio o un video desde «Fuentes» se abre el visor (`media/medios.js`):

- Imagen: arrastrar sobre ella marca una región; se elige el código arriba y se pulsa «Codificar con…». Un clic en una región muestra sus códigos, para quitarlos o escribir un memo.
- Audio y video: el reproductor, «Marcar inicio (I)» y «Marcar final (O)», o arrastrar sobre la línea de tiempo, que muestra una fila por código. Debajo, la transcripción con su hora en cada intervención; sigue la reproducción, un clic salta a ese momento y seleccionar texto permite codificarlo.
- «Sincronizar a mano…»: para una transcripción sin tiempos, o para corregir las marcas. Se pausa donde empieza una frase y se hace clic en ella.
- Si un formato no se reproduce, el visor ofrece instalar el paquete `av` de R, que convierte el archivo al reimportarlo.
- Recuperar segmentos y la red abren el visor en la región o el intervalo.

El visor carga los archivos desde la carpeta de medios del proyecto (`localResourceRoots`, con `media-src` en la política de seguridad). `src/mock/stageB-medios.ts` imita los cuatro métodos multimedia y la lectura de VTT y SRT, y usa los archivos en su lugar sin copiarlos. Para la vista previa en el navegador, `QDA_VISTA_MEDIOS=<carpeta> node scripts/vista-previa.js` importa además los medios de esa carpeta.

### Simulador de la etapa A

`src/mock/stageA.ts` implementa los 19 métodos de la etapa A; `src/mock/formats.ts` convierte Word, ODT, RTF, HTML, SRT y VTT y lee CSV y Excel sin dependencias (el núcleo R usa Pandoc, pdftools y readxl); `src/mock/xlsx.ts` escribe Excel. El PDF responde `E_MISSING_DEPENDENCY` con la instalación sugerida, para probar ese aviso. El proyecto de referencia trae en el simulador cuatro casos (P01 a P04, uno por entrevista) con Edad y Sexo, solo para demostrar la interfaz.

Acordado con el hilo de análisis del núcleo (2026-11-28): las funciones R reciben el proyecto como primer argumento `p` y `r_call` empieza con `codifica::qda_xxx(p` seguido de los argumentos que no son los de por omisión; `qda_cases(p)` y `qda_variables(p)` para casos y variables; matrix trae todas las celdas, incluidos ceros; sin valor de variable la clave es `"NA"` y la etiqueta «(sin valor)»; por omisión mode `overlap`, distance 100, min_weight 1, include jerarquía y coocurrencias; words con scope `sources`, stopwords `es`, min_length 3 y top 100 (0 = todas).

## Mapas conceptuales (etapa B, M1 y M2)

Panel «Mapas conceptuales» (desde Inicio, desde el botón del libro de códigos o con el comando «QDA: Mapas conceptuales»). Lienzo de Cytoscape.js:

- A la izquierda, códigos (en árbol), fuentes, casos y memos con buscador: se arrastran al lienzo o se agregan con +. «Idea libre» (o doble clic en el fondo) crea un recuadro de texto suelto.
- «Unir dos elementos» (o tecla U): clic en el primero y en el segundo; un diálogo pide el nombre de la relación, con sugerencias («es parte de», «causa», «contradice», «se asocia con»…) y si lleva flecha. Si los dos son códigos, por omisión la flecha se guarda también como relación del proyecto (`relation.save`): aparece en verde en la red de códigos y en `codifica::qda_relations()`.
- A la derecha, el detalle de lo seleccionado: color, forma (rectángulo, óvalo, nota adhesiva), leer los pasajes del código, abrir la fuente o el memo, agregar los códigos relacionados, quitar del mapa. Las etiquetas de códigos, fuentes, casos y memos siguen su nombre actual; si algo se borró, queda punteado.
- Guardado automático (`graph.save` con el mapa completo), deshacer y rehacer (Ctrl+Z, Ctrl+Y), Supr para quitar, exportar PNG o SVG, memo del mapa y «Ver código R» (`qda_graph()`).
- «Nuevo mapa» puede empezar con todo el libro de códigos como árbol. En la red de códigos del panel de análisis hay una casilla «Relaciones» y el botón «Llevar esta red a un mapa conceptual».

El simulador implementa `graph.*` y `relation.*` en `src/mock/stageB-mapas.ts` con las reglas de `r/R/mapas.R`; `test/stageB-mapas.test.ts` los valida contra el contrato 0.2 y contra las respuestas grabadas del núcleo.

## Estructura

| Ruta | Qué hay |
| --- | --- |
| `src/extension.ts` | Activación, comandos y paneles |
| `src/rpc/` | Tipos del contrato y cliente JSON-RPC |
| `src/positions.ts` | Conversión entre puntos de código (contrato) y UTF-16 (editor), ítem X3 |
| `src/core/install.ts` | Instala o actualiza el paquete R que viaja en `r-pkg/` (comando «Instalar o actualizar el paquete R codifica» y aviso al abrir un proyecto si falta o es antiguo) |
| `src/core/process.ts` | Lanza `Rscript -e "codifica::qda_serve()"`, espera la línea `qda-ready` y verifica el protocolo (X2, primera versión) |
| `src/views/document.ts` | Visor de fuentes con tramos resaltados por código, y conversión de la selección a posiciones del contrato (X4 y X5, primera versión) |
| `src/positron/sessionSync.ts` | Único punto que usa la API de Positron: refresca `segmentos` en la consola de R. Si la API no está, muestra un botón |
| `src/mock/` | Núcleo simulado: `store.ts` (los 20 métodos de 0.1 en memoria), `stageA.ts` (etapa A), `formats.ts` y `xlsx.ts` (formatos), `server.ts` (transporte HTTP), `reference.ts` (carga `../referencia/`), `cli.ts` |
| `src/views/` | Árboles «Fuentes», «Libro de códigos» y «Memos» (`trees.ts`), visor de fuentes (`document.ts`) y paneles web (`webview.ts`) |
| `media/` | Páginas de la interfaz sin código, ícono y bibliotecas de gráficos (`vendor/`, generada) |
| `test/` | Pruebas con `node --test`; `stageA.test.ts` recorre los 19 métodos nuevos contra el contrato 0.2 |
| `poc/` | Prueba de concepto del modo silencioso de `executeCode` (ítem B3), extensión aparte |

## Uso

```sh
npm ci
npm test                 # compila y corre las pruebas
npm run mock             # servidor simulado en la terminal, con el proyecto de referencia
npm run package          # genera codifica-<versión>.vsix con referencia/ incluida
```

`npm run package` mete en `r-pkg/` el tarball `../dist/codifica_<versión>.tar.gz` si existe (o el de `QDA_R_TARBALL`), con un `manifest.json` de versión y dependencias; sin él, el `.vsix` sale sin núcleo y avisa. Para los instalables de una versión usa `scripts/empaquetar.sh` desde la raíz, que construye el paquete R primero y fija las fechas para que el build sea reproducible.

Al abrir o crear un proyecto, la extensión mira la versión de `codifica` en ese R. Si falta o es más antigua que la de `r-pkg/`, ofrece instalarla: baja de CRAN las dependencias que falten y luego instala el tarball desde la fuente en `R_LIBS_USER`, sin permisos de administrador ni Rtools (el paquete es R puro). El código R va en un archivo temporal (`Rscript archivo.R`) para no pasar comillas por la línea de comandos de Windows.

En Positron: instalar el `.vsix` (Extensiones → … → Instalar desde VSIX), abrir la barra lateral «CAQDAS» y elegir «Crear proyecto de ejemplo» (necesita el paquete `codifica` instalado en R) o «usar el simulador» (sin R). Una fuente se abre con un clic; se codifica seleccionando texto y usando «QDA: Codificar selección…» (Ctrl+Alt+C).

`test/core.test.ts` prueba de punta a punta con el núcleo R real si encuentra `Rscript` con `codifica` instalado (o `QDA_RSCRIPT`); si no, se omite.

Las pruebas buscan `contract/` y `referencia/` en la raíz del repositorio. Si están en otra parte, `QDA_REPO_ROOT=/ruta npm test`.

## Lo que comprueban las pruebas

- La lista de métodos, cuáles escriben y los códigos de error coinciden con el contrato.
- Un recorrido que llama a los 20 métodos contra el servidor simulado y valida cada respuesta con el esquema de resultado del contrato (Ajv), y cada error con `ErrorData` y su código numérico.
- Los largos de las cinco fuentes coinciden con `referencia/fuentes.csv` en puntos de código, UTF-16 y bytes.
- Las 26 codificaciones de referencia recortan exactamente su texto, incluida la fuente de caracteres difíciles.
- Ida y vuelta puntos de código ↔ UTF-16 en cada posición de `X01-caracteres.txt`, y redondeo cuando una posición cae dentro de un emoji.
- Los 19 métodos de la etapa A validan contra el contrato 0.2, con la misma forma que sus ejemplos; los análisis dan totales comprobables a mano (26 codificaciones, 9 aristas de jerarquía, celdas en cero en la matriz); la conversión de .docx, .odt, .rtf, .html, .srt y .vtt da el texto esperado; una planilla CSV con punto y coma y un Excel crean casos, fuentes y variables, y reportan las filas omitidas; el libro de códigos .qdc va y vuelve sin pérdida; un método que el núcleo no tiene da `E_NOT_IMPLEMENTED`.

## Reglas acordadas con el núcleo

El contrato no fija estas reglas; el simulador sigue lo acordado con el hilo del núcleo R el 2026-11-28:

1. `code.list` y `code.move` devuelven el árbol completo: las raíces, cada una con sus hijos en `children`.
2. `code.delete` rechaza con `E_CONFLICT` un código que tiene subcódigos vigentes.
3. `code.merge` pasa los subcódigos al destino. Si un tramo ya tenía ambos códigos, borra la codificación duplicada; `moved` cuenta solo las reapuntadas.
4. `search.text` con `ignore_case` compara en minúsculas, sin coincidencias solapadas.
5. `project.changes` da `full_reload: true` solo si `since` es mayor que la revisión actual; el registro no se compacta.
6. `coding.add` con el mismo tramo y el mismo código da `E_CONFLICT` con `details.coding_guid`; sobre un código con `is_codable: false` da `E_VALIDATION`.

Arranque del servidor real (para X2): `Rscript -e "codifica::qda_serve()"` con `QDA_TOKEN` (16 caracteres o más) en el entorno; escucha en 127.0.0.1 con puerto aleatorio y escribe en stdout una línea `{"event":"qda-ready","port":N,"protocol":"0.1.0","pid":N,"package_version":"..."}`. `rpc.discover` devuelve el documento OpenRPC para verificar la versión.

## Prueba de concepto de `executeCode` (ítem B3)

`poc/` es una extensión mínima con un comando, «QDA PoC: Probar executeCode silencioso». Con una consola de R abierta en Positron, corre nueve pruebas (asignación silenciosa, historial, salida, error, latencia, tabla de 20.000 filas, sesión ocupada, `evaluateCode` como alternativa y arranque de `Rscript`), hace algunas preguntas que solo se responden mirando la pantalla y guarda un informe en `~/qda-poc/`.

```sh
cd poc && npm run package   # usa typescript y vsce de ../node_modules
```

Lo que ya se sabe leyendo la API (`@posit-dev/positron` 0.2.15, publicada el 2026-11-09):

- `executeCode` acepta un modo `RuntimeCodeExecutionMode.Silent`, documentado como «no se muestra, no se combina con código pendiente, no queda en el historial», y un observador con `onCompleted`, `onFailed` y `onFinished`.
- Existe `evaluateCode`, que evalúa «en silencio, sin mostrar salida en la consola ni avisar al usuario», con opción de rechazar si la sesión está ocupada.
- El paquete declara licencia MIT en `package.json` y `LICENSE`, pero el encabezado de `dist/runtime.js` dice Elastic License 2.0. La extensión solo usa sus tipos (`import type`) y obtiene la API con el global `acquirePositronApi`, así que no distribuye código de ese paquete.

Lo que falta medir en un Positron real es si el modo silencioso efectivamente no deja rastro en la consola ni en el historial, si el panel Variables se refresca, y cuánto tarda.
