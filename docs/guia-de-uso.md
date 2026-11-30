# Guía de uso de Codifica

Esta guía es para quien va a analizar datos cualitativos con Codifica. No hace falta saber R: todo se hace con el mouse dentro de Positron. Al final hay una sección para quien sí quiere seguir el análisis con código.

**Contenido**

1. [Qué es Codifica](#1-qué-es-codifica)
2. [Instalación](#2-instalación)
3. [Primer recorrido con el proyecto de ejemplo](#3-primer-recorrido-con-el-proyecto-de-ejemplo)
4. [Crear tu proyecto e importar material](#4-crear-tu-proyecto-e-importar-material)
5. [Libro de códigos](#5-libro-de-códigos)
6. [Codificar texto](#6-codificar-texto)
7. [Imágenes, audio y video](#7-imágenes-audio-y-video)
8. [Casos y variables](#8-casos-y-variables)
9. [Memos](#9-memos)
10. [Recuperar y buscar](#10-recuperar-y-buscar)
11. [Análisis](#11-análisis)
12. [Mapas conceptuales](#12-mapas-conceptuales)
13. [Exportar e intercambiar con otros programas](#13-exportar-e-intercambiar-con-otros-programas)
14. [Seguir el análisis en R](#14-seguir-el-análisis-en-r)
15. [Respaldos y trabajo en equipo](#15-respaldos-y-trabajo-en-equipo)
16. [Ajustes](#16-ajustes)
17. [Problemas frecuentes](#17-problemas-frecuentes)

## 1. Qué es Codifica

Codifica es un programa abierto de análisis cualitativo de datos (CAQDAS). Sirve para lo mismo que NVivo, ATLAS.ti o MAXQDA: reunir entrevistas, documentos y otros materiales, marcar fragmentos con códigos, escribir memos y comparar lo codificado entre personas, grupos o variables.

Funciona dentro de [Positron](https://positron.posit.co/), el entorno de Posit para ciencia de datos, y tiene dos partes que se instalan juntas:

- la **extensión «Codifica»**, que es la interfaz: paneles, visor de fuentes, análisis y gráficos;
- el **paquete R `codifica`**, que guarda el proyecto y hace los cálculos.

Cada proyecto es un solo archivo `.qda` (una base SQLite) más, si tiene imágenes, audio o video, una carpeta `<proyecto>.qda-media/` a su lado. Todo queda en tu computador: Codifica no envía datos a internet.

## 2. Instalación

Necesitas:

- [Positron](https://positron.posit.co/download.html), en Windows, macOS o Linux;
- [R](https://cran.r-project.org/) 4.1 o más nuevo.

Pasos:

1. Descarga `codifica-<versión>.vsix`. Ese archivo trae la extensión y el paquete R.
2. En Positron abre la vista **Extensiones** (Ctrl+Mayús+X), pulsa el menú `…` de arriba y elige **Instalar desde VSIX…**. Elige el archivo.
3. En la barra de actividades de la izquierda aparece el ícono **CAQDAS**. Ábrelo.
4. La primera vez que crees o abras un proyecto, Codifica revisa si el paquete R está instalado. Si falta, o es más antiguo que el que trae la extensión, aparece un aviso con el botón **Instalar**. Lo instala en tu biblioteca personal de R (no pide permisos de administrador) y descarga de CRAN lo que falte. Tarda unos minutos la primera vez y necesita conexión a internet solo para eso.

Puedes repetir la instalación cuando quieras con **QDA: Instalar o actualizar el paquete R codifica** en la paleta de comandos (Ctrl+Mayús+P).

Algunos formatos usan paquetes R opcionales. Codifica avisa cuál falta en el momento en que hace falta y ofrece instalarlo:

| Para importar | Se necesita |
| --- | --- |
| PDF | paquete `pdftools` |
| Excel (.xlsx) | paquete `readxl` |
| Libros de códigos REFI-QDA (.qdc) | paquete `xml2` |
| Word, LibreOffice, RTF y HTML | Pandoc, que Positron ya trae con Quarto |
| Videos MP4 o MOV y audio M4A | paquete `av`, para convertirlos a un formato que Positron reproduce |

## 3. Primer recorrido con el proyecto de ejemplo

Antes de usar tus datos conviene probar con el ejemplo.

1. En el panel **Inicio** pulsa **Crear proyecto de ejemplo** y elige dónde guardarlo.
2. Se abre un proyecto con 5 entrevistas breves, 13 códigos y 26 codificaciones ya hechas.
3. En **Fuentes**, haz doble clic en una entrevista. Verás el texto con los fragmentos codificados resaltados con el color de cada código.
4. Prueba **Recuperar segmentos**, **Frecuencias** y **Red de códigos** desde el panel Inicio.

![Panel Inicio con el proyecto de referencia](img/inicio.png)

Si todavía no tienes R instalado, **Abrir proyecto de referencia (servidor simulado, sin R)** muestra la interfaz con el mismo ejemplo. En ese modo los cambios no se guardan.

## 4. Crear tu proyecto e importar material

1. En **Inicio**, pulsa **Nuevo proyecto** y elige el nombre y la carpeta del archivo `.qda`. Para abrir uno existente usa **Abrir proyecto**.
2. Agrega material con **Elegir archivos…** o arrastrando archivos. En el panel Inicio hay que mantener presionada la tecla Mayús al soltarlos; sobre el panel **Fuentes** se sueltan directamente.
3. Cada documento pasa por una **vista previa**: ves el texto tal como quedará y puedes asignarlo a un caso (ver la sección 8). Revisa que no falten partes ni haya caracteres extraños.

Formatos que se aceptan:

| Tipo | Formatos |
| --- | --- |
| Texto | Word (.docx), LibreOffice (.odt), RTF, HTML, Markdown, texto (.txt), PDF con capa de texto |
| Subtítulos y transcripciones | .srt, .vtt |
| Planillas | .csv, .tsv, .xlsx |
| Imágenes | PNG, JPEG, GIF, BMP, WebP |
| Audio | MP3, WAV, OGG, Opus, FLAC, M4A, AAC |
| Video | MP4, M4V, MOV, WebM, OGV |
| Libro de códigos | REFI-QDA (.qdc) |

Notas:

- Un PDF escaneado (solo imagen, sin texto seleccionable) no se puede importar como texto. Pásalo antes por un programa de reconocimiento de texto (OCR).
- El texto de una fuente no se edita después de importarlo, para que las codificaciones no se descuadren. Si necesitas corregirlo, corrige el archivo original y vuelve a importarlo.
- **Planillas**: abren un asistente. Cada fila es un caso (por ejemplo, una persona encuestada); eliges qué columna identifica la fila, qué columnas de texto se convierten en fuentes (por ejemplo, respuestas abiertas) y cuáles son variables (edad, comuna, grupo). Reimportar la misma planilla actualiza los casos sin duplicar fuentes.

![Asistente de planillas](img/p_wizard.png)

## 5. Libro de códigos

El panel **Libro de códigos** muestra los códigos en árbol.

- **Código nuevo**: botón `+` arriba del panel.
- Con el botón derecho sobre un código: **Subcódigo nuevo…**, **Renombrar…**, **Cambiar color…**, **Escribir definición…**, **Mover dentro de…**, **Fusionar con…**, **Borrar código…**, **Ver segmentos** y escribir un memo.
- **Arrastrar** un código sobre otro lo convierte en su subcódigo.
- **Usar solo como agrupador**: el código sirve para ordenar el árbol y no se puede aplicar a fragmentos. Útil para categorías generales.
- **Fusionar** pasa todas las codificaciones y subcódigos al código de destino. Si un fragmento tenía los dos, queda una sola codificación.
- Un código con subcódigos no se puede borrar: primero muévelos o fusiónalos.

La **definición** de cada código (qué incluye, qué no, un ejemplo) es la base para codificar de forma consistente, sobre todo si codifican varias personas.

## 6. Codificar texto

1. En **Fuentes**, abre una fuente con doble clic.
2. Selecciona un fragmento con el mouse.
3. Botón derecho → **Codificar selección…**, o **Ctrl+Alt+C** (Cmd+Alt+C en Mac). Elige el código de la lista, o **Crear código nuevo…** para crearlo en el momento.
4. Para aplicar otra vez el mismo código: **Ctrl+Alt+L** (**Aplicar el último código a la selección**).
5. Para quitar una codificación, pon el cursor dentro del fragmento y usa botón derecho → **Quitar codificación bajo el cursor**.

Los fragmentos codificados quedan resaltados con el color del código. Para darle más de un código a un fragmento, repite el paso 3 con el mismo fragmento seleccionado. Los fragmentos pueden superponerse.

Cada codificación guarda quién la hizo, con el nombre del ajuste **qda.user** (o el usuario del sistema si está vacío). Así se pueden comparar codificadores en los análisis.

## 7. Imágenes, audio y video

Se importan igual que los documentos. Al abrirlos desde **Fuentes** aparece el visor multimedia.

**Imágenes.** Arrastra sobre la imagen para marcar una región, elige el código arriba y pulsa **Codificar con…**. Un clic en una región muestra sus códigos para quitarlos o escribir un memo.

![Codificar una región de una imagen](img/m_imagen.png)

**Audio y video.** Usa **Marcar inicio (I)** y **Marcar final (O)** mientras reproduces, o arrastra sobre la línea de tiempo, que muestra una fila por código. Luego elige el código y codifica el intervalo.

**Transcripción sincronizada.** Si importas en el mismo lote un audio o video y un archivo de subtítulos con el mismo nombre (por ejemplo `entrevista.mp4` y `entrevista.vtt`), la transcripción queda unida al tiempo: sigue la reproducción, un clic en una intervención salta a ese momento y puedes seleccionar texto de la transcripción y codificarlo como cualquier texto.

![Audio con transcripción sincronizada](img/m_audio_sync.png)

Si la transcripción no tiene tiempos (por ejemplo, un .docx), usa **Sincronizar a mano…**: pausa donde empieza una frase y haz clic en ella.

Los archivos se copian a la carpeta `<proyecto>.qda-media/`. Los videos MP4 y MOV y el audio M4A se convierten a formatos que Positron puede reproducir si está instalado el paquete `av` (el original se conserva). La transcripción automática de audio no está incluida todavía.

## 8. Casos y variables

Un **caso** es la unidad que comparas: una persona, un grupo focal, un establecimiento. Una persona puede tener varias fuentes (por ejemplo, dos entrevistas), y todas se asignan a su caso. Las **variables** son atributos de cada caso: edad, sexo, comuna, cargo.

- Abre **Casos y variables** desde Inicio. Es una tabla editable con una fila por caso y una columna por variable.
- **Variable nueva** pide el nombre y el tipo: texto, número entero, número decimal, sí/no, fecha o fecha y hora.
- Para asignar fuentes a un caso: en **Fuentes**, selecciona una o varias, botón derecho → **Asignar a un caso…**. También se puede hacer en la vista previa al importar.
- Si tus datos de casos están en una planilla, impórtala (sección 4) y se crean casos y variables de una vez.

![Tabla de casos y variables](img/c_casos.png)

## 9. Memos

Los memos son tus notas analíticas. Pueden ir sobre el proyecto completo, una fuente, un fragmento, un código o un caso.

- Panel **Memos**: lista y editor.
- Desde el visor de una fuente: botón derecho → **Escribir memo sobre esta fuente o tramo…**.
- Desde el botón derecho de fuentes y códigos, y desde la tabla de casos.

Escribir memos mientras codificas (qué te llamó la atención, dudas sobre un código, relaciones que intuyes) es parte del método, no un extra.

## 10. Recuperar y buscar

**Recuperar segmentos** muestra todo lo codificado con uno o más códigos (incluidos sus subcódigos), filtrado por fuente, caso o texto. Un clic en un segmento abre la fuente en ese fragmento. El resultado se exporta a CSV o Excel.

**Buscar texto** encuentra una palabra o frase en todas las fuentes y la muestra con su contexto. **Codificar todos los resultados** aplica un código a cada aparición, útil para marcar nombres o términos frecuentes. Revisa los resultados antes: una búsqueda literal no distingue sentidos.

![Recuperar y buscar](img/r_buscar.png)

## 11. Análisis

Desde **Inicio**, en «Explorar y analizar»:

| Análisis | Responde a | Gráfico |
| --- | --- | --- |
| **Frecuencias** | Cuánto se usa cada código, en total o por fuente, caso, codificador o valor de una variable | Barras |
| **Coocurrencias** | Qué códigos aparecen juntos: en el mismo fragmento, a poca distancia, en la misma fuente o en el mismo caso | Mapa de calor |
| **Matriz de códigos** | Códigos en filas y fuentes, casos, valores de una variable o codificadores en columnas | Tabla con colores |
| **Red de códigos** | Cómo se conectan los códigos por jerarquía, coocurrencia y relaciones con nombre | Red que se puede arrastrar |
| **Palabras** | Palabras más frecuentes en las fuentes o en lo codificado | Nube y tabla |

Todos tienen filtros comunes (códigos, fuente, caso, variable). Un clic en una barra, una celda, un nodo o una arista muestra los fragmentos que hay detrás: los números siempre llevan de vuelta a los datos.

Cada vista permite:

- exportar la tabla a CSV o Excel y el gráfico a PNG o SVG;
- **Ver código R**: la llamada exacta que produce ese resultado, para copiarla o ejecutarla en la consola (sección 14).

![Matriz de códigos por valor de variable](img/a_matriz.png)

![Red de códigos](img/a_red2.png)

Los números son un apoyo para leer los datos, no un resultado por sí mismos. Una frecuencia alta puede reflejar solo que una entrevista fue más larga.

## 12. Mapas conceptuales

**Mapas conceptuales** (desde Inicio o desde el libro de códigos) abre un lienzo para dibujar cómo se relacionan tus ideas.

- A la izquierda están los códigos, fuentes, casos y memos. Arrástralos al lienzo o agrégalos con `+`. **Idea libre** (o doble clic en el fondo) crea un recuadro de texto suelto.
- **Unir dos elementos** (tecla U): clic en el primero y en el segundo, y escribe el nombre de la relación («es parte de», «causa», «contradice»…). Si los dos son códigos, la relación queda guardada en el proyecto y aparece en la red de códigos.
- A la derecha, el detalle de lo seleccionado: color, forma, leer los fragmentos del código, abrir la fuente o el memo.
- Se guarda solo. Ctrl+Z y Ctrl+Y deshacen y rehacen; Supr quita del mapa (no borra el código del proyecto).
- **Nuevo mapa** puede empezar con todo el libro de códigos como árbol, y la red de códigos tiene el botón **Llevar esta red a un mapa conceptual**.
- Exporta a PNG o SVG.

![Mapa conceptual editable](img/mapa-editable.png)

## 13. Exportar e intercambiar con otros programas

- **Tablas y gráficos**: cada análisis y la lista de segmentos se exportan a CSV, Excel, PNG o SVG.
- **Libro de códigos REFI-QDA (.qdc)**: en el menú del panel Libro de códigos, **Importar** y **Exportar libro de códigos REFI-QDA (.qdc)**. Es el formato de intercambio que leen NVivo, ATLAS.ti, MAXQDA y otros. Sirve para reutilizar un libro de códigos entre proyectos o programas. El intercambio del proyecto completo (fuentes y codificaciones) en formato REFI-QDA (.qdpx) está en desarrollo.

## 14. Seguir el análisis en R

Esta sección es opcional. Mientras un proyecto está abierto, Codifica mantiene en la consola de R un objeto `segmentos`: una tabla con una fila por fragmento codificado (fuente, código y su ruta en el árbol, texto, posición, codificador y fecha). Se actualiza después de cada cambio y se ve en el panel **Variables** de Positron.

```r
library(codifica)
p <- qda_open("mi-estudio.qda", user = "Javier")

segmentos <- qda_segments()
qda_frequencies(p, group_by = "case")
qda_matrix(p)
red <- qda_network(p)   # lista para igraph
```

El botón **Ver código R** de cada análisis da la llamada exacta con los filtros que elegiste. La ayuda de cada función está en R (`?qda_segments`) y la lista completa en [r/README.md](../r/README.md).

`qda_export_text()` guarda el proyecto como archivos de texto plano, útil para llevar un historial con git; `qda_restore_text()` lo reconstruye.

## 15. Respaldos y trabajo en equipo

- **Respalda** el archivo `.qda` y, si existe, la carpeta `.qda-media` que está a su lado. Para mover un proyecto a otro computador, lleva las dos cosas juntas.
- No abras el mismo `.qda` desde dos computadores a la vez a través de una carpeta sincronizada (Dropbox, OneDrive, Google Drive): la sincronización puede dañar el archivo. Cierra el proyecto antes de que se sincronice.
- Si se codifica en equipo, que cada persona configure su nombre en **qda.user**. Las frecuencias y la matriz se pueden agrupar por codificador para comparar.
- Los proyectos pueden contener datos personales de participantes. Guárdalos en lugares con acceso restringido y sigue lo que pida tu comité de ética y la normativa de protección de datos que te aplique.

## 16. Ajustes

En **Archivo → Preferencias → Configuración**, busca «qda»:

| Ajuste | Para qué |
| --- | --- |
| `qda.user` | Nombre con que se registran tus codificaciones. Vacío usa el usuario del sistema |
| `qda.rscriptPath` | Ruta de `Rscript` (en Windows, `Rscript.exe`) si Codifica no encuentra R |
| `qda.sessionSync.mode` | Cómo se actualiza `segmentos` en la consola de R. `manual` muestra un botón en la barra de estado en vez de hacerlo solo |

## 17. Problemas frecuentes

**«No se encontró R» o el proyecto no abre.** Instala R desde CRAN y reinicia Positron. Si R está en un lugar poco habitual, indica la ruta de `Rscript` en `qda.rscriptPath`. En Windows suele ser `C:\Program Files\R\R-4.x.x\bin\Rscript.exe`.

**La instalación del paquete R falla.** Revisa la conexión a internet (descarga dependencias de CRAN) y vuelve a intentar con **QDA: Instalar o actualizar el paquete R codifica**. El mensaje de error completo queda en el panel **Salida**, canal «CAQDAS».

**Un PDF no se importa o queda vacío.** Es un escaneo sin texto. Pásalo por OCR antes de importarlo.

**Un video o audio no se reproduce.** Positron no reproduce H.264 ni AAC. Instala el paquete R `av` (el visor lo ofrece) y vuelve a importar el archivo; se convertirá a WebM u Ogg.

**«Función aún no disponible en esta versión del núcleo».** El paquete R instalado es más antiguo que la extensión. Actualízalo con **QDA: Instalar o actualizar el paquete R codifica**.

**El objeto `segmentos` no aparece en la consola.** Abre una consola de R en Positron antes de abrir el proyecto, o usa el comando **QDA: Actualizar objeto segmentos en la consola de R**.

Si encuentras un error, avísanos con un *issue* en el repositorio, siguiendo la [guía de contribución](../CONTRIBUTING.md).
