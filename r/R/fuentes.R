# Importar texto (N4) y leer fuentes.

#' Texto canónico de un archivo
#'
#' Decodifica UTF-8, quita el BOM y normaliza los saltos de línea a LF.
#' @param bytes Vector `raw`.
#' @return Texto en UTF-8, o `NULL` si los bytes no son UTF-8 válido.
#' @keywords internal
#' @noRd
canonical_text <- function(bytes) {
  if (length(bytes) >= 3 && identical(bytes[1:3], as.raw(c(0xef, 0xbb, 0xbf)))) bytes <- bytes[-(1:3)]
  if (any(bytes == as.raw(0))) return(NULL)
  txt <- rawToChar(bytes)
  Encoding(txt) <- "UTF-8"
  if (!validUTF8(txt)) return(NULL)
  txt <- gsub("\r\n", "\n", txt, fixed = TRUE)
  txt <- gsub("\r", "\n", txt, fixed = TRUE)
  enc2utf8(txt)
}

text_sha256 <- function(txt) {
  as.character(unclass(as.character(openssl::sha256(charToRaw(enc2utf8(txt))))))
}

#' Importar archivos como fuentes
#'
#' Importa texto plano, Markdown, Word (`.docx`), OpenDocument (`.odt`), RTF,
#' HTML, PDF con capa de texto y subtítulos (`.srt`, `.vtt`). Word, ODT, RTF
#' y HTML se convierten con Pandoc (el que trae Quarto en Positron, o el que
#' indique `options(codifica.pandoc = ...)`); PDF, con el paquete 'pdftools'.
#' El texto se guarda en forma canónica (UTF-8, saltos LF, sin BOM) junto con
#' su `sha256`; el archivo original se guarda tal cual.
#'
#' Si falta Pandoc o 'pdftools' para algún archivo, no se importa ninguno y
#' el error es `E_MISSING_DEPENDENCY`, con instrucciones en `details`.
#'
#' Con `format = "auto"` también importa imágenes (PNG, JPEG, GIF, WebP, BMP),
#' audio (MP3, WAV, Ogg, Opus, FLAC, M4A) y video (MP4, WebM, Ogg, MOV). El
#' archivo se copia a la carpeta de medios del proyecto ([qda_media_dir()]).
#' Un audio o video se empareja con su transcripción: un archivo del mismo
#' lote con el mismo nombre (`entrevista.mp4` y `entrevista.vtt`) o, si no lo
#' hay, un `.vtt` o `.srt` con ese nombre en la misma carpeta. La
#' transcripción queda como texto de la fuente, y las marcas de tiempo de un
#' SRT o VTT, como puntos de sincronización ([qda_sync_points()]).
#'
#' @param paths Rutas de los archivos.
#' @param names Nombres de las fuentes; por omisión, el nombre del archivo.
#' @param format `"auto"` (por la extensión de cada archivo) o uno de
#'   `"txt"`, `"md"`, `"docx"`, `"odt"`, `"rtf"`, `"html"`, `"pdf"`,
#'   `"srt"`, `"vtt"`, que se aplica a todos.
#' @param case_guid GUID de un caso; si se indica, las fuentes importadas
#'   quedan como miembros de ese caso.
#' @return Lista con `imported` (tabla de fuentes importadas), `skipped`
#'   (tabla con `path` y `reason`) y `warnings` (tabla con `path` y
#'   `message`), invisible.
#' @export
qda_import_text <- function(paths, names = NULL, format = "auto", case_guid = NULL) {
  p <- current_project()
  if (!is.character(paths) || length(paths) == 0)
    qda_abort("E_VALIDATION", "'paths' debe ser un vector de rutas")
  if (is.null(names)) names <- basename(paths)
  if (length(names) != length(paths)) qda_abort("E_VALIDATION", "'names' debe tener el largo de 'paths'")
  if (!is.null(case_guid)) imp_case_live(p$con, case_guid)
  skipped <- data.frame(path = character(), reason = character(), stringsAsFactors = FALSE)
  warns <- data.frame(path = character(), message = character(), stringsAsFactors = FALSE)
  fmts <- vapply(paths, function(f) resolve_format(f, format) %||% NA_character_, "", USE.NAMES = FALSE)
  present <- file.exists(paths) & !dir.exists(paths)
  # Imagen, audio y video (etapa B): solo con format = "auto". Un medio se
  # empareja con su transcripción (mismo nombre), que no entra como fuente aparte.
  kinds <- if (identical(format %||% "auto", "auto")) vapply(paths, media_kind_of, "", USE.NAMES = FALSE)
           else rep(NA_character_, length(paths))
  kinds[!present] <- NA_character_
  pairs <- pair_transcripts(paths, kinds, fmts)
  # Las dependencias se revisan antes de leer nada: o se puede todo, o se avisa.
  need <- unique(fmts[present & !is.na(fmts) & is.na(kinds)])
  if (any(need %in% c("docx", "odt", "rtf", "html"))) require_pandoc(need[need %in% c("docx", "odt", "rtf", "html")][1])
  if ("pdf" %in% need && !has_pkg("pdftools"))
    missing_dependency("el paquete pdftools", "PDF", "Inst\u00e1lelo con install.packages(\"pdftools\").")
  todo <- list()
  for (k in seq_along(paths)) {
    f <- paths[k]
    fmt <- fmts[k]
    reason <- NULL
    if (pairs$used[k]) next
    if (!is.na(kinds[k])) {
      res <- tryCatch(prepare_media(p$con, f, kinds[k], pairs$partner[k], in_batch = pairs$partner[k] %in% paths),
                      error = function(e) if (inherits(e, "qda_error")) stop(e) else conditionMessage(e))
      if (is.character(res)) reason <- res
      else if (any(vapply(todo, function(t) identical(t$media$original_sha256, res$original_sha256), logical(1))))
        reason <- "repetida en esta importaci\u00f3n"
      if (!is.null(reason)) { skipped[nrow(skipped) + 1, ] <- list(f, reason); next }
      for (w in res$warnings) warns[nrow(warns) + 1, ] <- list(f, w)
      todo[[length(todo) + 1]] <- list(name = names[k], media = res)
      next
    }
    if (!present[k]) reason <- "no existe el archivo"
    else if (is.na(fmt)) reason <- unsupported_reason(f)
    if (is.null(reason)) {
      res <- tryCatch(convert_file(f, fmt),
                      error = function(e) if (inherits(e, "qda_error")) stop(e) else conditionMessage(e))
      if (is.character(res)) reason <- res
      else if (!nzchar(trimws(res$text))) reason <- if (fmt == "pdf") "el PDF no tiene capa de texto (posiblemente es un escaneo)" else "no tiene texto"
    }
    if (is.null(reason)) {
      txt <- res$text
      sha <- text_sha256(txt)
      dup <- DBI::dbGetQuery(p$con, "SELECT name FROM source WHERE sha256 = ? AND deleted_at IS NULL AND kind = 'text'",
                             params = list(sha))
      if (nrow(dup) > 0) reason <- sprintf("ya importada como '%s'", dup$name[1])
      else if (any(vapply(todo, function(t) identical(t$sha, sha), logical(1)))) reason <- "repetida en esta importaci\u00f3n"
    }
    if (!is.null(reason)) {
      skipped[nrow(skipped) + 1, ] <- list(f, reason)
      next
    }
    for (w in res$warnings) warns[nrow(warns) + 1, ] <- list(f, w)
    todo[[length(todo) + 1]] <- list(name = names[k], txt = txt, sha = sha, fmt = fmt, bytes = res$bytes)
  }
  guids <- character()
  if (length(todo) > 0) {
    copied <- new.env()
    copied$files <- character()
    ok <- FALSE
    # Si la escritura falla, los archivos ya copiados a la carpeta de medios se borran.
    on.exit(if (!ok) unlink(copied$files), add = TRUE)
    guids <- write_tx(function(ctx) {
      vapply(todo, function(t) {
        g <- if (!is.null(t$media)) insert_media_source(ctx, t$name, t$media, qda_media_dir(p$path), copied)
             else imp_insert_source(ctx, t$name, t$txt, t$fmt, t$bytes)
        if (!is.null(case_guid)) {
          imp_case_add_source(ctx, case_guid, g)
          imp_touch_case(ctx, case_guid)
        }
        g
      }, character(1))
    }, p)
    ok <- TRUE
  }
  src <- qda_sources()
  invisible(list(imported = src[match(guids, src$guid), , drop = FALSE], skipped = skipped, warnings = warns))
}

