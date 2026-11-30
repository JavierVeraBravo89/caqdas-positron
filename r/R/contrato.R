# Contrato OpenRPC: carga, validación con JSON Schema y despacho (N11).

contract_path <- function() system.file("contract", "qda-rpc.openrpc.json", package = "codifica", mustWork = TRUE)

#' Contrato OpenRPC del paquete
#' @return El documento OpenRPC como lista.
#' @export
qda_contract <- function() {
  if (is.null(.qda$contract))
    .qda$contract <- jsonlite::fromJSON(contract_path(), simplifyVector = FALSE)
  .qda$contract
}

protocol_version <- function() qda_contract()$info$version

resolve_ref <- function(ref, root) {
  parts <- strsplit(sub("^#/", "", ref), "/", fixed = TRUE)[[1]]
  node <- root
  for (p in parts) node <- node[[p]]
  if (is.null(node)) stop("Referencia sin resolver: ", ref)
  node
}

json_type_ok <- function(v, type) {
  switch(type,
    string = is.character(v) && length(v) == 1,
    integer = is.numeric(v) && length(v) == 1 && !is.na(v) && v == round(v),
    number = is.numeric(v) && length(v) == 1,
    boolean = is.logical(v) && length(v) == 1 && !is.na(v),
    null = is.null(v),
    array = is.list(v) && is.null(names(v)),
    object = is.list(v) && (!is.null(names(v)) || length(v) == 0),
    FALSE)
}

#' Valida un valor (JSON ya decodificado sin simplificar) contra un esquema
#' @return Vector de mensajes; vacío si el valor es conforme.
#' @keywords internal
#' @noRd
json_validate <- function(v, schema, root = qda_contract(), path = "$") {
  if (!is.null(schema[["$ref"]])) return(json_validate(v, resolve_ref(schema[["$ref"]], root), root, path))
  errs <- character()
  if (!is.null(schema$oneOf)) {
    ok <- vapply(schema$oneOf, function(s) length(json_validate(v, s, root, path)) == 0, logical(1))
    if (sum(ok) != 1) errs <- c(errs, sprintf("%s: debe cumplir exactamente una alternativa de oneOf", path))
    return(errs)
  }
  if (!is.null(schema$enum)) {
    if (!(length(v) == 1 && !is.list(v) && v %in% unlist(schema$enum)))
      errs <- c(errs, sprintf("%s: valor fuera de %s", path, paste(unlist(schema$enum), collapse = "|")))
    return(errs)
  }
  type <- schema$type
  if (!is.null(type) && !json_type_ok(v, type)) return(sprintf("%s: se esperaba %s", path, type))
  if (!is.null(schema$pattern) && is.character(v) && !grepl(schema$pattern, v, perl = TRUE))
    errs <- c(errs, sprintf("%s: no cumple el patr\u00f3n %s", path, schema$pattern))
  if (!is.null(schema$minimum) && is.numeric(v) && v < schema$minimum)
    errs <- c(errs, sprintf("%s: menor que %s", path, schema$minimum))
  if (identical(schema$format, "date-time") && is.character(v) &&
      !grepl("^\\d{4}-\\d{2}-\\d{2}T\\d{2}:\\d{2}:\\d{2}(\\.\\d+)?(Z|[+-]\\d{2}:\\d{2})$", v, perl = TRUE))
    errs <- c(errs, sprintf("%s: fecha no ISO 8601", path))
  if (identical(type, "array") && !is.null(schema$items))
    for (i in seq_along(v)) errs <- c(errs, json_validate(v[[i]], schema$items, root, sprintf("%s[%d]", path, i - 1L)))
  if (identical(type, "object")) {
    props <- schema$properties %||% list()
    missing <- setdiff(unlist(schema$required), names(v))
    if (length(missing)) errs <- c(errs, sprintf("%s: faltan %s", path, paste(missing, collapse = ", ")))
    extra <- setdiff(names(v), names(props))
    if (isFALSE(schema$additionalProperties) && length(extra))
      errs <- c(errs, sprintf("%s: campos no permitidos %s", path, paste(extra, collapse = ", ")))
    for (nm in intersect(names(v), names(props)))
      errs <- c(errs, json_validate(v[[nm]], props[[nm]], root, paste0(path, ".", nm)))
  }
  errs
}

