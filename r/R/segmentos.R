# Tabla de segmentos (N7), búsqueda (N9), cambios (N12) y sincronización (N13).

segment_columns <- c("coding_guid", "selection_guid", "source_guid", "source_name", "code_guid", "code_name",
                     "code_path", "start", "end", "text", "coder", "origin", "created_at")
# Desde el esquema 2: tipo de selección y su forma si no es de texto.
segment_media_columns <- c("kind", "start_ms", "end_ms", "x", "y", "w", "h")

segments_query <- function(con, code_guids = NULL, source_guids = NULL, users = NULL, text = NULL) {
  # El texto de cada fuente se lee una vez y no por fila: con 5.000
  # codificaciones de entrevistas de 50 KB eran 250 MB copiados en cada
  # consulta. La CTE materializada evita además recorrer el texto completo de
  # la fuente en cada cruce (ver codings_base()).
  df <- DBI::dbGetQuery(con,
    "WITH src AS MATERIALIZED (SELECT guid, name FROM source WHERE deleted_at IS NULL)
     SELECT k.guid AS coding_guid, s.guid AS selection_guid, src.guid AS source_guid, src.name AS source_name,
            c.guid AS code_guid, c.name AS code_name, s.start_pos AS start, s.end_pos AS \"end\",
            u.guid AS user_guid, u.name AS coder, k.origin AS origin,
            k.created_at AS created_at, s.kind AS kind, s.start_ms AS start_ms, s.end_ms AS end_ms,
            s.x AS x, s.y AS y, s.w AS w, s.h AS h
     FROM coding k
     JOIN selection s ON s.guid = k.selection_guid AND s.deleted_at IS NULL
     JOIN src ON src.guid = s.source_guid
     JOIN code c ON c.guid = k.code_guid AND c.deleted_at IS NULL
     JOIN \"user\" u ON u.guid = k.created_by
     WHERE k.deleted_at IS NULL
     ORDER BY src.name, s.kind DESC, s.start_pos, s.end_pos, s.start_ms, s.end_ms, s.y, s.x, c.name, k.created_at")
  if (length(code_guids)) df <- df[df$code_guid %in% unlist(code_guids), , drop = FALSE]
  if (length(source_guids)) df <- df[df$source_guid %in% unlist(source_guids), , drop = FALSE]
  if (length(users)) df <- df[df$user_guid %in% unlist(users) | df$coder %in% unlist(users), , drop = FALSE]
  ids <- unique(df$source_guid)
  texts <- if (length(ids)) DBI::dbGetQuery(con, sprintf("SELECT guid, plain_text FROM source WHERE guid IN (%s)", qmarks(length(ids))),
                                            params = as.list(ids)) else data.frame(guid = character(), plain_text = character())
  Encoding(texts$plain_text) <- "UTF-8"
  df$plain_text <- texts$plain_text[match(df$source_guid, texts$guid)]
  df$start <- as.integer(df$start)
  df$end <- as.integer(df$end)
  media <- df$kind != "text"
  df$start[media] <- 0L
  df$end[media] <- 0L
  # substr cuenta caracteres, igual que las posiciones (puntos de c\u00f3digo).
  df$text <- substr(df$plain_text, df$start + 1L, df$end)
  for (cn in segment_media_columns[-1]) df[[cn]] <- as.integer(df[[cn]])
  if (any(media)) {
    pts <- lapply(stats::setNames(nm = unique(df$source_guid[media])), function(g) sync_df(con, g))
    df$text[media] <- vapply(which(media), function(i)
      media_selection_text(df$kind[i], df$x[i], df$y[i], df$w[i], df$h[i], df$start_ms[i], df$end_ms[i],
                           df$plain_text[i], pts[[df$source_guid[i]]]), "")
  }
  if (!is.null(text) && nzchar(text))
    df <- df[grepl(tolower(text), tolower(df$text), fixed = TRUE), , drop = FALSE]
  codes <- codes_df(con)
  df$code_path <- codes$path[match(df$code_guid, codes$guid)]
  df <- df[, c(segment_columns, segment_media_columns), drop = FALSE]
  rownames(df) <- NULL
  df
}

#' Tabla de segmentos codificados
#'
#' Una fila por codificación vigente, con las columnas del contrato
#' (`SegmentRow`). Es la misma tabla que la extensión deja en la sesión como
#' objeto `segmentos`.
#'
#' @param code_guids GUIDs de códigos; solo esos códigos (sin subcódigos).
#' @param source_guids GUIDs de fuentes.
#' @param users GUIDs o nombres de codificadores.
#' @param text Texto que debe contener el segmento; sin distinguir mayúsculas.
#' @return `data.frame` con `coding_guid`, `selection_guid`, `source_guid`,
#'   `source_name`, `code_guid`, `code_name`, `code_path`, `start`, `end`,
#'   `text`, `coder`, `origin` y `created_at`.
#' @export
qda_segments <- function(code_guids = NULL, source_guids = NULL, users = NULL, text = NULL) {
  p <- current_project()
  segments_query(p$con, code_guids, source_guids, users, text)
}

#' Buscar texto en las fuentes
#'
#' Búsqueda literal. Las posiciones de cada coincidencia están en puntos de
#' código, inicio 0, final exclusivo.
#'
#' @param query Texto a buscar.
#' @param source_guids Limitar a estas fuentes.
#' @param ignore_case Si es `TRUE`, no distingue mayúsculas.
#' @param context Puntos de código de contexto a cada lado.
#' @return `data.frame` con `source_guid`, `source_name`, `start`, `end` y
#'   `context`.
#' @export
qda_search <- function(query, source_guids = NULL, ignore_case = FALSE, context = 40L) {
  p <- current_project()
  check_string(query, "query", allow_empty = TRUE)
  if (!nzchar(query)) qda_abort("E_VALIDATION", "La b\u00fasqueda no puede estar vac\u00eda")
  src <- DBI::dbGetQuery(p$con, "SELECT guid, name, plain_text FROM source WHERE deleted_at IS NULL ORDER BY name, created_at")
  if (length(source_guids)) src <- src[src$guid %in% unlist(source_guids), , drop = FALSE]
  Encoding(src$plain_text) <- "UTF-8"
  out <- list()
  for (i in seq_len(nrow(src))) {
    hay <- src$plain_text[i]
    needle <- enc2utf8(query)
    if (isTRUE(ignore_case)) { hay <- tolower(hay); needle <- tolower(needle) }
    m <- gregexpr(needle, hay, fixed = TRUE)[[1]]
    if (m[1] == -1) next
    st <- as.integer(m) - 1L
    en <- st + nchar(needle, type = "chars")
    n <- nchar(src$plain_text[i], type = "chars")
    ctx <- substr(rep(src$plain_text[i], length(st)), pmax(st - context, 0L) + 1L, pmin(en + context, n))
    out[[length(out) + 1]] <- data.frame(source_guid = src$guid[i], source_name = src$name[i],
                                         start = st, end = en, context = ctx, stringsAsFactors = FALSE)
  }
  if (!length(out))
    return(data.frame(source_guid = character(), source_name = character(), start = integer(),
                      end = integer(), context = character(), stringsAsFactors = FALSE))
  do.call(rbind, out)
}

changes_since <- function(con, since) {
  rev <- get_revision(con)
  if (since > rev) return(list(sources = list(), codes = TRUE, notes = TRUE, full_reload = TRUE))
  log <- DBI::dbGetQuery(con, "SELECT entity, entity_guid FROM change_log WHERE revision > ?", params = list(since))
  src <- unique(c(
    log$entity_guid[log$entity %in% c("source", "sync_point")],
    DBI::dbGetQuery(con, "SELECT DISTINCT s.source_guid FROM change_log l JOIN selection s ON s.guid = l.entity_guid
                          WHERE l.entity = 'selection' AND l.revision > ?", params = list(since))$source_guid,
    DBI::dbGetQuery(con, "SELECT DISTINCT s.source_guid FROM change_log l JOIN coding k ON k.guid = l.entity_guid
                          JOIN selection s ON s.guid = k.selection_guid
                          WHERE l.entity = 'coding' AND l.revision > ?", params = list(since))$source_guid
  ))
  list(sources = as.list(sort(src)),
       codes = any(log$entity %in% c("code", "coding")),
       notes = any(log$entity %in% c("note")),
       full_reload = FALSE)
}

#' Cambios desde una revisión
#'
#' Sirve para refrescar solo lo afectado después de escribir desde otra
#' sesión (por ejemplo, desde la consola).
#'
#' @param since Revisión desde la que se consulta (excluida).
#' @return Lista con `sources` (GUIDs de fuentes afectadas), `codes` y `notes`
#'   (lógicos) y `full_reload` (`TRUE` si `since` es posterior a la revisión
#'   actual y hay que recargar todo).
#' @export
qda_changes <- function(since) {
  p <- current_project()
  since <- check_position(since, "since")
  changes_since(p$con, since)
}

#' Sincronizar la tabla de segmentos con la sesión
#'
#' Asigna la tabla de segmentos como objeto en `envir` solo si la revisión
#' del proyecto cambió desde la última asignación (o si el objeto no existe).
#' No imprime nada. La extensión la llama en la consola después de cada
#' escritura.
#'
#' @param path Ruta del proyecto. Por omisión, el proyecto abierto en la
#'   sesión.
#' @param name Nombre del objeto.
#' @param envir Entorno donde se asigna.
#' @return `TRUE` si asignó el objeto, `FALSE` si ya estaba al día
#'   (invisible).
#' @export
qda_sync <- function(path = NULL, name = "segmentos", envir = globalenv()) {
  if (is.null(path)) path <- current_project()$path
  if (!file.exists(path)) qda_abort("E_NOT_FOUND", sprintf("No existe el archivo '%s'", path))
  path <- normalizePath(path, winslash = "/")
  con <- DBI::dbConnect(RSQLite::SQLite(), path, flags = RSQLite::SQLITE_RO)
  on.exit(DBI::dbDisconnect(con))
  DBI::dbExecute(con, "PRAGMA busy_timeout = 5000")
  key <- paste(get_meta(con, "project_guid"), name, sep = "::")
  rev <- get_revision(con)
  cached <- .qda$sync[[key]]
  if (identical(cached, rev) && exists(name, envir = envir, inherits = FALSE)) return(invisible(FALSE))
  seg <- segments_query(con)
  assign(name, seg, envir = envir)
  .qda$sync[[key]] <- rev
  invisible(TRUE)
}
