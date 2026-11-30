# Cambios

Una sola versión para la extensión y el paquete R. Cada entrada `## X.Y.Z` es la nota del borrador de release de esa etiqueta.

## 0.1.2

Resultado de la prueba con un proyecto de tamaño real: 50 entrevistas sintéticas de unas 9.000 palabras, 90 códigos y unas 5.300 codificaciones (ver `evaluacion/proyecto-grande/`).

- Análisis más rápidos con los mismos resultados: coocurrencia de 9 s a 0,6 s, red de códigos de 11 s a 1,2 s, matriz de 1,2 s a 0,3 s y tabla de segmentos de 1,1 s a 0,3 s. Las respuestas a la extensión también: la red pasa de 10,9 s a 1,1 s y la tabla completa de segmentos de 2,5 s a 0,5 s, con el JSON idéntico byte a byte. Exportar a texto plano baja de 10 s a 0,7 s con los mismos archivos.
- Copias seguras con el proyecto abierto: cada cambio pasa al archivo `.qda` al guardarse. Antes, copiar solo el `.qda` (Explorador de Windows, OneDrive, Dropbox) mientras el proyecto seguía abierto podía dejar fuera los últimos cambios, o el proyecto entero si era nuevo.
- Respaldos: al abrir un proyecto se guarda una copia en la carpeta `<proyecto>-respaldos/` si la última tiene más de un día, y se conservan las 5 más recientes (opciones `codifica.respaldos` y `codifica.respaldo_horas`). `qda_backup()` hace un respaldo en el momento y `qda_backups()` los lista. Un respaldo se abre como cualquier proyecto.
- Requiere RSQLite 2.2.5 o más nuevo (de 2021).
- Sin cambios de esquema ni de contrato.

## 0.1.1

Une en una sola rama todo lo construido hasta ahora. Es la versión para la primera prueba en un Positron real.

- Los instalables traen ahora el editor de mapas conceptuales y las relaciones entre códigos, que en los archivos 0.1.0 entregados no venían.
- Sin cambios de esquema ni de contrato.

## 0.1.0

Primera versión que se entrega como par de instalables. El paquete R se llama ahora `codifica` (antes `caqdas`, provisional) y la extensión, «Codifica»; las funciones mantienen el prefijo `qda_`.

- Núcleo R: proyectos `.qda` en SQLite con migraciones; importación de texto, Word, ODT, RTF, HTML, PDF, subtítulos, planillas y libros de códigos REFI-QDA (`.qdc`); libro de códigos jerárquico; codificación de tramos, regiones de imagen e intervalos de audio y video; casos y variables; memos; mapas conceptuales y relaciones entre códigos; frecuencias, coocurrencias, matriz, red de códigos y palabras; servidor JSON-RPC local con el contrato 0.2.
- Extensión: interfaz sin código en Positron (inicio, fuentes, libro de códigos, memos, casos y variables, recuperar y buscar, análisis con gráficos), visor multimedia con transcripción sincronizada, editor de mapas conceptuales, simulador sin R.
- Distribución: el `.vsix` trae el paquete R y lo instala o actualiza con un clic (comando «QDA: Instalar o actualizar el paquete R codifica»), build reproducible con `scripts/empaquetar.sh` y CI que construye, compara bytes entre dos builds y prueba la instalación en Windows.
