# Codifica

Análisis cualitativo de datos (CAQDAS) dentro de Positron, sin escribir código.

Importa entrevistas, documentos, planillas, imágenes, audio y video; codifícalos con el mouse; escribe memos; compara por casos y variables; y explora los resultados con frecuencias, coocurrencias, matrices, redes de códigos, nubes de palabras y mapas conceptuales. Todo queda en tu computador, en un archivo de proyecto `.qda`, y lo codificado está disponible como tabla en la consola de R para seguir analizando con código si quieres.

## Qué puedes hacer

- **Importar** Word, LibreOffice, RTF, HTML, Markdown, texto, PDF con texto, subtítulos (.srt, .vtt), planillas (.csv, .xlsx), imágenes, audio y video.
- **Codificar** fragmentos de texto, regiones de imágenes e intervalos de audio y video, con transcripción sincronizada.
- **Organizar** un libro de códigos jerárquico con colores y definiciones, casos con variables, y memos.
- **Recuperar y buscar** lo codificado por código, fuente, caso o texto.
- **Analizar** con frecuencias, coocurrencias, matriz de códigos, red de códigos y palabras, y volver con un clic a los fragmentos que hay detrás de cada número.
- **Dibujar** mapas conceptuales con códigos, fuentes, casos, memos e ideas libres.
- **Exportar** tablas a CSV o Excel, gráficos a PNG o SVG, y el libro de códigos en formato REFI-QDA (.qdc).
- **Seguir en R**: cada análisis muestra el código R que lo produce, y el objeto `segmentos` se mantiene al día en la consola.

## Requisitos

- [Positron](https://positron.posit.co/).
- [R](https://cran.r-project.org/) 4.1 o más nuevo. La extensión trae el paquete R `codifica` y lo instala con un clic la primera vez.

## Para empezar

1. Abre el ícono **CAQDAS** en la barra de actividades.
2. Pulsa **Crear proyecto de ejemplo** para conocer la interfaz, o **Nuevo proyecto** para empezar con tus datos.
3. Si aparece el aviso del paquete R, pulsa **Instalar**.

La guía completa está en [docs/guia-de-uso.md](https://github.com/javierverabravo89/caqdas-positron/blob/main/docs/guia-de-uso.md).

## Privacidad

Codifica no envía datos a internet. Solo se conecta a CRAN cuando instalas el paquete R o sus dependencias. El núcleo R escucha únicamente en tu propio computador (127.0.0.1) y pide una clave que la extensión genera en cada sesión.

## Licencia

MIT. Documentación para desarrollar: [LEEME.md](LEEME.md).