contract_method <- function(name) {
  for (m in qda_contract()$methods) if (identical(m$name, name)) return(m)
  NULL
}

#' Valida el resultado de un método contra el contrato
#' @param method Nombre del método.
#' @param result Resultado decodificado de JSON sin simplificar.
#' @return Vector de mensajes de error; vacío si es conforme.
#' @export
qda_validate_result <- function(method, result) {
  m <- contract_method(method)
  if (is.null(m)) return(sprintf("m\u00e9todo desconocido: %s", method))
  json_validate(result, m$result$schema)
}

validate_params <- function(m, params) {
  if (is.null(params)) params <- structure(list(), names = character())
  if (!is.list(params) || (length(params) > 0 && is.null(names(params))))
    return("los par\u00e1metros deben ir por nombre (objeto JSON)")
  known <- vapply(m$params, function(p) p$name, character(1))
  errs <- character()
  extra <- setdiff(names(params), known)
  if (length(extra)) errs <- c(errs, sprintf("par\u00e1metros desconocidos: %s", paste(extra, collapse = ", ")))
  for (p in m$params) {
    if (!p$name %in% names(params)) {
      if (isTRUE(p$required)) errs <- c(errs, sprintf("falta el par\u00e1metro '%s'", p$name))
      next
    }
    errs <- c(errs, json_validate(params[[p$name]], p$schema, path = p$name))
  }
  errs
}

df_rows <- function(df) {
  # Por columnas: indexar el data.frame fila a fila tardaba 2 s con 5.000
  # segmentos (tabla completa en la extensión).
  cols <- as.list(df)
  lapply(seq_len(nrow(df)), function(i) lapply(cols, function(v) {
    v <- v[[i]]
    if (length(v) == 1 && is.na(v)) NULL else v
  }))
}

as_chr <- function(x) if (is.null(x)) NULL else as.character(unlist(x))

# Filas SegmentRow: las de texto como en 0.1; las de región o intervalo llevan
# kind y su forma.
segment_rows <- function(df) {
  rows <- df_rows(df[, segment_columns, drop = FALSE])
  for (i in which(df$kind != "text")) {
    rows[[i]]$kind <- df$kind[i]
    if (df$kind[i] == "region") rows[[i]]$region <- list(x = df$x[i], y = df$y[i], w = df$w[i], h = df$h[i])
    if (df$kind[i] == "time") rows[[i]]$time <- list(start_ms = df$start_ms[i], end_ms = df$end_ms[i])
  }
  rows
}

rpc_handlers <- list(
  "project.create" = function(a) { qda_create(a$path, a$name, a$user); list(project = project_info()) },
  "project.open" = function(a) { qda_open(a$path, a$user); list(project = project_info()) },
  "project.changes" = function(a) list(changes = qda_changes(a$since)),
  "source.import" = function(a) {
    r <- qda_import_text(as_chr(a$paths), format = a$format %||% "auto", case_guid = a$case_guid)
    report <- list(imported = source_summaries(current_project()$con, r$imported$guid), skipped = df_rows(r$skipped))
    if (nrow(r$warnings)) report$warnings <- df_rows(r$warnings)
    list(report = report)
  },
  "source.list" = function(a) list(sources = source_summaries(current_project()$con, qda_sources()$guid)),
  "source.get" = function(a) list(source = qda_source(a$guid)),
  "code.list" = function(a) list(codes = qda_codes(tree = TRUE)),
  "code.create" = function(a) list(code = qda_code_add(a$name, a$parent_guid, a$color, a$description, a$guid)),
  "code.update" = function(a) list(code = qda_code_update(a$guid, a$fields)),
  "code.move" = function(a) list(codes = qda_code_move(a$guid, a$parent_guid, a$position)),
  "code.merge" = function(a) list(moved = qda_code_merge(a$from_guid, a$into_guid)),
  "code.delete" = function(a) list(affected_codings = qda_code_delete(a$guid)),
  "coding.add" = function(a) qda_coding_add(a$source_guid, a$start, a$end, a$code_guid, a$guid),
  "coding.remove" = function(a) list(removed = qda_coding_remove(a$guid)),
  "selection.update" = function(a) list(selection = qda_selection_update(a$guid, a$start, a$end)),
  "segments.query" = function(a) list(segments = segment_rows(qda_segments(as_chr(a$code_guids), as_chr(a$source_guids),
                                                                          as_chr(a$users), a$text))),
  "note.list" = function(a) list(notes = qda_notes(a$target_guid)),
  "note.save" = function(a) list(note = qda_note_save(a$text, a$title, a$targets, a$guid)),
  "note.delete" = function(a) list(removed = qda_note_delete(a$guid)),
  "search.text" = function(a) list(hits = df_rows(qda_search(a$query, as_chr(a$source_guids), isTRUE(a$ignore_case))))
)

