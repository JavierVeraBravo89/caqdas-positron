# Casos y variables (etapa A del contrato 0.2: case.* y variable.*).
#
# Los valores de las variables se guardan como texto en variable_value.value:
# Boolean como TRUE/FALSE, Integer y Float con punto decimal, Date y DateTime
# en ISO 8601. Se convierten al tipo de la variable al leerlos.

variable_types <- c("Text", "Boolean", "Integer", "Float", "Date", "DateTime")

iso_datetime_re <- "^\\d{4}-\\d{2}-\\d{2}T\\d{2}:\\d{2}(:\\d{2}(\\.\\d+)?)?(Z|[+-]\\d{2}:\\d{2})?$"

# Valor (de JSON o de R) -> texto para guardar; NULL o NA -> NA (sin valor).
encode_value <- function(v, type, name = "value") {
  if (is.null(v) || (length(v) == 1 && is.na(v))) return(NA_character_)
  bad <- function() qda_abort("E_VALIDATION", sprintf("El valor '%s' no es v\u00e1lido para una variable de tipo %s",
                                                      paste(format(v), collapse = " "), type),
                              list(param = name, value = paste(format(v), collapse = " "), type = type))
  if (is.list(v) || length(v) != 1) bad()
  if (inherits(v, "Date")) v <- format(v, "%Y-%m-%d")
  if (inherits(v, "POSIXt")) v <- format(v, "%Y-%m-%dT%H:%M:%SZ", tz = "UTC")
  if (is.factor(v)) v <- as.character(v)
  s <- trimws(as.character(v))
  switch(type,
    Text = as.character(v),
    Boolean = {
      if (is.logical(v)) return(if (v) "TRUE" else "FALSE")
      if (is.numeric(v) && v %in% c(0, 1)) return(if (v == 1) "TRUE" else "FALSE")
      u <- toupper(s)
      if (u %in% c("TRUE", "T", "1", "SI", "S\u00cd", "YES", "VERDADERO")) return("TRUE")
      if (u %in% c("FALSE", "F", "0", "NO", "FALSO")) return("FALSE")
      bad()
    },
    Integer = {
      if (is.logical(v)) return(if (v) "1" else "0")
      n <- suppressWarnings(as.numeric(s))
      if (is.na(n) || n != round(n) || abs(n) > .Machine$integer.max) bad()
      format(n, scientific = FALSE, trim = TRUE)
    },
    Float = {
      if (is.logical(v)) return(if (v) "1" else "0")
      n <- suppressWarnings(as.numeric(sub(",", ".", s, fixed = TRUE)))
      if (is.na(n) || !is.finite(n)) bad()
      format(n, digits = 15, scientific = FALSE, trim = TRUE)
    },
    Date = {
      d <- if (grepl("^\\d{4}-\\d{2}-\\d{2}$", s)) suppressWarnings(as.Date(s, "%Y-%m-%d")) else NA
      if (is.na(d) || format(d, "%Y-%m-%d") != s) bad()
      s
    },
    DateTime = {
      if (!grepl(iso_datetime_re, s, perl = TRUE)) bad()
      s
    },
    bad())
}

# Texto guardado -> valor en R (escalar) según el tipo.
decode_value <- function(s, type) {
  if (is.null(s) || is.na(s)) return(NULL)
  switch(type,
    Boolean = toupper(s) == "TRUE",
    Integer = { n <- as.numeric(s); if (abs(n) <= .Machine$integer.max) as.integer(n) else n },
    Float = as.numeric(s),
    s)
}

# Clave de texto estable para agrupar y filtrar (como se ve en JSON).
value_key <- function(s, type) {
  if (is.na(s)) return(NA_character_)
  if (identical(type, "Boolean")) return(if (toupper(s) == "TRUE") "true" else "false")
  s
}

check_variable_type <- function(type) {
  if (!is.character(type) || length(type) != 1 || !type %in% variable_types)
    qda_abort("E_VALIDATION", sprintf("El tipo debe ser uno de %s", paste(variable_types, collapse = ", ")),
              list(param = "type"))
  invisible(type)
}

live_row <- function(con, table, guid, label, arg = "guid") {
  check_guid(guid, arg)
  r <- get_row(con, table, guid)
  if (is.null(r) || !is.null(r$deleted_at))
    qda_abort("E_NOT_FOUND", sprintf("No existe %s %s", label, guid), list(guid = guid))
  r
}

