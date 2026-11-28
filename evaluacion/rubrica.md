# Rúbrica de evaluación

Compuerta de cada iteración. Una dimensión obligatoria en rojo bloquea el cierre. Lo que no se midió se informa como «no medido», nunca como cumplido.

Línea base inicial (2026-11-28): no hay código, todas las dimensiones están en «no medido». La primera iteración que mida una dimensión fija su línea base.

| Dimensión | Qué se mide | Cómo | Umbral | Obligatoria desde |
| --- | --- | --- | --- | --- |
| Corrección | Pruebas unitarias y chequeo del paquete | `devtools::test()` y `R CMD check` | 0 fallas, 0 errores, 0 advertencias | Fase 1 |
| Integridad de datos | Ida y vuelta archivo ↔ R | Cargar `referencia/`, exportar a texto plano, reimportar, comparar tabla por tabla | Idéntico campo a campo | Fase 1 |
| Posiciones | Texto recuperado de cada tramo | Para cada fila de `codificacion_de_referencia.csv`, el texto de `[inicio, fin)` es igual a la columna `texto` | 26 de 26, incluida `X01-caracteres.txt` | Fase 1 |
| Migraciones | Archivos de versiones anteriores | Cada proyecto fijo en `tests/fixtures/vNNN/` migra a la versión actual; correr dos veces da lo mismo; una falla simulada deja el original intacto | Todas pasan | Primera migración después de la 001 |
| Integración con R | Criterio de éxito del plan | Tres líneas: cargar el paquete, abrir el proyecto, pedir segmentos | Devuelve una tabla con 26 filas y las columnas del contrato | Fase 1 |
| Contrato | Respuestas del servidor | Cada método validado contra `protocolo/qda-rpc.openrpc.json` | 20 de 20 métodos conformes | Fase 1 |
| Usabilidad | Tarea de referencia (abajo) | Una persona la completa en Positron; se registran tiempo, pasos y errores | Sin errores bloqueantes; tiempo y pasos no empeoran más de 10 % respecto de la línea base | Fase 2 |
| Rendimiento | Latencia con proyecto grande | Proyecto generado de 100 documentos y 5.000 segmentos; mediana de 20 repeticiones | `source.get` y `coding.add` bajo 200 ms; `segments.query` sin filtros bajo 1 s | Fase 2 |
| Consola ocupada | El panel responde mientras R trabaja | Ejecutar `Sys.sleep(30)` en la consola y aplicar un código en el panel | La codificación se guarda antes de que termine la espera | Fase 2 |
| Instalabilidad | Instalación en limpio | Positron recién instalado, sin el paquete | Abre el proyecto de referencia siguiendo solo la guía | Fase 3 |
| Interoperabilidad | REFI-QDA | Validación contra el esquema oficial; apertura en una herramienta externa | Valida; códigos y segmentos correctos en la herramienta externa | Fase 4 |
| IA | Acuerdo con la codificación de referencia | Kappa por código, precisión, exhaustividad, tasa de aceptación | Se fijan al abrir la fase 5 | Fase 5 |

Los umbrales de rendimiento y de usabilidad son una propuesta inicial; se ajustan con la primera medición real y el ajuste se registra en `docs/decisiones/`.

## Tarea de referencia

Con el proyecto sintético de `referencia/`:

1. Crear un proyecto e importar las cinco fuentes.
2. Crear el libro de códigos de `libro_de_codigos.csv`, con su jerarquía.
3. Codificar E01 completa según `codificacion_de_referencia.csv` (7 codificaciones).
4. Renombrar el código «Costo» a «Costo de bolsillo» y moverlo bajo «Acceso».
5. Escribir un memo vinculado al código «Trato que aleja».
6. Recuperar todos los segmentos de «Emociones» y abrir uno en su documento.
7. Desde la consola de R, obtener la tabla de segmentos y contar por código.
