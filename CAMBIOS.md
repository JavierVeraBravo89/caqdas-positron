# Cambios

Una sola versión para la extensión y el paquete R. Cada entrada `## X.Y.Z` es la nota del borrador de release de esa etiqueta.

## 0.1.1

Une en una sola rama todo lo construido hasta ahora. Es la versión para la primera prueba en un Positron real.

- Los instalables traen ahora el editor de mapas conceptuales y las relaciones entre códigos, que en los archivos 0.1.0 entregados no venían.
- Sin cambios de esquema ni de contrato.
- Documentación: guía de uso para quien analiza sin programar, guía de contribución, cómo citar (`CITATION.cff` y `citation("codifica")`) y lista de pasos para publicar.

## 0.1.0

Primera versión que se entrega como par de instalables. El paquete R se llama ahora `codifica` (antes `caqdas`, provisional) y la extensión, «Codifica»; las funciones mantienen el prefijo `qda_`.

- Núcleo R: proyectos `.qda` en SQLite con migraciones; importación de texto, Word, ODT, RTF, HTML, PDF, subtítulos, planillas y libros de códigos REFI-QDA (`.qdc`); libro de códigos jerárquico; codificación de tramos, regiones de imagen e intervalos de audio y video; casos y variables; memos; mapas conceptuales y relaciones entre códigos; frecuencias, coocurrencias, matriz, red de códigos y palabras; servidor JSON-RPC local con el contrato 0.2.
- Extensión: interfaz sin código en Positron (inicio, fuentes, libro de códigos, memos, casos y variables, recuperar y buscar, análisis con gráficos), visor multimedia con transcripción sincronizada, editor de mapas conceptuales, simulador sin R.
- Distribución: el `.vsix` trae el paquete R y lo instala o actualiza con un clic (comando «QDA: Instalar o actualizar el paquete R codifica»), build reproducible con `scripts/empaquetar.sh` y CI que construye, compara bytes entre dos builds y prueba la instalación en Windows.
