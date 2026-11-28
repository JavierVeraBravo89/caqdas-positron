# Libro de códigos (N5).

codes_df <- function(con) {
  df <- DBI::dbGetQuery(con,
    "SELECT c.guid, c.name, c.description, c.color, c.is_codable, c.parent_guid, c.position, c.status,
            (SELECT count(*) FROM coding k JOIN selection s ON s.guid = k.selection_guid
              WHERE k.code_guid = c.guid AND k.deleted_at IS NULL AND s.deleted_at IS NULL) AS n_codings,
            c.created_by, c.created_at, c.modified_by, c.modified_at
     FROM code c WHERE c.deleted_at IS NULL ORDER BY c.position, c.name")
  df$is_codable <- as.logical(df$is_codable)
  df$position <- as.integer(df$position)
  df$n_codings <- as.integer(df$n_codings)
  df$path <- code_paths(df)
  df
}

code_paths <- function(df) {
  parent <- stats::setNames(df$parent_guid, df$guid)
  nm <- stats::setNames(df$name, df$guid)
  vapply(df$guid, function(g) {
    parts <- character()
    seen <- character()
    while (!is.na(g) && !g %in% seen && !is.na(nm[g])) {
      parts <- c(nm[[g]], parts)
      seen <- c(seen, g)
      g <- parent[[g]]
    }
    paste(parts, collapse = " > ")
  }, character(1), USE.NAMES = FALSE)
}

code_obj <- function(df, i, children = list()) {
  list(
    guid = df$guid[i], name = df$name[i], description = nz(df$description[i]), color = nz(df$color[i]),
    is_codable = df$is_codable[i], parent_guid = nz(df$parent_guid[i]), position = df$position[i],
    status = df$status[i], n_codings = df$n_codings[i], children = children,
    created_by = df$created_by[i], created_at = df$created_at[i],
    modified_by = df$modified_by[i], modified_at = df$modified_at[i]
  )
}

code_tree <- function(con) {
  df <- codes_df(con)
  build <- function(parent) {
    idx <- which(if (is.null(parent)) is.na(df$parent_guid) else (!is.na(df$parent_guid) & df$parent_guid == parent))
    idx <- idx[order(df$position[idx], df$name[idx])]
    lapply(idx, function(i) code_obj(df, i, build(df$guid[i])))
  }
  build(NULL)
}

code_single <- function(con, guid) {
  df <- codes_df(con)
  i <- match(guid, df$guid)
  kids <- which(!is.na(df$parent_guid) & df$parent_guid == guid)
  kids <- kids[order(df$position[kids], df$name[kids])]
  code_obj(df, i, lapply(kids, function(k) code_obj(df, k)))
}

code_live <- function(con, guid, arg = "guid") {
  check_guid(guid, arg)
  r <- get_row(con, "code", guid)
  if (is.null(r) || !is.null(r$deleted_at)) qda_abort("E_NOT_FOUND", sprintf("No existe el c\u00f3digo %s", guid), list(guid = guid))
  r
}

check_sibling_name <- function(con, name, parent_guid, except = NULL) {
  df <- DBI::dbGetQuery(con, "SELECT guid FROM code WHERE deleted_at IS NULL AND name = ?
                              AND ifnull(parent_guid, '') = ?", params = list(name, parent_guid %||% ""))
  df <- df[!df$guid %in% except, , drop = FALSE]
  if (nrow(df) > 0)
    qda_abort("E_CONFLICT", sprintf("Ya existe un c\u00f3digo llamado '%s' en ese nivel", name),
              list(name = name, existing_guid = df$guid[1]))
}

descendants <- function(con, guid) {
  df <- DBI::dbGetQuery(con, "WITH RECURSIVE d(g) AS (SELECT guid FROM code WHERE parent_guid = ? AND deleted_at IS NULL
                              UNION SELECT c.guid FROM code c JOIN d ON c.parent_guid = d.g WHERE c.deleted_at IS NULL)
                              SELECT g FROM d", params = list(guid))
  df$g
}

renumber_siblings <- function(ctx, parent_guid, order_guids) {
  for (k in seq_along(order_guids))
    DBI::dbExecute(ctx$con, "UPDATE code SET position = ? WHERE guid = ? AND position <> ?",
                   params = list(k - 1L, order_guids[k], k - 1L))
}

siblings <- function(con, parent_guid, except = NULL) {
  df <- DBI::dbGetQuery(con, "SELECT guid FROM code WHERE deleted_at IS NULL AND ifnull(parent_guid, '') = ?
                              ORDER BY position, name", params = list(parent_guid %||% ""))
  setdiff(df$guid, except)
}

#' Libro de códigos
#'
#' @param tree Si es `TRUE`, devuelve el árbol como lista anidada (la forma
#'   del contrato); si es `FALSE`, una tabla con una fila por código y su ruta.
#' @return Tabla o lista de códigos vigentes con su conteo de uso.
#' @export
qda_codes <- function(tree = FALSE) {
  p <- current_project()
  if (tree) code_tree(p$con) else codes_df(p$con)
}

#' Crear un código
#'
#' @param name Nombre del código; único entre sus hermanos.
#' @param parent_guid GUID del código padre o `NULL` para la raíz.
#' @param color Color `#RRGGBB` o `NULL`.
#' @param description Descripción o `NULL`.
#' @param guid GUID propuesto, para idempotencia. Si ya existe un código
#'   vigente con ese GUID y el mismo nombre y padre, se devuelve sin escribir.
#' @return El código creado (lista).
#' @export
qda_code_add <- function(name, parent_guid = NULL, color = NULL, description = NULL, guid = NULL) {
  p <- current_project()
  con <- p$con
  check_string(name, "name")
  check_color(color)
  check_string(description, "description", allow_null = TRUE, allow_empty = TRUE)
  if (!is.null(guid)) {
    check_guid(guid, "guid")
    old <- get_row(con, "code", guid)
    if (!is.null(old)) {
      if (is.null(old$deleted_at) && identical(old$name, name) && identical(old$parent_guid, parent_guid))
        return(code_single(con, guid))
      qda_abort("E_CONFLICT", sprintf("El GUID %s ya est\u00e1 en uso", guid), list(guid = guid))
    }
  }
  if (!is.null(parent_guid)) code_live(con, parent_guid, "parent_guid")
  check_sibling_name(con, name, parent_guid)
  g <- guid %||% new_guid()
  write_tx(function(ctx) {
    pos <- length(siblings(ctx$con, parent_guid))
    DBI::dbExecute(ctx$con,
      "INSERT INTO code (guid, name, description, color, is_codable, parent_guid, position, status,
                         created_by, created_at, modified_by, modified_at)
       VALUES (?, ?, ?, ?, 1, ?, ?, 'active', ?, ?, ?, ?)",
      params = list(g, name, description %||% NA_character_, color %||% NA_character_,
                    parent_guid %||% NA_character_, pos, ctx$user, ctx$now, ctx$user, ctx$now))
    log_change(ctx, "code", g, "create", after = get_row(ctx$con, "code", g))
  }, p)
  code_single(con, g)
}

#' Editar un código
#'
#' @param guid GUID del código.
#' @param fields Lista con uno o más de `name`, `description`, `color`,
#'   `is_codable` y `status`. `description` y `color` admiten `NULL` para
#'   borrar el valor.
#' @return El código editado (lista).
#' @export
qda_code_update <- function(guid, fields) {
  p <- current_project()
  con <- p$con
  old <- code_live(con, guid)
  allowed <- c("name", "description", "color", "is_codable", "status")
  if (!is.list(fields) || (length(fields) > 0 && is.null(names(fields))))
    qda_abort("E_VALIDATION", "'fields' debe ser una lista con nombres")
  bad <- setdiff(names(fields), allowed)
  if (length(bad)) qda_abort("E_VALIDATION", sprintf("Campos no editables: %s", paste(bad, collapse = ", ")))
  sets <- list()
  if ("name" %in% names(fields)) {
    check_string(fields$name, "name")
    check_sibling_name(con, fields$name, old$parent_guid, except = guid)
    sets$name <- fields$name
  }
  if ("description" %in% names(fields)) {
    check_string(fields$description, "description", allow_null = TRUE, allow_empty = TRUE)
    sets["description"] <- list(fields$description %||% NA_character_)
  }
  if ("color" %in% names(fields)) {
    check_color(fields$color)
    sets["color"] <- list(fields$color %||% NA_character_)
  }
  if ("is_codable" %in% names(fields)) {
    if (!is.logical(fields$is_codable) || length(fields$is_codable) != 1 || is.na(fields$is_codable))
      qda_abort("E_VALIDATION", "'is_codable' debe ser l\u00f3gico")
    sets$is_codable <- as.integer(fields$is_codable)
  }
  if ("status" %in% names(fields)) {
    if (!isTRUE(fields$status %in% c("active", "candidate")))
      qda_abort("E_VALIDATION", "'status' debe ser 'active' o 'candidate'")
    sets$status <- fields$status
  }
  if (length(sets) == 0) return(code_single(con, guid))
  write_tx(function(ctx) {
    sql <- sprintf("UPDATE code SET %s, modified_by = ?, modified_at = ? WHERE guid = ?",
                   paste(sprintf("%s = ?", names(sets)), collapse = ", "))
    DBI::dbExecute(ctx$con, sql, params = c(unname(sets), list(ctx$user, ctx$now, guid)))
    log_change(ctx, "code", guid, "update", before = old, after = get_row(ctx$con, "code", guid))
  }, p)
  code_single(con, guid)
}

#' Mover un código
#'
#' Cambia el padre o el orden de un código. Rechaza con `E_CONFLICT` los
#' ciclos y los nombres repetidos en el nivel de destino.
#'
#' @param guid GUID del código.
#' @param parent_guid Nuevo padre, o `NULL` para la raíz.
#' @param position Posición entre los hermanos de destino, desde 0.
#' @return El árbol completo de códigos.
#' @export
qda_code_move <- function(guid, parent_guid, position) {
  p <- current_project()
  con <- p$con
  old <- code_live(con, guid)
  position <- check_position(position, "position")
  if (!is.null(parent_guid)) {
    code_live(con, parent_guid, "parent_guid")
    if (parent_guid == guid || parent_guid %in% descendants(con, guid))
      qda_abort("E_CONFLICT", "Mover el c\u00f3digo ah\u00ed crear\u00eda un ciclo en la jerarqu\u00eda",
                list(guid = guid, parent_guid = parent_guid))
  }
  check_sibling_name(con, old$name, parent_guid, except = guid)
  write_tx(function(ctx) {
    old_parent <- old$parent_guid
    dest <- siblings(ctx$con, parent_guid, except = guid)
    position <- min(position, length(dest))
    dest <- append(dest, guid, after = position)
    DBI::dbExecute(ctx$con, "UPDATE code SET parent_guid = ?, modified_by = ?, modified_at = ? WHERE guid = ?",
                   params = list(parent_guid %||% NA_character_, ctx$user, ctx$now, guid))
    renumber_siblings(ctx, parent_guid, dest)
    if (!identical(old_parent, parent_guid))
      renumber_siblings(ctx, old_parent, siblings(ctx$con, old_parent, except = guid))
    log_change(ctx, "code", guid, "update", before = old, after = get_row(ctx$con, "code", guid))
  }, p)
  code_tree(con)
}

#' Fusionar códigos
#'
#' Traslada las codificaciones de `from_guid` a `into_guid`, cuelga sus
#' subcódigos de `into_guid` y borra `from_guid`. Si un tramo ya tenía
#' `into_guid` del mismo codificador, la codificación repetida se borra.
#'
#' @param from_guid Código que desaparece.
#' @param into_guid Código que recibe.
#' @return Número de codificaciones trasladadas.
#' @export
qda_code_merge <- function(from_guid, into_guid) {
  p <- current_project()
  con <- p$con
  from <- code_live(con, from_guid, "from_guid")
  code_live(con, into_guid, "into_guid")
  if (from_guid == into_guid) qda_abort("E_VALIDATION", "No se puede fusionar un c\u00f3digo consigo mismo")
  if (into_guid %in% descendants(con, from_guid))
    qda_abort("E_CONFLICT", "El c\u00f3digo de destino es un subc\u00f3digo del que se fusiona")
  kids <- siblings(con, from_guid)
  for (k in kids) check_sibling_name(con, get_row(con, "code", k)$name, into_guid)
  moved <- write_tx(function(ctx) {
    cods <- DBI::dbGetQuery(ctx$con, "SELECT * FROM coding WHERE code_guid = ? AND deleted_at IS NULL",
                            params = list(from_guid))
    n <- 0L
    for (i in seq_len(nrow(cods))) {
      before <- row_to_list(cods[i, , drop = FALSE])
      dup <- DBI::dbGetQuery(ctx$con, "SELECT guid FROM coding WHERE selection_guid = ? AND code_guid = ?
                                       AND created_by = ? AND deleted_at IS NULL",
                             params = list(cods$selection_guid[i], into_guid, cods$created_by[i]))
      if (nrow(dup) > 0) {
        DBI::dbExecute(ctx$con, "UPDATE coding SET deleted_at = ? WHERE guid = ?", params = list(ctx$now, cods$guid[i]))
        log_change(ctx, "coding", cods$guid[i], "delete", before = before)
      } else {
        DBI::dbExecute(ctx$con, "UPDATE coding SET code_guid = ? WHERE guid = ?", params = list(into_guid, cods$guid[i]))
        log_change(ctx, "coding", cods$guid[i], "merge", before = before, after = get_row(ctx$con, "coding", cods$guid[i]))
        n <- n + 1L
      }
    }
    base <- length(siblings(ctx$con, into_guid))
    for (k in seq_along(kids)) {
      DBI::dbExecute(ctx$con, "UPDATE code SET parent_guid = ?, position = ?, modified_by = ?, modified_at = ? WHERE guid = ?",
                     params = list(into_guid, base + k - 1L, ctx$user, ctx$now, kids[k]))
      log_change(ctx, "code", kids[k], "update", after = get_row(ctx$con, "code", kids[k]))
    }
    DBI::dbExecute(ctx$con, "UPDATE code SET deleted_at = ?, modified_by = ?, modified_at = ? WHERE guid = ?",
                   params = list(ctx$now, ctx$user, ctx$now, from_guid))
    log_change(ctx, "code", from_guid, "merge", before = from, after = list(into_guid = into_guid))
    renumber_siblings(ctx, from$parent_guid, siblings(ctx$con, from$parent_guid))
    n
  }, p)
  moved
}

#' Borrar un código
#'
#' Borrado lógico del código y de sus codificaciones. Los tramos que quedan
#' sin codificaciones ni memos también se borran. Un código con subcódigos
#' vigentes se rechaza con `E_CONFLICT`: hay que moverlos o borrarlos antes.
#'
#' @param guid GUID del código.
#' @return Número de codificaciones borradas.
#' @export
qda_code_delete <- function(guid) {
  p <- current_project()
  con <- p$con
  old <- code_live(con, guid)
  kids <- siblings(con, guid)
  if (length(kids))
    qda_abort("E_CONFLICT", sprintf("El c\u00f3digo '%s' tiene %d subc\u00f3digos; mu\u00e9valos o b\u00f3rrelos primero", old$name, length(kids)),
              list(children = as.list(kids)))
  write_tx(function(ctx) {
    cods <- DBI::dbGetQuery(ctx$con, "SELECT * FROM coding WHERE code_guid = ? AND deleted_at IS NULL", params = list(guid))
    for (i in seq_len(nrow(cods))) {
      DBI::dbExecute(ctx$con, "UPDATE coding SET deleted_at = ? WHERE guid = ?", params = list(ctx$now, cods$guid[i]))
      log_change(ctx, "coding", cods$guid[i], "delete", before = row_to_list(cods[i, , drop = FALSE]))
    }
    for (s in unique(cods$selection_guid)) drop_selection_if_orphan(ctx, s)
    DBI::dbExecute(ctx$con, "UPDATE code SET deleted_at = ?, modified_by = ?, modified_at = ? WHERE guid = ?",
                   params = list(ctx$now, ctx$user, ctx$now, guid))
    log_change(ctx, "code", guid, "delete", before = old)
    renumber_siblings(ctx, old$parent_guid, siblings(ctx$con, old$parent_guid))
    nrow(cods)
  }, p)
}
