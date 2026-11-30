# Codificar (N6) y tramos.

coding_obj <- function(r) {
  list(guid = r$guid, selection_guid = r$selection_guid, code_guid = r$code_guid, origin = r$origin,
       created_by = r$created_by, created_at = r$created_at)
}

selection_obj <- function(con, guid) {
  s <- get_row(con, "selection", guid)
  cods <- DBI::dbGetQuery(con, "SELECT * FROM coding WHERE selection_guid = ? AND deleted_at IS NULL
                                ORDER BY created_at, guid", params = list(guid))
  kind <- s$kind %||% "text"
  out <- list(
    guid = s$guid, source_guid = s$source_guid,
    start = if (kind == "text") as.integer(s$start_pos) else 0L, end = if (kind == "text") as.integer(s$end_pos) else 0L,
    codings = lapply(seq_len(nrow(cods)), function(i) coding_obj(row_to_list(cods[i, , drop = FALSE]))),
    created_by = s$created_by, created_at = s$created_at, modified_by = s$modified_by, modified_at = s$modified_at
  )
  # Desde el esquema 2: región de imagen o intervalo de audio o video.
  if (kind != "text") out$kind <- kind
  if (kind == "region") out$region <- list(x = as.integer(s$x), y = as.integer(s$y), w = as.integer(s$w), h = as.integer(s$h))
  if (kind == "time") out$time <- list(start_ms = as.integer(s$start_ms), end_ms = as.integer(s$end_ms))
  out
}

check_range <- function(con, source_guid, start, end) {
  start <- check_position(start, "start")
  end <- check_position(end, "end")
  n <- as.integer(source_row(con, source_guid)$n_codepoints)
  if (start >= end || end > n)
    qda_abort("E_INVALID_RANGE", sprintf("Tramo [%d, %d) inv\u00e1lido para una fuente de %d puntos de c\u00f3digo", start, end, n),
              list(start = start, end = end, n_codepoints = n))
  c(start, end)
}

drop_selection_if_orphan <- function(ctx, selection_guid) {
  left <- DBI::dbGetQuery(ctx$con,
    "SELECT (SELECT count(*) FROM coding WHERE selection_guid = ?1 AND deleted_at IS NULL) +
            (SELECT count(*) FROM note_link l JOIN note n ON n.guid = l.note_guid
              WHERE l.target_type = 'selection' AND l.target_guid = ?1 AND n.deleted_at IS NULL) AS n",
    params = list(selection_guid))$n
  if (left == 0) {
    before <- get_row(ctx$con, "selection", selection_guid)
    DBI::dbExecute(ctx$con, "UPDATE selection SET deleted_at = ?, modified_by = ?, modified_at = ? WHERE guid = ?",
                   params = list(ctx$now, ctx$user, ctx$now, selection_guid))
    log_change(ctx, "selection", selection_guid, "delete", before = before)
  }
  invisible(left == 0)
}

#' Codificar un tramo
#'
#' Aplica un código a un tramo de una fuente. Reutiliza el tramo si ya existe
#' con las mismas posiciones.
#'
#' @param source_guid GUID de la fuente.
#' @param start,end Posiciones en puntos de código Unicode, inicio 0, final
#'   exclusivo.
#' @param code_guid GUID del código.
#' @param guid GUID propuesto para la codificación, para idempotencia.
#' @return Lista con `selection` y `coding`.
#' @export
qda_coding_add <- function(source_guid, start, end, code_guid, guid = NULL) {
  p <- current_project()
  con <- p$con
  check_guid(source_guid, "source_guid")
  rng <- check_range(con, source_guid, start, end)
  code <- code_live(con, code_guid, "code_guid")
  if (!isTRUE(as.logical(code$is_codable)))
    qda_abort("E_VALIDATION", sprintf("El c\u00f3digo '%s' no admite codificaciones", code$name), list(code_guid = code_guid))
  if (!is.null(guid)) {
    check_guid(guid, "guid")
    old <- get_row(con, "coding", guid)
    if (!is.null(old)) {
      sel <- get_row(con, "selection", old$selection_guid)
      same <- is.null(old$deleted_at) && old$code_guid == code_guid && sel$source_guid == source_guid &&
        sel$start_pos == rng[1] && sel$end_pos == rng[2]
      if (same) return(list(selection = selection_obj(con, old$selection_guid), coding = coding_obj(old)))
      qda_abort("E_CONFLICT", sprintf("El GUID %s ya est\u00e1 en uso", guid), list(guid = guid))
    }
  }
  sel_guid <- DBI::dbGetQuery(con, "SELECT guid FROM selection WHERE source_guid = ? AND start_pos = ? AND end_pos = ?
                                    AND kind = 'text' AND deleted_at IS NULL ORDER BY created_at LIMIT 1",
                              params = list(source_guid, rng[1], rng[2]))$guid
  if (length(sel_guid)) {
    dup <- DBI::dbGetQuery(con, "SELECT guid FROM coding WHERE selection_guid = ? AND code_guid = ? AND created_by = ?
                                 AND deleted_at IS NULL", params = list(sel_guid, code_guid, p$user$guid))
    if (nrow(dup))
      qda_abort("E_CONFLICT", "Ese c\u00f3digo ya est\u00e1 aplicado a ese tramo", list(coding_guid = dup$guid[1]))
  }
  g <- guid %||% new_guid()
  sel_guid <- write_tx(function(ctx) {
    if (!length(sel_guid)) {
      sel_guid <- new_guid()
      DBI::dbExecute(ctx$con,
        "INSERT INTO selection (guid, source_guid, start_pos, end_pos, created_by, created_at, modified_by, modified_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
        params = list(sel_guid, source_guid, rng[1], rng[2], ctx$user, ctx$now, ctx$user, ctx$now))
      log_change(ctx, "selection", sel_guid, "create", after = get_row(ctx$con, "selection", sel_guid))
    }
    DBI::dbExecute(ctx$con,
      "INSERT INTO coding (guid, selection_guid, code_guid, origin, created_by, created_at) VALUES (?, ?, ?, 'human', ?, ?)",
      params = list(g, sel_guid, code_guid, ctx$user, ctx$now))
    log_change(ctx, "coding", g, "create", after = get_row(ctx$con, "coding", g))
    sel_guid
  }, p)
  list(selection = selection_obj(con, sel_guid), coding = coding_obj(get_row(con, "coding", g)))
}

#' Quitar una codificación
#'
#' Borrado lógico de la codificación. El tramo también se borra si queda sin
#' codificaciones ni memos.
#'
#' @param guid GUID de la codificación.
#' @return `TRUE` (invisible).
#' @export
qda_coding_remove <- function(guid) {
  p <- current_project()
  check_guid(guid, "guid")
  old <- get_row(p$con, "coding", guid)
  if (is.null(old) || !is.null(old$deleted_at))
    qda_abort("E_NOT_FOUND", sprintf("No existe la codificaci\u00f3n %s", guid), list(guid = guid))
  write_tx(function(ctx) {
    DBI::dbExecute(ctx$con, "UPDATE coding SET deleted_at = ? WHERE guid = ?", params = list(ctx$now, guid))
    log_change(ctx, "coding", guid, "delete", before = old)
    drop_selection_if_orphan(ctx, old$selection_guid)
  }, p)
  invisible(TRUE)
}

#' Cambiar los límites de un tramo
#'
#' @param guid GUID del tramo.
#' @param start,end Nuevas posiciones.
#' @return El tramo con sus codificaciones.
#' @export
qda_selection_update <- function(guid, start, end) {
  p <- current_project()
  con <- p$con
  check_guid(guid, "guid")
  old <- get_row(con, "selection", guid)
  if (is.null(old) || !is.null(old$deleted_at))
    qda_abort("E_NOT_FOUND", sprintf("No existe el tramo %s", guid), list(guid = guid))
  if (!identical(old$kind %||% "text", "text"))
    qda_abort("E_VALIDATION", "Solo se pueden mover los l\u00edmites de un tramo de texto; para una regi\u00f3n o un intervalo, quite la codificaci\u00f3n y vuelva a codificar",
              list(guid = guid, kind = old$kind))
  rng <- check_range(con, old$source_guid, start, end)
  other <- DBI::dbGetQuery(con, "SELECT guid FROM selection WHERE source_guid = ? AND start_pos = ? AND end_pos = ?
                                 AND deleted_at IS NULL AND guid <> ? AND kind = 'text'", params = list(old$source_guid, rng[1], rng[2], guid))
  if (nrow(other))
    qda_abort("E_CONFLICT", "Ya existe otro tramo con esas posiciones", list(selection_guid = other$guid[1]))
  if (old$start_pos == rng[1] && old$end_pos == rng[2]) return(selection_obj(con, guid))
  write_tx(function(ctx) {
    DBI::dbExecute(ctx$con, "UPDATE selection SET start_pos = ?, end_pos = ?, modified_by = ?, modified_at = ? WHERE guid = ?",
                   params = list(rng[1], rng[2], ctx$user, ctx$now, guid))
    log_change(ctx, "selection", guid, "update", before = old, after = get_row(ctx$con, "selection", guid))
  }, p)
  selection_obj(con, guid)
}