#' Fuentes del proyecto
#' @return Tabla con `guid`, `name`, `n_codepoints`, `n_codings` y
#'   `modified_at` de las fuentes vigentes.
#' @export
qda_sources <- function() {
  p <- current_project()
  df <- DBI::dbGetQuery(p$con,
    "SELECT s.guid, s.name, s.n_codepoints,
            (SELECT count(*) FROM coding c JOIN selection sel ON sel.guid = c.selection_guid
              WHERE sel.source_guid = s.guid AND c.deleted_at IS NULL AND sel.deleted_at IS NULL) AS n_codings,
            s.modified_at
     FROM source s WHERE s.deleted_at IS NULL ORDER BY s.name, s.created_at")
  df$n_codepoints <- as.integer(df$n_codepoints)
  df$n_codings <- as.integer(df$n_codings)
  df
}

source_row <- function(con, guid) {
  df <- DBI::dbGetQuery(con, "SELECT guid, name, description, plain_text, sha256, n_codepoints, created_by,
                                     created_at, modified_by, modified_at, kind, original_format
                              FROM source WHERE guid = ? AND deleted_at IS NULL", params = list(guid))
  if (nrow(df) == 0) qda_abort("E_NOT_FOUND", sprintf("No existe la fuente %s", guid), list(guid = guid))
  Encoding(df$plain_text) <- "UTF-8"
  df
}

#' Una fuente con su texto y sus tramos
#' @param guid GUID de la fuente.
#' @return Lista con los campos de la fuente, `text` y `selections`.
#' @export
qda_source <- function(guid) {
  p <- current_project()
  check_guid(guid, "guid")
  s <- source_row(p$con, guid)
  sels <- DBI::dbGetQuery(p$con, "SELECT guid FROM selection WHERE source_guid = ? AND deleted_at IS NULL
                                  ORDER BY kind DESC, start_pos, end_pos, start_ms, end_ms, y, x, created_at",
                          params = list(guid))$guid
  out <- list(
    guid = s$guid, name = s$name, description = nz(s$description), text = s$plain_text,
    sha256 = s$sha256, n_codepoints = as.integer(s$n_codepoints),
    selections = lapply(sels, function(g) selection_obj(p$con, g)),
    created_by = s$created_by, created_at = s$created_at,
    modified_by = s$modified_by, modified_at = s$modified_at
  )
  # Desde el esquema 2. Las fuentes de texto no cambian su respuesta de 0.1.
  if (!identical(s$kind, "text")) {
    out$kind <- s$kind
    out$original_format <- s$original_format
  }
  out
}

#' Texto de un tramo
#'
#' @param text Texto canónico.
#' @param start,end Posiciones en puntos de código, inicio 0, final exclusivo.
#' @return El texto del tramo.
#' @export
qda_span_text <- function(text, start, end) {
  if (end <= start) return("")
  substr(text, start + 1L, end)
}

# Archivo original de una fuente: se guarda comprimido con gzip desde el
# esquema 4 (columna original_compression).
compress_original <- function(bytes) {
  if (is.null(bytes) || !length(bytes)) return(bytes)
  memCompress(as.raw(bytes), type = "gzip")
}

source_original <- function(con, guid) {
  r <- DBI::dbGetQuery(con, "SELECT original_blob, original_compression FROM source WHERE guid = ?", params = list(guid))
  if (!nrow(r) || is.null(r$original_blob[[1]])) return(NULL)
  b <- r$original_blob[[1]]
  if (identical(r$original_compression, "gzip")) memDecompress(b, type = "gzip") else b
}
