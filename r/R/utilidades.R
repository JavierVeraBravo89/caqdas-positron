# Estado del paquete, errores y utilidades comunes.

.qda <- new.env(parent = emptyenv())
.qda$project <- NULL   # proyecto abierto en esta sesión
.qda$sync <- list()    # caché de qda_sync(): revisión asignada por objeto

#' Códigos de error del contrato
#'
#' Cada error del paquete es una condición de clase `qda_error` y de clase
#' igual a su código (`E_NOT_FOUND`, `E_CONFLICT`, ...). El servidor los
#' traduce a errores JSON-RPC con el número que fija el contrato.
#' @keywords internal
#' @noRd
qda_error_codes <- c(
  E_NOT_FOUND = -32001L,
  E_INVALID_RANGE = -32002L,
  E_VALIDATION = -32003L,
  E_CONFLICT = -32004L,
  E_READ_ONLY = -32005L,
  E_SCHEMA_NEWER = -32006L,
  E_NO_PROJECT = -32007L,
  E_BUSY = -32008L,
  E_INTERNAL = -32009L,
  E_UNSUPPORTED_FORMAT = -32010L,
  E_EMPTY_IMPORT = -32011L,
  E_MISSING_DEPENDENCY = -32012L
)

qda_abort <- function(code, message, details = NULL) {
  stopifnot(code %in% names(qda_error_codes))
  cond <- structure(
    class = c(code, "qda_error", "error", "condition"),
    list(message = message, call = NULL, qda_code = code, details = details)
  )
  stop(cond)
}

new_guid <- function() {
  f <- getOption("codifica.guid_fn")
  if (is.function(f)) return(f())
  uuid::UUIDgenerate(use.time = FALSE)
}

now_utc <- function() {
  f <- getOption("codifica.now_fn")
  if (is.function(f)) return(f())
  format(Sys.time(), "%Y-%m-%dT%H:%M:%SZ", tz = "UTC")
}

pkg_version <- function() as.character(utils::packageVersion("codifica"))

is_guid <- function(x) {
  is.character(x) && length(x) == 1 && !is.na(x) &&
    grepl("^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$", x)
}

check_guid <- function(x, arg) {
  if (!is_guid(x)) qda_abort("E_VALIDATION", sprintf("'%s' debe ser un GUID en min\u00fasculas", arg),
                             list(param = arg))
  invisible(x)
}

check_string <- function(x, arg, allow_null = FALSE, allow_empty = FALSE) {
  if (is.null(x) && allow_null) return(invisible(x))
  if (!is.character(x) || length(x) != 1 || is.na(x) || (!allow_empty && !nzchar(trimws(x))))
    qda_abort("E_VALIDATION", sprintf("'%s' debe ser un texto no vac\u00edo", arg), list(param = arg))
  invisible(x)
}

check_position <- function(x, arg) {
  if (!is.numeric(x) || length(x) != 1 || is.na(x) || x != round(x) || x < 0)
    qda_abort("E_VALIDATION", sprintf("'%s' debe ser un entero mayor o igual a 0", arg),
              list(param = arg))
  as.integer(x)
}

check_color <- function(x, arg = "color") {
  if (is.null(x)) return(invisible(x))
  if (!is.character(x) || length(x) != 1 || !grepl("^#[0-9a-fA-F]{6}$", x))
    qda_abort("E_VALIDATION", "El color debe tener la forma #RRGGBB", list(param = arg))
  invisible(x)
}

# NULL de SQL llega como NA; el contrato usa null.
nz <- function(x) if (length(x) == 0 || is.na(x)) NULL else x

`%||%` <- function(a, b) if (is.null(a)) b else a

current_project <- function() {
  p <- .qda$project
  if (is.null(p) || !DBI::dbIsValid(p$con))
    qda_abort("E_NO_PROJECT", "No hay un proyecto abierto. Use qda_open() o qda_create().")
  p
}

dbq <- function(con, sql, params = NULL) {
  if (is.null(params)) DBI::dbGetQuery(con, sql) else DBI::dbGetQuery(con, sql, params = params)
}

dbx <- function(con, sql, params = NULL) {
  if (is.null(params)) DBI::dbExecute(con, sql) else DBI::dbExecute(con, sql, params = params)
}

# Marcadores ?,?,? para una lista de valores.
qmarks <- function(n) paste(rep("?", n), collapse = ", ")

row_to_list <- function(df) {
  if (nrow(df) == 0) return(NULL)
  out <- lapply(df[1, , drop = FALSE], function(v) if (inherits(v, "blob")) NULL else v[[1]])
  lapply(out, function(v) if (length(v) == 1 && is.na(v)) NULL else v)
}

to_json <- function(x) {
  as.character(jsonlite::toJSON(fast_records(x), auto_unbox = TRUE, null = "null", na = "null",
                                digits = NA, pretty = FALSE, json_verbatim = TRUE))
}

# jsonlite serializa una lista de listas elemento por elemento, y en un
# proyecto grande eso domina el tiempo de respuesta (2 s para la tabla de
# 5.000 segmentos). Las listas largas de registros planos (mismas claves, en
# el mismo orden, valores escalares o NULL del mismo tipo) se serializan como
# data.frame por filas, que produce el mismo JSON byte a byte, y se insertan ya
# escritas. Lo que no cumple esas condiciones queda como estaba.
fast_records <- function(x, min_rows = 20L) {
  if (!is.list(x) || inherits(x, "json") || is.data.frame(x)) return(x)
  if (is.null(names(x)) && length(x) >= min_rows) {
    j <- records_json(x)
    if (!is.null(j)) return(j)
  }
  if (length(x)) x[] <- lapply(x, fast_records, min_rows = min_rows)
  x
}

records_json <- function(x) {
  k <- names(x[[1]])
  if (!length(k) || anyDuplicated(k) || any(!nzchar(k))) return(NULL)
  scalar <- function(v) is.null(v) || (is.atomic(v) && length(v) == 1L && is.null(attributes(v)))
  for (r in x) if (!is.list(r) || !identical(names(r), k) || !all(vapply(r, scalar, NA))) return(NULL)
  cols <- lapply(k, function(f) {
    vals <- lapply(x, `[[`, f)
    nul <- vapply(vals, is.null, NA)
    cl <- unique(vapply(vals[!nul], function(v) if (is.na(v) && is.logical(v)) "na" else typeof(v), ""))
    cl <- setdiff(cl, "na")
    if (length(cl) > 1 && !setequal(cl, c("integer", "double"))) return(NULL)
    vals[nul] <- list(NA)
    unlist(vals, use.names = FALSE)
  })
  if (any(vapply(cols, is.null, NA))) return(NULL)
  df <- structure(cols, names = k, class = "data.frame", row.names = c(NA_integer_, -length(x)))
  jsonlite::toJSON(df, dataframe = "rows", na = "null", null = "null", digits = NA, pretty = FALSE)
}
