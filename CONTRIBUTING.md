# Cómo contribuir a Codifica

Gracias por querer mejorar Codifica. Se aceptan informes de errores, ideas, correcciones de la documentación, traducciones y código. No hace falta programar para ayudar: probar el programa con datos reales y contar qué no se entiende ya es una contribución valiosa.

El proyecto se trabaja en español. Si prefieres escribir en inglés o portugués, también se responde.

## Informar un error

Abre un *issue* en el repositorio con:

1. Qué hiciste, paso a paso.
2. Qué esperabas y qué pasó (copia el mensaje de error completo).
3. Versiones: Codifica (vista Extensiones), Positron (Ayuda → Acerca de), R (`R.version.string`) y sistema operativo.
4. El registro del panel **Salida**, canal «CAQDAS», si el error tiene que ver con abrir proyectos o instalar el paquete R.

**No adjuntes proyectos `.qda` ni fragmentos de entrevistas reales**: pueden tener datos personales de participantes. Si el error solo aparece con ciertos datos, intenta reproducirlo con el proyecto de ejemplo (**Crear proyecto de ejemplo**) o con un texto inventado.

## Proponer una función

Abre un *issue* que cuente qué quieres lograr en tu análisis y cómo lo haces hoy (en otro programa o a mano). Es más útil «necesito comparar cómo codificaron dos personas la misma entrevista» que «agregar un botón de kappa». Para cambios grandes, conversemos en el *issue* antes de escribir código.

## Preparar el entorno

Necesitas R 4.1 o más nuevo, Node.js 22 o más nuevo y Positron (o VS Code, para lo que no usa la API de Positron).

```sh
git clone https://github.com/javierverabravo89/caqdas-positron.git
cd caqdas-positron

# Paquete R
cd r
Rscript -e 'install.packages(c("DBI", "RSQLite", "jsonlite", "httpuv", "openssl", "blob", "uuid", "testthat", "withr", "roxygen2"))'
Rscript -e 'testthat::test_local()'
cd ..

# Extensión
cd extension
npm ci
npm test
```

Para ver la interfaz sin R: `npm run build && node scripts/vista-previa.js` y abre http://127.0.0.1:7300/ en el navegador. Para probar la extensión dentro de Positron, `npm run package` genera el `.vsix`; instálalo con **Extensiones → … → Instalar desde VSIX…**.

## Cómo está organizado

| Carpeta | Qué hay |
| --- | --- |
| `r/` | Paquete R `codifica`: proyectos `.qda` en SQLite, importación, análisis y servidor JSON-RPC. Ver [r/README.md](r/README.md) |
| `extension/` | Extensión de Positron en TypeScript, con un núcleo simulado para trabajar sin R. Ver [extension/LEEME.md](extension/LEEME.md) |
| `contract/` | Contrato entre las dos partes (OpenRPC), con ejemplos y respuestas grabadas del núcleo. Ver [contract/LEEME.md](contract/LEEME.md) |
| `referencia/` | Proyecto sintético que usan las pruebas de ambas partes |
| `scripts/` | Versión única y construcción de los instalables |
| `docs/` | Documentación para usuarios |

La regla central es el **contrato**: la extensión solo habla con el núcleo por los métodos de `contract/`. Si un cambio necesita un método nuevo o cambia uno existente, primero se cambia el contrato, luego el núcleo R (con su respuesta grabada, `qda_record_responses()`) y el simulador de la extensión, y las pruebas de ambas partes validan contra el mismo documento.

## Normas para el código

- **R**: funciones públicas con prefijo `qda_` y documentación roxygen en español; `devtools::document()` (o `roxygen2::roxygenise()`) antes de hacer commit. Las cadenas no ASCII dentro de `r/R/` van como `\uXXXX` para que `R CMD check` no se queje. Sin dependencias nuevas en `Imports` salvo que sean imprescindibles; lo opcional va en `Suggests` y se comprueba con `requireNamespace()`.
- **Extensión**: TypeScript estricto en `src/`, JavaScript sin compilar en `media/` (una página por panel). Las páginas no cargan nada de internet: la política de seguridad solo permite archivos de la propia extensión.
- **Posiciones de texto**: el contrato cuenta en puntos de código Unicode; el editor, en UTF-16. Toda conversión pasa por `extension/src/positions.ts`.
- **Esquema de datos**: los cambios a la base `.qda` van como una migración nueva en `r/inst/migraciones/`, nunca editando una existente.
- **Textos de la interfaz**: en español, frases completas, sin jerga técnica cuando hay una palabra común.

## Enviar un cambio

1. Crea una rama desde `main`.
2. Haz el cambio con sus pruebas. Un error corregido lleva una prueba que fallaba antes.
3. Corre las pruebas de la parte que tocaste (`testthat::test_local()` en `r/`, `npm test` en `extension/`).
4. Si el cambio se nota para quien usa el programa, agrega una línea en [CAMBIOS.md](CAMBIOS.md) y, si corresponde, actualiza [docs/guia-de-uso.md](docs/guia-de-uso.md).
5. Abre un *pull request* que explique qué cambia y por qué. La integración continua corre `R CMD check --as-cran`, las pruebas de la extensión y la construcción de los instalables; tiene que quedar en verde.

No cambies la versión en tus *pull requests*: se fija al sacar una versión (`node scripts/version.js`).

## Licencia

Al contribuir aceptas que tu aporte se distribuya con la licencia MIT del proyecto.

## Cómo citar

Si usas Codifica en una investigación, la forma de citarlo está en [CITATION.cff](CITATION.cff) y, desde R, en `citation("codifica")`.
