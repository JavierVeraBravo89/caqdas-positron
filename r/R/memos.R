# Memos (N8).

note_target_types <- c("project", "source", "selection", "code", "coding", "case", "graph")

check_target <- function(con, type, guid) {
  if (!isTRUE(type %in% note_target_types))
    qda_abort("E_VALIDATION", sprintf("Tipo de v\u00ednculo no admitido: %s", format(type)))
  check_guid(guid, "targets.guid")
  ok <- if (type == "project") identical(get_meta(con, "project_guid"), guid) else {
    table <- if (type == "case") "case" else type
    nrow(DBI::dbGetQuery(con, sprintf("SELECT 1 FROM \"%s\" WHERE guid = ? AND deleted_at IS NULL", table),
                         params = list(guid))) == 1
  }
  if (!ok) qda_abort("E_NOT_FOUND", sprintf("No existe %s %s para vincular el memo", type, guid),
                     list(type = type, guid = guid))
}

normalize_targets <- function(targets) {
  if (is.null(targets)) return(NULL)
  if (is.data.frame(targets)) targets <- lapply(seq_len(nrow(targets)), function(i) as.list(targets[i, , drop = FALSE]))
  if (!is.list(targets)) qda_abort("E_VALIDATION", "'targets' debe ser una lista de pares type/guid")
  lapply(targets, function(t) {
    if (!is.list(t) || is.null(t$type) || is.null(t$guid))
      qda_abort("E_VALIDATION", "Cada v\u00ednculo necesita 'type' y 'guid'")
    list(type = as.character(t$type), guid = as.character(t$guid))
  })
}

note_obj <- function(con, guid) {
  n <- get_row(con, "note", guid)
  links <- DBI::dbGetQuery(con, "SELECT target_type, target_guid FROM note_link WHERE note_guid = ?
                                 ORDER BY target_type, target_guid", params = list(guid))
  list(guid = n$guid, title = n$title, text = n$text,
       targets = lapply(seq_len(nrow(links)), function(i) list(type = links$target_type[i], guid = links$target_guid[i])),
       created_by = n$created_by, created_at = n$created_at, modified_by = n$modified_by, modified_at = n$modified_at)
}

#' Memos
#'
#' @param target_guid Si se indica, solo los memos vinculados a esa entidad.
#' @return Lista de memos, cada uno con `guid`, `title`, `text`, `targets` y
#'   autoría.
#' @export
qda_notes <- function(target_guid = NULL) {
  p <- current_project()
  if (is.null(target_guid)) {
    g <- DBI::dbGetQuery(p$con, "SELECT guid FROM note WHERE deleted_at IS NULL ORDER BY created_at, guid")$guid
  } else {
    check_guid(target_guid, "target_guid")
    g <- DBI::dbGetQuery(p$con, "SELECT DISTINCT n.guid, n.created_at FROM note n JOIN note_link l ON l.note_guid = n.guid
                                 WHERE n.deleted_at IS NULL AND l.target_guid = ? ORDER BY n.created_at, n.guid",
                         params = list(target_guid))$guid
  }
  lapply(g, function(x) note_obj(p$con, x))
}

#' Crear o editar un memo
#'
#' @param text Texto del memo.
#' @param title Título o `NULL`.
#' @param targets Vínculos: lista de listas con `type` (`project`, `source`,
#'   `selection`, `code`, `coding` o `case`) y `guid`. Al editar, si se
#'   indica, reemplaza los vínculos anteriores.
#' @param guid GUID del memo. Si existe, se edita; si no, se crea con ese GUID.
#' @return El memo (lista).
#' @export
qda_note_save <- function(text, title = NULL, targets = NULL, guid = NULL) {
  p <- current_project()
  con <- p$con
  check_string(text, "text", allow_empty = TRUE)
  check_string(title, "title", allow_null = TRUE, allow_empty = TRUE)
  targets <- normalize_targets(targets)
  for (t in targets) check_target(con, t$type, t$guid)
  old <- NULL
  if (!is.null(guid)) {
    check_guid(guid, "guid")
    old <- get_row(con, "note", guid)
    if (!is.null(old) && !is.null(old$deleted_at))
      qda_abort("E_NOT_FOUND", sprintf("El memo %s fue borrado", guid), list(guid = guid))
  }
  g <- guid %||% new_guid()
  write_tx(function(ctx) {
    if (is.null(old)) {
      DBI::dbExecute(ctx$con, "INSERT INTO note (guid, title, text, created_by, created_at, modified_by, modified_at)
                               VALUES (?, ?, ?, ?, ?, ?, ?)",
                     params = list(g, title %||% NA_character_, text, ctx$user, ctx$now, ctx$user, ctx$now))
    } else {
      DBI::dbExecute(ctx$con, "UPDATE note SET title = ?, text = ?, modified_by = ?, modified_at = ? WHERE guid = ?",
                     params = list(title %||% NA_character_, text, ctx$user, ctx$now, g))
    }
    if (!is.null(targets) || is.null(old)) {
      DBI::dbExecute(ctx$con, "DELETE FROM note_link WHERE note_guid = ?", params = list(g))
      for (t in unique(targets))
        DBI::dbExecute(ctx$con, "INSERT INTO note_link (note_guid, target_type, target_guid) VALUES (?, ?, ?)",
                       params = list(g, t$type, t$guid))
    }
    log_change(ctx, "note", g, if (is.null(old)) "create" else "update", before = old,
               after = note_obj(ctx$con, g))
  }, p)
  note_obj(con, g)
}

#' Borrar un memo
#' @param guid GUID del memo.
#' @return `TRUE` (invisible).
#' @export
qda_note_delete <- function(guid) {
  p <- current_project()
  check_guid(guid, "guid")
  old <- get_row(p$con, "note", guid)
  if (is.null(old) || !is.null(old$deleted_at))
    qda_abort("E_NOT_FOUND", sprintf("No existe el memo %s", guid), list(guid = guid))
  write_tx(function(ctx) {
    DBI::dbExecute(ctx$con, "UPDATE note SET deleted_at = ?, modified_by = ?, modified_at = ? WHERE guid = ?",
                   params = list(ctx$now, ctx$user, ctx$now, guid))
    log_change(ctx, "note", guid, "delete", before = old)
  }, p)
  invisible(TRUE)
}