find_handler <- function(method) {
  ns <- environment(qda_dispatch)
  for (nm in sort(ls(ns, pattern = "^rpc_handlers"))) {
    h <- get(nm, envir = ns)[[method]]
    if (!is.null(h)) return(h)
  }
  NULL
}

# Métodos del contrato que este núcleo ya atiende; el resto responde -32601.
implemented_methods <- function() {
  ms <- vapply(qda_contract()$methods, `[[`, "", "name")
  ms[vapply(ms, function(m) !is.null(find_handler(m)), logical(1))]
}

rpc_error <- function(id, code, message, data = NULL) {
  err <- list(code = code, message = message)
  if (!is.null(data)) err$data <- data
  list(jsonrpc = "2.0", id = id, error = err)
}

qda_condition_to_error <- function(e) {
  if (inherits(e, "qda_error")) {
    code <- e$qda_code
    msg <- conditionMessage(e)
    details <- e$details
  } else {
    msg <- conditionMessage(e)
    code <- if (grepl("UNIQUE constraint failed", msg, fixed = TRUE)) "E_CONFLICT"
      else if (grepl("database is locked|busy", msg, ignore.case = TRUE)) "E_BUSY"
      else if (grepl("FOREIGN KEY constraint failed", msg, fixed = TRUE)) "E_NOT_FOUND"
      else if (grepl("fuera del texto", msg, fixed = TRUE)) "E_INVALID_RANGE"
      else "E_INTERNAL"
    details <- NULL
  }
  data <- list(code = code, message = msg)
  if (!is.null(details) && length(details)) data$details <- details
  list(code = unname(qda_error_codes[code]), message = code, data = data)
}

#' Atiende una petición JSON-RPC ya decodificada
#'
#' @param req Lista con `jsonrpc`, `method`, `params` e `id`, decodificada con
#'   `jsonlite::fromJSON(simplifyVector = FALSE)`.
#' @return La respuesta como lista, o `NULL` si la petición es una
#'   notificación (sin `id`).
#' @export
qda_dispatch <- function(req) {
  if (!is.list(req) || is.null(names(req)))
    return(rpc_error(NULL, -32600L, "Invalid Request"))
  id <- req$id
  is_notification <- !"id" %in% names(req)
  if (!identical(req$jsonrpc, "2.0") || !is.character(req$method) || length(req$method) != 1)
    return(rpc_error(id, -32600L, "Invalid Request"))
  method <- req$method
  if (method == "rpc.discover") return(list(jsonrpc = "2.0", id = id, result = qda_contract()))
  m <- contract_method(method)
  handler <- find_handler(method)
  if (is.null(m) || is.null(handler)) {
    if (is_notification) return(NULL)
    return(rpc_error(id, -32601L, "Method not found", list(method = method)))
  }
  errs <- validate_params(m, req$params)
  if (length(errs)) {
    if (is_notification) return(NULL)
    return(list(jsonrpc = "2.0", id = id, error = list(code = qda_error_codes[["E_VALIDATION"]], message = "E_VALIDATION",
      data = list(code = "E_VALIDATION", message = paste(errs, collapse = "; "), details = list(errors = as.list(errs))))))
  }
  params <- req$params %||% list()
  res <- tryCatch({
    out <- handler(params)
    out <- c(list(revision = get_revision(current_project()$con)), out)
    list(jsonrpc = "2.0", id = id, result = out)
  }, error = function(e) list(jsonrpc = "2.0", id = id, error = qda_condition_to_error(e)))
  if (is_notification) NULL else res
}
