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

#' Importar archivos de texto
#'
#' Importa archivos de texto plano o Markdown como fuentes. El texto se guarda
#' en forma canónica (UTF-8, saltos LF, sin BOM) junto con su `sha256`; el
#' archivo original se guarda tal cual.
#'
#' @param paths Rutas de los archivos.
#' @param names Nombres de las fuentes; por omisión, el nombre del archivo.
#' @return Lista con `imported` (tabla de fuentes importadas) y `skipped`
#'   (tabla con `path` y `reason`), invisible.
#' @export
qda_import_text <- function(paths, names = NULL) {
  p <- current_project()
  if (!is.character(paths) || length(paths) == 0)
    qda_abort("E_VALIDATION", "'paths' debe ser un vector de rutas")
  if (is.null(names)) names <- basename(paths)
  if (length(names) != length(paths)) qda_abort("E_VALIDATION", "'names' debe tener el largo de 'paths'")
  skipped <- data.frame(path = character(), reason = character(), stringsAsFactors = FALSE)
  todo <- list()
  for (k in seq_along(paths)) {
    f <- paths[k]
    ext <- tolower(tools::file_ext(f))
    reason <- NULL
    if (!file.exists(f) || dir.exists(f)) reason <- "no existe el archivo"
    else if (!ext %in% c("txt", "md", "markdown", "text", "")) reason <- sprintf("formato no admitido: .%s", ext)
    if (is.null(reason)) {
      bytes <- readBin(f, "raw", file.info(f)$size)
      txt <- canonical_text(bytes)
      if (is.null(txt)) reason <- "el archivo no es texto UTF-8 v\u00e1lido"
    }
    if (is.null(reason)) {
      sha <- text_sha256(txt)
      dup <- DBI::dbGetQuery(p$con, "SELECT name FROM source WHERE sha256 = ? AND deleted_at IS NULL",
                             params = list(sha))
      if (nrow(dup) > 0) reason <- sprintf("ya importada como '%s'", dup$name[1])
      else if (any(vapply(todo, function(t) t$sha == sha, logical(1)))) reason <- "repetida en esta importaci\u00f3n"
    }
    if (!is.null(reason)) {
      skipped[nrow(skipped) + 1, ] <- list(f, reason)
      next
    }
    fmt <- if (ext %in% c("md", "markdown")) "md" else "txt"
    todo[[length(todo) + 1]] <- list(name = names[k], txt = txt, sha = sha, fmt = fmt, bytes = bytes)
  }
  guids <- character()
  if (length(todo) > 0) {
    guids <- write_tx(function(ctx) {
      vapply(todo, function(t) {
        g <- new_guid()
        DBI::dbExecute(ctx$con,
          "INSERT INTO source (guid, name, description, plain_text, sha256, n_codepoints, original_format,
             original_blob, created_by, created_at, modified_by, modified_at)
           VALUES (?, ?, NULL, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
          params = list(g, t$name, t$txt, t$sha, nchar(t$txt, type = "chars"), t$fmt,
                        list(t$bytes), ctx$user, ctx$now, ctx$user, ctx$now))
        log_change(ctx, "source", g, "import",
                   after = list(name = t$name, sha256 = t$sha, n_codepoints = nchar(t$txt, type = "chars")))
        g
      }, character(1))
    }, p)
  }
  src <- qda_sources()
  invisible(list(imported = src[match(guids, src$guid), , drop = FALSE], skipped = skipped))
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
                                     created_at, modified_by, modified_at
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
                                  ORDER BY start_pos, end_pos, created_at", params = list(guid))$guid
  list(
    guid = s$guid, name = s$name, description = nz(s$description), text = s$plain_text,
    sha256 = s$sha256, n_codepoints = as.integer(s$n_codepoints),
    selections = lapply(sels, function(g) selection_obj(p$con, g)),
    created_by = s$created_by, created_at = s$created_at,
    modified_by = s$modified_by, modified_at = s$modified_at
  )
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