variables_df <- function(con) {
  df <- DBI::dbGetQuery(con, "SELECT guid, name, type, description, created_at, modified_at
                              FROM variable WHERE deleted_at IS NULL ORDER BY name")
  vals <- live_values(con)
  df$n_values <- as.integer(vapply(df$guid, function(g) sum(vals$variable_guid == g), numeric(1)))
  df
}

# Valores de variables cuyo destino (caso o fuente) está vigente.
live_values <- function(con) {
  DBI::dbGetQuery(con,
    "SELECT v.variable_guid, v.target_type, v.target_guid, v.value, var.type
     FROM variable_value v
     JOIN variable var ON var.guid = v.variable_guid AND var.deleted_at IS NULL
     WHERE v.value IS NOT NULL AND (
       (v.target_type = 'case' AND EXISTS (SELECT 1 FROM \"case\" c WHERE c.guid = v.target_guid AND c.deleted_at IS NULL)) OR
       (v.target_type = 'source' AND EXISTS (SELECT 1 FROM source s WHERE s.guid = v.target_guid AND s.deleted_at IS NULL)))")
}

variable_obj <- function(con, guid, df = variables_df(con)) {
  i <- match(guid, df$guid)
  out <- list(guid = df$guid[i], name = df$name[i], type = df$type[i], description = nz(df$description[i]),
              n_values = df$n_values[i])
  if (df$type[i] %in% c("Text", "Boolean")) {
    vals <- live_values(con)
    v <- vals$value[vals$variable_guid == guid]
    lv <- sort(unique(vapply(v, value_key, "", type = df$type[i], USE.NAMES = FALSE)))
    out$levels <- as.list(utils::head(lv, 50))
  }
  out
}

cases_df <- function(con) {
  df <- DBI::dbGetQuery(con, "SELECT guid, name, description, created_at, modified_at
                              FROM \"case\" WHERE deleted_at IS NULL ORDER BY name, created_at")
  mem <- case_members(con)
  df$n_sources <- as.integer(vapply(df$guid, function(g) sum(mem$case_guid == g & mem$target_type == "source"), numeric(1)))
  df$n_selections <- as.integer(vapply(df$guid, function(g) sum(mem$case_guid == g & mem$target_type == "selection"), numeric(1)))
  df
}

# Miembros vigentes de los casos.
case_members <- function(con) {
  DBI::dbGetQuery(con,
    "SELECT m.case_guid, m.target_type, m.target_guid FROM case_member m
     WHERE (m.target_type = 'source' AND EXISTS (SELECT 1 FROM source s WHERE s.guid = m.target_guid AND s.deleted_at IS NULL))
        OR (m.target_type = 'selection' AND EXISTS (SELECT 1 FROM selection s WHERE s.guid = m.target_guid AND s.deleted_at IS NULL))
     ORDER BY m.case_guid, m.target_type, m.target_guid")
}

case_obj <- function(con, guid) {
  r <- get_row(con, "case", guid)
  mem <- case_members(con)
  mem <- mem[mem$case_guid == guid, , drop = FALSE]
  vals <- live_values(con)
  vals <- vals[vals$target_type == "case" & vals$target_guid == guid, , drop = FALSE]
  vars <- variables_df(con)
  vals$name <- vars$name[match(vals$variable_guid, vars$guid)]
  vals <- vals[order(vals$name), , drop = FALSE]
  values <- structure(list(), names = character())
  for (i in seq_len(nrow(vals))) values[[vals$name[i]]] <- decode_value(vals$value[i], vals$type[i])
  list(guid = r$guid, name = r$name, description = r$description,
       source_guids = as.list(mem$target_guid[mem$target_type == "source"]),
       n_selections = sum(mem$target_type == "selection"),
       values = values, created_at = r$created_at, modified_at = r$modified_at)
}

check_case_name <- function(con, name, except = NULL) {
  df <- DBI::dbGetQuery(con, "SELECT guid FROM \"case\" WHERE deleted_at IS NULL AND name = ?", params = list(name))
  df <- df[!df$guid %in% except, , drop = FALSE]
  if (nrow(df)) qda_abort("E_CONFLICT", sprintf("Ya existe un caso llamado '%s'", name),
                          list(name = name, existing_guid = df$guid[1]))
}

#' Casos del proyecto
#'
#' Un caso agrupa fuentes enteras o tramos (por ejemplo, un participante con
#' varias entrevistas) y lleva valores de variables.
#'
#' @param p Proyecto: `NULL` (el abierto en la sesión), una ruta o el resultado
#'   de [qda_open()].
#' @return `data.frame` con `guid`, `name`, `description`, `n_sources`,
#'   `n_selections`, `created_at`, `modified_at` y una columna por variable con
#'   el valor del caso (del tipo de la variable).
#' @export
qda_cases <- function(p = NULL) {
  with_con(p, function(con) {
    df <- cases_df(con)
    vars <- variables_df(con)
    vals <- live_values(con)
    for (j in seq_len(nrow(vars))) {
      v <- vals[vals$variable_guid == vars$guid[j] & vals$target_type == "case", , drop = FALSE]
      s <- v$value[match(df$guid, v$target_guid)]
      col <- switch(vars$type[j],
        Boolean = toupper(s) == "TRUE", Integer = as.integer(s), Float = as.numeric(s),
        Date = as.Date(s), s)
      df[[vars$name[j]]] <- col
    }
    df
  })
}

#' Crear o actualizar un caso
#'
#' @param name Nombre del caso; único entre los casos vigentes.
#' @param description Descripción. Si se omite al actualizar, no cambia;
#'   `NULL` la borra.
#' @param guid GUID del caso. Si existe, se actualiza; si no, se crea con ese
#'   GUID. Sin `guid` se crea uno nuevo.
#' @return El caso como lista (forma `Case` del contrato).
#' @export
qda_case_save <- function(name, description = NULL, guid = NULL) {
  p <- current_project()
  con <- p$con
  check_string(name, "name")
  check_string(description, "description", allow_null = TRUE, allow_empty = TRUE)
  if (!is.null(guid)) check_guid(guid, "guid")
  old <- if (is.null(guid)) NULL else get_row(con, "case", guid)
  if (!is.null(old) && !is.null(old$deleted_at))
    qda_abort("E_CONFLICT", sprintf("El caso %s fue borrado", guid), list(guid = guid))
  keep_desc <- missing(description)
  check_case_name(con, name, except = guid)
  g <- guid %||% new_guid()
  if (!is.null(old)) {
    desc <- if (keep_desc) old$description else description
    if (identical(old$name, name) && identical(old$description, desc)) return(case_obj(con, g))
    write_tx(function(ctx) {
      DBI::dbExecute(ctx$con, "UPDATE \"case\" SET name = ?, description = ?, modified_by = ?, modified_at = ? WHERE guid = ?",
                     params = list(name, desc %||% NA_character_, ctx$user, ctx$now, g))
      log_change(ctx, "case", g, "update", before = old, after = get_row(ctx$con, "case", g))
    }, p)
  } else {
    write_tx(function(ctx) {
      DBI::dbExecute(ctx$con,
        "INSERT INTO \"case\" (guid, name, description, created_by, created_at, modified_by, modified_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)",
        params = list(g, name, description %||% NA_character_, ctx$user, ctx$now, ctx$user, ctx$now))
      log_change(ctx, "case", g, "create", after = get_row(ctx$con, "case", g))
    }, p)
  }
  case_obj(con, g)
}

#' Borrar un caso
#'
#' Borrado lógico. Las fuentes y los tramos del caso no se tocan.
#' @param guid GUID del caso.
#' @return `TRUE` (invisible).
#' @export
qda_case_delete <- function(guid) {
  p <- current_project()
  old <- live_row(p$con, "case", guid, "el caso")
  write_tx(function(ctx) {
    DBI::dbExecute(ctx$con, "UPDATE \"case\" SET deleted_at = ?, modified_by = ?, modified_at = ? WHERE guid = ?",
                   params = list(ctx$now, ctx$user, ctx$now, guid))
    log_change(ctx, "case", guid, "delete", before = old)
  }, p)
  invisible(TRUE)
}

as_targets <- function(x, arg) {
  if (is.null(x)) return(list())
  if (is.character(x)) return(lapply(x, function(g) list(type = "source", guid = g)))
  if (is.data.frame(x)) return(lapply(seq_len(nrow(x)), function(i) list(type = x$type[i], guid = x$guid[i])))
  if (is.list(x) && !is.null(names(x)) && all(c("type", "guid") %in% names(x))) return(list(x))
  if (!is.list(x)) qda_abort("E_VALIDATION", sprintf("'%s' debe ser una lista de {type, guid}", arg), list(param = arg))
  x
}

#' Asignar fuentes o tramos a un caso
#'
#' @param case_guid GUID del caso.
#' @param add,remove Destinos para agregar o quitar: lista de
#'   `list(type = "source" | "selection", guid = ...)`, `data.frame` con esas
#'   columnas o, para fuentes, un vector de GUID.
#' @return El caso actualizado (forma `Case` del contrato).
#' @export
qda_case_assign <- function(case_guid, add = NULL, remove = NULL) {
  p <- current_project()
  con <- p$con
  live_row(con, "case", case_guid, "el caso", "case_guid")
  add <- as_targets(add, "add")
  remove <- as_targets(remove, "remove")
  check_target <- function(t, arg) {
    if (!is.list(t) || !isTRUE(t$type %in% c("source", "selection")))
      qda_abort("E_VALIDATION", sprintf("'%s': type debe ser source o selection", arg), list(param = arg))
    check_guid(t$guid, paste0(arg, ".guid"))
    t
  }
  add <- lapply(add, check_target, "add")
  remove <- lapply(remove, check_target, "remove")
  for (t in add) live_row(con, t$type, t$guid, if (t$type == "source") "la fuente" else "el tramo")
  cur <- DBI::dbGetQuery(con, "SELECT target_type, target_guid FROM case_member WHERE case_guid = ?", params = list(case_guid))
  key <- function(t) paste(t$type, t$guid)
  cur_keys <- paste(cur$target_type, cur$target_guid)
  to_add <- Filter(function(t) !key(t) %in% cur_keys, add)
  to_add <- to_add[!duplicated(vapply(to_add, key, ""))]
  to_rm <- Filter(function(t) key(t) %in% cur_keys, remove)
  to_rm <- to_rm[!duplicated(vapply(to_rm, key, ""))]
  if (!length(to_add) && !length(to_rm)) return(case_obj(con, case_guid))
  members <- function(con) {
    m <- DBI::dbGetQuery(con, "SELECT target_type AS type, target_guid AS guid FROM case_member WHERE case_guid = ?
                               ORDER BY target_type, target_guid", params = list(case_guid))
    list(members = df_rows(m))
  }
  write_tx(function(ctx) {
    before <- members(ctx$con)
    for (t in to_add)
      DBI::dbExecute(ctx$con, "INSERT INTO case_member (case_guid, target_type, target_guid) VALUES (?, ?, ?)",
                     params = list(case_guid, t$type, t$guid))
    for (t in to_rm)
      DBI::dbExecute(ctx$con, "DELETE FROM case_member WHERE case_guid = ? AND target_type = ? AND target_guid = ?",
                     params = list(case_guid, t$type, t$guid))
    DBI::dbExecute(ctx$con, "UPDATE \"case\" SET modified_by = ?, modified_at = ? WHERE guid = ?",
                   params = list(ctx$user, ctx$now, case_guid))
    log_change(ctx, "case", case_guid, "update", before = before, after = members(ctx$con))
  }, p)
  case_obj(con, case_guid)
}

#' Variables del proyecto
#'
#' @inheritParams qda_cases
#' @return `data.frame` con `guid`, `name`, `type`, `description`,
#'   `n_values`, `created_at` y `modified_at`.
#' @export
qda_variables <- function(p = NULL) with_con(p, variables_df)

#' Crear o actualizar una variable
#'
#' Cambiar el tipo convierte los valores guardados; si alguno no se puede
#' convertir, falla con `E_VALIDATION` y no cambia nada.
#'
#' @param name Nombre único.
#' @param type Uno de `Text`, `Boolean`, `Integer`, `Float`, `Date`,
#'   `DateTime`.
#' @param description Descripción. Si se omite al actualizar, no cambia.
#' @param guid GUID; si existe se actualiza, si no se crea con ese GUID.
#' @return La variable como lista (forma `Variable` del contrato).
#' @export
qda_variable_save <- function(name, type, description = NULL, guid = NULL) {
  p <- current_project()
  con <- p$con
  check_string(name, "name")
  check_variable_type(type)
  check_string(description, "description", allow_null = TRUE, allow_empty = TRUE)
  if (!is.null(guid)) check_guid(guid, "guid")
  old <- if (is.null(guid)) NULL else get_row(con, "variable", guid)
  if (!is.null(old) && !is.null(old$deleted_at))
    qda_abort("E_CONFLICT", sprintf("La variable %s fue borrada", guid), list(guid = guid))
  dup <- DBI::dbGetQuery(con, "SELECT guid FROM variable WHERE name = ?", params = list(name))
  dup <- dup[!dup$guid %in% guid, , drop = FALSE]
  if (nrow(dup)) qda_abort("E_CONFLICT", sprintf("Ya existe una variable llamada '%s'", name),
                           list(name = name, existing_guid = dup$guid[1]))
  keep_desc <- missing(description)
  g <- guid %||% new_guid()
  if (is.null(old)) {
    write_tx(function(ctx) {
      DBI::dbExecute(ctx$con,
        "INSERT INTO variable (guid, name, type, description, created_by, created_at, modified_by, modified_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
        params = list(g, name, type, description %||% NA_character_, ctx$user, ctx$now, ctx$user, ctx$now))
      log_change(ctx, "variable", g, "create", after = get_row(ctx$con, "variable", g))
    }, p)
    return(variable_obj(con, g))
  }
  desc <- if (keep_desc) old$description else description
  converted <- NULL
  if (!identical(old$type, type)) {
    vals <- DBI::dbGetQuery(con, "SELECT target_type, target_guid, value FROM variable_value
                                  WHERE variable_guid = ? AND value IS NOT NULL", params = list(g))
    fails <- character()
    new <- vapply(seq_len(nrow(vals)), function(i) {
      tryCatch(encode_value(decode_value(vals$value[i], old$type), type),
               qda_error = function(e) { fails <<- c(fails, vals$value[i]); NA_character_ })
    }, "")
    if (length(fails))
      qda_abort("E_VALIDATION", sprintf("No se puede convertir a %s: %d valor(es), por ejemplo '%s'", type,
                                        length(fails), fails[1]), list(type = type, values = as.list(utils::head(unique(fails), 10))))
    converted <- cbind(vals, new = new, stringsAsFactors = FALSE)
  }
  if (identical(old$name, name) && identical(old$type, type) && identical(old$description, desc))
    return(variable_obj(con, g))
  write_tx(function(ctx) {
    DBI::dbExecute(ctx$con, "UPDATE variable SET name = ?, type = ?, description = ?, modified_by = ?, modified_at = ?
                             WHERE guid = ?", params = list(name, type, desc %||% NA_character_, ctx$user, ctx$now, g))
    for (i in seq_len(NROW(converted))) {
      if (identical(converted$value[i], converted$new[i])) next
      DBI::dbExecute(ctx$con, "UPDATE variable_value SET value = ? WHERE variable_guid = ? AND target_type = ? AND target_guid = ?",
                     params = list(converted$new[i], g, converted$target_type[i], converted$target_guid[i]))
    }
    log_change(ctx, "variable", g, "update", before = old, after = get_row(ctx$con, "variable", g))
  }, p)
  variable_obj(con, g)
}

#' Borrar una variable
#'
#' Borrado lógico de la variable y sus valores. El nombre queda libre para una
#' variable nueva.
#' @param guid GUID de la variable.
#' @return `TRUE` (invisible).
#' @export
qda_variable_delete <- function(guid) {
  p <- current_project()
  old <- live_row(p$con, "variable", guid, "la variable")
  write_tx(function(ctx) {
    # variable.name es UNIQUE también para las borradas: se libera el nombre.
    DBI::dbExecute(ctx$con, "UPDATE variable SET deleted_at = ?, name = ?, modified_by = ?, modified_at = ? WHERE guid = ?",
                   params = list(ctx$now, sprintf("%s [borrada %s]", old$name, guid), ctx$user, ctx$now, guid))
    log_change(ctx, "variable", guid, "delete", before = old)
  }, p)
  invisible(TRUE)
}

#' Asignar valores de variables
#'
#' @param values `data.frame` o lista de elementos con `variable_guid`,
#'   `target_type` (`case` o `source`), `target_guid` y `value`. Un `value`
#'   `NULL` o `NA` borra el valor.
#' @return Número de valores que cambiaron (invisible).
#' @export
qda_variable_set_values <- function(values) {
  p <- current_project()
  con <- p$con
  if (is.data.frame(values)) values <- lapply(seq_len(nrow(values)), function(i) as.list(values[i, , drop = FALSE]))
  if (!is.list(values)) qda_abort("E_VALIDATION", "'values' debe ser una lista o un data.frame", list(param = "values"))
  prepared <- list()
  for (i in seq_along(values)) {
    v <- values[[i]]
    arg <- sprintf("values[%d]", i - 1L)
    var <- live_row(con, "variable", v$variable_guid, "la variable", paste0(arg, ".variable_guid"))
    if (!isTRUE(v$target_type %in% c("case", "source")))
      qda_abort("E_VALIDATION", sprintf("'%s.target_type' debe ser case o source", arg), list(param = arg))
    live_row(con, v$target_type, v$target_guid, if (v$target_type == "case") "el caso" else "la fuente",
             paste0(arg, ".target_guid"))
    new <- encode_value(v$value, var$type, paste0(arg, ".value"))
    old <- DBI::dbGetQuery(con, "SELECT value FROM variable_value WHERE variable_guid = ? AND target_type = ? AND target_guid = ?",
                           params = list(v$variable_guid, v$target_type, v$target_guid))$value
    old <- if (length(old)) old else NA_character_
    if (identical(old, new) || (is.na(old) && is.na(new))) next
    k <- paste(v$variable_guid, v$target_type, v$target_guid)
    prepared[[k]] <- list(variable_guid = v$variable_guid, target_type = v$target_type,
                          target_guid = v$target_guid, old = old, new = new)
  }
  prepared <- Filter(function(x) !identical(x$old, x$new), prepared)
  if (!length(prepared)) return(invisible(0L))
  write_tx(function(ctx) {
    for (x in prepared) {
      rec <- function(val) list(target_type = x$target_type, target_guid = x$target_guid, value = if (is.na(val)) NULL else val)
      if (is.na(x$new)) {
        DBI::dbExecute(ctx$con, "DELETE FROM variable_value WHERE variable_guid = ? AND target_type = ? AND target_guid = ?",
                       params = list(x$variable_guid, x$target_type, x$target_guid))
        log_change(ctx, "variable_value", x$variable_guid, "delete", before = rec(x$old))
      } else {
        DBI::dbExecute(ctx$con, "INSERT OR REPLACE INTO variable_value (variable_guid, target_type, target_guid, value)
                                 VALUES (?, ?, ?, ?)", params = list(x$variable_guid, x$target_type, x$target_guid, x$new))
        log_change(ctx, "variable_value", x$variable_guid, if (is.na(x$old)) "create" else "update",
                   before = if (is.na(x$old)) NULL else rec(x$old), after = rec(x$new))
      }
    }
  }, p)
  invisible(length(prepared))
}

rpc_handlers_casos <- list(
  "case.list" = function(a) {
    con <- current_project()$con
    list(cases = lapply(cases_df(con)$guid, function(g) case_obj(con, g)))
  },
  "case.save" = function(a) {
    args <- list(name = a$name, guid = a$guid)
    if ("description" %in% names(a)) args["description"] <- list(a$description)
    list(case = do.call(qda_case_save, args))
  },
  "case.delete" = function(a) { qda_case_delete(a$guid); list(removed = a$guid) },
  "case.assign" = function(a) list(case = qda_case_assign(a$case_guid, a$add, a$remove)),
  "variable.list" = function(a) {
    con <- current_project()$con
    df <- variables_df(con)
    list(variables = lapply(df$guid, variable_obj, con = con, df = df))
  },
  "variable.save" = function(a) {
    args <- list(name = a$name, type = a$type, guid = a$guid)
    if ("description" %in% names(a)) args["description"] <- list(a$description)
    list(variable = do.call(qda_variable_save, args))
  },
  "variable.delete" = function(a) { qda_variable_delete(a$guid); list(removed = a$guid) },
  "variable.setValues" = function(a) list(updated = qda_variable_set_values(a$values))
)
