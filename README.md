# Codifica: análisis cualitativo abierto para R y Positron

Codifica es un programa abierto de análisis cualitativo de datos (CAQDAS) que funciona dentro de [Positron](https://positron.posit.co/). Se importan entrevistas, documentos, planillas, imágenes, audio y video; se codifican con el mouse; y los resultados quedan como tablas de R para seguir analizando con código, si se quiere.

Tiene dos partes que se instalan juntas:

| Parte | Carpeta | Qué hace |
| --- | --- | --- |
| Extensión de Positron | [`extension/`](extension/LEEME.md) | La interfaz: paneles, visor de fuentes, codificación, análisis y gráficos, sin escribir código |
| Paquete R `codifica` | [`r/`](r/README.md) | El núcleo: guarda cada proyecto en un archivo `.qda` (SQLite), importa formatos, calcula los análisis y atiende a la extensión |

La extensión y el paquete se comunican por el contrato de [`contract/`](contract/LEEME.md) (JSON-RPC 2.0 sobre HTTP local, solo en tu computador).

## Documentación

- [Guía de uso](docs/guia-de-uso.md): instalación, primer recorrido y cada función, paso a paso, para quien analiza datos sin programar.
- [Cómo contribuir](CONTRIBUTING.md): informar errores, proponer funciones y preparar el entorno de desarrollo.
- [Lista para publicar](docs/publicar.md): lo que falta para GitHub, Open VSX, r-universe y CRAN.

## Instalación

Necesitas [R](https://cran.r-project.org/) 4.1 o más nuevo y Positron.

1. Descarga los dos archivos de la versión (por ahora se entregan a mano o desde la pestaña *Actions* del repositorio, artefacto `instalables-<versión>`):
   - `codifica-<versión>.vsix`, la extensión, que ya trae el paquete R adentro;
   - `codifica_<versión>.tar.gz`, el paquete R por separado, por si quieres instalarlo a mano.
2. En Positron: vista **Extensiones** → menú `…` → **Instalar desde VSIX…** → elige el `.vsix`.
3. Abre la barra lateral **CAQDAS** y elige **Crear proyecto de ejemplo** o **Nuevo proyecto**. Si el paquete R no está instalado, o es más antiguo que el que trae la extensión, aparece un aviso con el botón **Instalar**. La extensión lo instala en tu biblioteca personal de R (no pide permisos de administrador) y baja de CRAN las dependencias que falten. La primera vez tarda unos minutos.

También puedes instalar o actualizar el paquete cuando quieras con el comando **QDA: Instalar o actualizar el paquete R codifica** (Ctrl+Mayús+P).

Si la extensión no encuentra R, indica la ruta de `Rscript` (en Windows, `Rscript.exe`) en el ajuste **qda.rscriptPath**. Para mirar la interfaz sin R está **Abrir proyecto de referencia (servidor simulado, sin R)**.

### Instalar el paquete R a mano

```r
install.packages(c("DBI", "RSQLite", "jsonlite", "httpuv", "openssl", "blob", "uuid"))
install.packages("codifica_0.1.1.tar.gz", repos = NULL, type = "source")
```

El paquete es solo código R, así que en Windows no necesita Rtools. Algunos formatos usan paquetes opcionales: `pdftools` para PDF, `readxl` para Excel, `xml2` para REFI-QDA, `av` para convertir audio y video; Word, ODT, RTF y HTML necesitan Pandoc, que Positron ya trae con Quarto. La extensión avisa cuál falta cuando hace falta.

### Comprobar los archivos

Cada versión trae `SHA256SUMS`. En una terminal, en la carpeta de los archivos:

```sh
sha256sum -c SHA256SUMS                     # Linux
shasum -a 256 -c SHA256SUMS                 # macOS
Get-FileHash codifica-0.1.1.vsix     # Windows (PowerShell), comparar a ojo
```

## Para desarrollar

| Tarea | Cómo |
| --- | --- |
| Ver y fijar la versión (una sola para las dos partes) | `node scripts/version.js` y `node scripts/version.js 0.2.0` |
| Construir los instalables en `dist/` | `scripts/empaquetar.sh` (corre `R CMD check --as-cran`; `--sin-check` lo salta) |
| Pruebas del paquete R | `cd r && Rscript -e 'testthat::test_local()'` |
| Pruebas de la extensión | `cd extension && npm ci && npm test` |

`scripts/empaquetar.sh` fija las fechas internas con `SOURCE_DATE_EPOCH` (la del último commit) y arma el tarball con orden y dueños fijos, así que el mismo commit da los mismos bytes. La CI lo comprueba.

### Integración continua

| Flujo | Cuándo | Qué hace |
| --- | --- | --- |
| `r-check.yml` | Cambios en `r/` | Documentación al día, `R CMD check --as-cran` y pruebas contra `contract/` y `referencia/` |
| `extension.yml` | Cambios en `extension/` | Compila y prueba la extensión contra el contrato y el simulador |
| `instalables.yml` | PR, `main`, etiquetas `v*` y a mano | Versión única, construye `dist/`, prueba la extensión con el núcleo real, repite el build y compara los bytes, instala en Windows como lo hace la extensión y prueba el núcleo ahí. Con una etiqueta `vX.Y.Z` deja un **borrador** de release con los archivos |

### Sacar una versión

1. `node scripts/version.js X.Y.Z` y una entrada `## X.Y.Z` en [CAMBIOS.md](CAMBIOS.md).
2. Commit, fusión a `main`, y etiqueta `vX.Y.Z` (`git tag vX.Y.Z && git push origin vX.Y.Z`).
3. La CI deja el borrador de release. Publicarlo, y subir la extensión a Open VSX o el paquete a CRAN o r-universe, son decisiones aparte: nada de eso ocurre solo. Los pasos están en [docs/publicar.md](docs/publicar.md).

## Cómo citar

Si usas Codifica en una investigación, cítalo con los datos de [CITATION.cff](CITATION.cff) (GitHub los muestra en «Cite this repository») o, desde R, con `citation("codifica")`.

## Licencia

MIT. Ver [`r/LICENSE`](r/LICENSE) y [`extension/LICENSE`](extension/LICENSE).
