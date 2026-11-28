# Extensión de Positron

Panel de codificación cualitativa. Habla con el núcleo R por el contrato de `../contract/qda-rpc.openrpc.json` (JSON-RPC 2.0 sobre HTTP local). Mientras el núcleo no esté, trabaja contra un servidor simulado en memoria que implementa los 20 métodos.

## Estructura

| Ruta | Qué hay |
| --- | --- |
| `src/extension.ts` | Activación, comandos y paneles |
| `src/rpc/` | Tipos del contrato y cliente JSON-RPC |
| `src/positions.ts` | Conversión entre puntos de código (contrato) y UTF-16 (editor), ítem X3 |
| `src/core/process.ts` | Lanza `Rscript -e "caqdas::qda_serve()"`, espera la línea `qda-ready` y verifica el protocolo (X2, primera versión) |
| `src/views/document.ts` | Visor de fuentes con tramos resaltados por código, y conversión de la selección a posiciones del contrato (X4 y X5, primera versión) |
| `src/positron/sessionSync.ts` | Único punto que usa la API de Positron: refresca `segmentos` en la consola de R. Si la API no está, muestra un botón |
| `src/mock/` | Núcleo simulado: `store.ts` (los 20 métodos en memoria), `server.ts` (transporte HTTP), `reference.ts` (carga `../referencia/`), `cli.ts` |
| `src/views/` | Paneles «Fuentes» y «Libro de códigos» |
| `test/` | Pruebas con `node --test` |
| `poc/` | Prueba de concepto del modo silencioso de `executeCode` (ítem B3), extensión aparte |

## Uso

```sh
npm ci
npm test                 # compila y corre las pruebas
npm run mock             # servidor simulado en la terminal, con el proyecto de referencia
npm run package          # genera caqdas-positron-<versión>.vsix con referencia/ incluida
```

En Positron: instalar el `.vsix` (Extensiones → … → Instalar desde VSIX), abrir la barra lateral «CAQDAS» y elegir «Crear proyecto de ejemplo» (necesita el paquete `caqdas` instalado en R) o «usar el simulador» (sin R). Una fuente se abre con un clic; se codifica seleccionando texto y usando «QDA: Codificar selección…» (Ctrl+Alt+C).

`test/core.test.ts` prueba de punta a punta con el núcleo R real si encuentra `Rscript` con `caqdas` instalado (o `QDA_RSCRIPT`); si no, se omite.

Las pruebas buscan `contract/` y `referencia/` en la raíz del repositorio. Si están en otra parte, `QDA_REPO_ROOT=/ruta npm test`.

## Lo que comprueban las pruebas

- La lista de métodos, cuáles escriben y los códigos de error coinciden con el contrato.
- Un recorrido que llama a los 20 métodos contra el servidor simulado y valida cada respuesta con el esquema de resultado del contrato (Ajv), y cada error con `ErrorData` y su código numérico.
- Los largos de las cinco fuentes coinciden con `referencia/fuentes.csv` en puntos de código, UTF-16 y bytes.
- Las 26 codificaciones de referencia recortan exactamente su texto, incluida la fuente de caracteres difíciles.
- Ida y vuelta puntos de código ↔ UTF-16 en cada posición de `X01-caracteres.txt`, y redondeo cuando una posición cae dentro de un emoji.

## Reglas acordadas con el núcleo

El contrato no fija estas reglas; el simulador sigue lo acordado con el hilo del núcleo R el 2026-11-28:

1. `code.list` y `code.move` devuelven el árbol completo: las raíces, cada una con sus hijos en `children`.
2. `code.delete` rechaza con `E_CONFLICT` un código que tiene subcódigos vigentes.
3. `code.merge` pasa los subcódigos al destino. Si un tramo ya tenía ambos códigos, borra la codificación duplicada; `moved` cuenta solo las reapuntadas.
4. `search.text` con `ignore_case` compara en minúsculas, sin coincidencias solapadas.
5. `project.changes` da `full_reload: true` solo si `since` es mayor que la revisión actual; el registro no se compacta.
6. `coding.add` con el mismo tramo y el mismo código da `E_CONFLICT` con `details.coding_guid`; sobre un código con `is_codable: false` da `E_VALIDATION`.

Arranque del servidor real (para X2): `Rscript -e "caqdas::qda_serve()"` con `QDA_TOKEN` (16 caracteres o más) en el entorno; escucha en 127.0.0.1 con puerto aleatorio y escribe en stdout una línea `{"event":"qda-ready","port":N,"protocol":"0.1.0","pid":N,"package_version":"..."}`. `rpc.discover` devuelve el documento OpenRPC para verificar la versión.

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
