# Lista para publicar

Este documento reúne lo que falta para publicar Codifica y en qué orden. **Nada de esto ocurre solo**: cada paso es una decisión del mantenedor. Hoy el repositorio es privado y la extensión tiene `"private": true`, que impide subirla por error.

Orden propuesto, de menor a mayor compromiso:

1. Versión preliminar en GitHub (repositorio público y release con los instalables).
2. Open VSX (extensión) y r-universe (paquete R).
3. CRAN.

## Ya preparado

| Qué | Dónde |
| --- | --- |
| Versión única para las dos partes | `node scripts/version.js X.Y.Z`; también actualiza `CITATION.cff` |
| Instalables reproducibles y sumas SHA-256 | `scripts/empaquetar.sh`, CI `instalables.yml` |
| Borrador de release al etiquetar `vX.Y.Z` | CI `instalables.yml` |
| Notas de versión | [CAMBIOS.md](../CAMBIOS.md) |
| Guía de uso | [docs/guia-de-uso.md](guia-de-uso.md) |
| Guía de contribución | [CONTRIBUTING.md](../CONTRIBUTING.md) |
| Cómo citar | [CITATION.cff](../CITATION.cff) (GitHub) y `r/inst/CITATION` (`citation("codifica")`) |
| Licencia MIT | `r/LICENSE`, `extension/LICENSE` |
| Ícono de la extensión (PNG 128 × 128) | `extension/media/logo.png`, fuente en `logo.svg` |
| Metadatos de la extensión | `extension/package.json`: autor, ícono, página, *issues*, palabras clave |
| `DESCRIPTION` en inglés, con `URL` y `BugReports` | `r/DESCRIPTION` (la documentación de las funciones sigue en español, `Language: es`) |
| Comentarios para CRAN | `r/cran-comments.md` (excluido del tarball) |

## Antes de cualquier publicación

- [ ] Probar el `.vsix` en Positron real en Windows, macOS y Linux: instalar, crear el proyecto de ejemplo, importar un .docx, codificar, abrir un análisis.
- [ ] Fusionar los *pull requests* pendientes a `main`.
- [ ] Revisar que el correo del mantenedor en `r/DESCRIPTION` (`Authors@R`, rol `cre`) sea uno que se lee: CRAN escribe ahí y no acepta direcciones *noreply*.
- [ ] Decidir si agregar ORCID al autor: `comment = c(ORCID = "0000-...")` en `Authors@R` y `orcid:` en `CITATION.cff`.
- [ ] Revisar que las capturas de `docs/img/` correspondan a la versión que se publica.

## 1. Versión preliminar en GitHub

- [ ] Hacer público el repositorio (Settings → General → Danger Zone → Change visibility).
- [ ] Activar Issues y, si se quiere, Discussions.
- [ ] `node scripts/version.js X.Y.Z`, entrada en `CAMBIOS.md`, fusionar a `main`, etiquetar `vX.Y.Z` y empujar la etiqueta.
- [ ] Revisar el borrador de release que deja la CI y publicarlo, marcado como *pre-release* mientras la versión sea 0.x.
- [ ] Opcional: conectar el repositorio con Zenodo antes de publicar el release, para que cada versión reciba un DOI. Agregar después el DOI a `CITATION.cff` y a `r/inst/CITATION`.

## 2. Open VSX y r-universe

**Open VSX** (registro de extensiones que usa Positron):

- [ ] Crear cuenta en https://open-vsx.org con GitHub y firmar el acuerdo de publicación (Eclipse Foundation).
- [ ] Crear el *namespace* con el nombre del `publisher` de `extension/package.json`: `npx ovsx create-namespace <publisher> -p <token>`.
- [ ] Quitar `"private": true` de `extension/package.json` (y solo de ahí; `extension/poc/` no se publica).
- [ ] Construir con `scripts/empaquetar.sh` y publicar el `.vsix` ya construido: `npx ovsx publish dist/codifica-X.Y.Z.vsix -p <token>`. Así lo publicado tiene los mismos bytes que el release.
- [ ] Opcional: pedir la verificación del *namespace* (insignia de publicador verificado).

**r-universe** (paquetes R desde GitHub, con binarios para Windows y macOS):

- [ ] Crear el repositorio `<cuenta>.r-universe.dev` en la cuenta de GitHub con un archivo `packages.json`:
  ```json
  [{ "package": "codifica", "url": "https://github.com/javierverabravo89/caqdas-positron", "subdir": "r" }]
  ```
- [ ] Instalar la app de GitHub de r-universe en esa cuenta. Se instala luego con `install.packages("codifica", repos = c("https://<cuenta>.r-universe.dev", "https://cloud.r-project.org"))`.

## 3. CRAN

- [ ] `R CMD check --as-cran` sin errores ni advertencias en el tarball de `scripts/empaquetar.sh`, también con R-devel en win-builder (`devtools::check_win_devel()`) y en R-hub (`rhub::rhub_check()`).
- [ ] Completar `r/cran-comments.md` con esos resultados.
- [ ] Revisar las URL de `DESCRIPTION` y de la documentación con `urlchecker::url_check("r")`: deben responder, así que el repositorio tiene que ser público.
- [ ] Ejemplos: los que abren el servidor o tardan más de unos segundos van en `\donttest{}`; ninguno escribe fuera de `tempdir()`.
- [ ] Enviar en https://cran.r-project.org/submit.html y confirmar el correo que llega al mantenedor.
- [ ] Cuando esté en CRAN, la extensión puede seguir trayendo su propia copia del paquete; conviene que la versión de la extensión no se adelante a la de CRAN.

## Datos pendientes

| Dato | Dónde va | Estado |
| --- | --- | --- |
| `publisher` de Open VSX | `extension/package.json` | `codifica` (elegido por Javier el 2026-11-30); falta crear el *namespace* |
| Correo del mantenedor | `r/DESCRIPTION` | Gmail de Javier (elegido el 2026-11-30) |
| ORCID (opcional) | `r/DESCRIPTION`, `CITATION.cff`, `r/inst/CITATION` | Sin definir |
| DOI de Zenodo (opcional) | `CITATION.cff`, `r/inst/CITATION`, `README.md` | Sin definir |
