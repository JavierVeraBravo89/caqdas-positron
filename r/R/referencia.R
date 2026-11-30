# Proyecto sintético de referencia y respuestas grabadas (N14).

reference_dir <- function() system.file("referencia", package = "codifica", mustWork = TRUE)

read_csv_utf8 <- function(f) utils::read.csv(f, stringsAsFactors = FALSE, encoding = "UTF-8",
                                              na.strings = "")

#' Crear el proyecto sintético de referencia
#'
#' Crea un proyecto con las cinco fuentes de `referencia/`, el libro de
#' códigos de `libro_de_codigos.csv` y las 26 codificaciones de
#' `codificacion_de_referencia.csv`. Todo el material es sintético. Deja el
#' proyecto abierto.
#'
#' @param path Ruta del archivo nuevo.
#' @param user Nombre del codificador.
#' @return Lista con los datos del proyecto (invisible).
#' @examples
#' f <- tempfile(fileext = ".qda")
#' qda_example(f)
#' nrow(qda_segments())
#' qda_close()
#' @export
qda_example <- function(path, user = "Referencia") {
  dir <- reference_dir()
  qda_create(path, "Adherencia al tratamiento antihipertensivo (sint\u00e9tico)", user)
  files <- read_csv_utf8(file.path(dir, "fuentes.csv"))$fuente
  qda_import_text(file.path(dir, "fuentes", files))
  book <- read_csv_utf8(file.path(dir, "libro_de_codigos.csv"))
  guids <- character()
  for (i in seq_len(nrow(book))) {
    parent <- if (is.na(book$padre[i])) NULL else guids[[book$padre[i]]]
    code <- qda_code_add(book$codigo[i], parent_guid = parent, color = book$color[i], description = book$descripcion[i])
    guids[book$codigo[i]] <- code$guid
  }
  src <- qda_sources()
  ref <- read_csv_utf8(file.path(dir, "codificacion_de_referencia.csv"))
  for (i in seq_len(nrow(ref)))
    qda_coding_add(src$guid[match(ref$fuente[i], src$name)], ref$inicio[i], ref$fin[i], guids[[ref$codigo[i]]])
  invisible(project_info())
}

#' Grabar una respuesta por método del contrato
#'
#' Ejecuta los métodos implementados del contrato sobre el proyecto de referencia, con
#' GUID y fechas deterministas, y escribe en `dir` un archivo
#' `<método>.json` con la petición y la respuesta JSON-RPC completas. Escribe
#' además ejemplos de error en `dir/errores/`. Sirve para que la extensión
#' avance sin el servidor.
#'
#' @param dir Carpeta de destino.
#' @return Vector con las rutas escritas (invisible).
#' @export
qda_record_responses <- function(dir) {
  dir.create(file.path(dir, "errores"), recursive = TRUE, showWarnings = FALSE)
  dir <- normalizePath(dir, winslash = "/")
  counter <- 0L
  old <- options(
    codifica.guid_fn = function() { counter <<- counter + 1L; sprintf("00000000-0000-4000-8000-%012d", counter) },
    codifica.now_fn = function() "2026-11-28T12:00:00Z"
  )
  work <- tempfile("grabacion")
  dir.create(work)
  owd <- setwd(work)
  on.exit({ setwd(owd); options(old); qda_close(); unlink(work, recursive = TRUE) })
  file.copy(file.path(reference_dir(), "fuentes"), work, recursive = TRUE)
  written <- character()
  id <- 0L
  call <- function(method, params = NULL, file = method) {
    id <<- id + 1L
    req <- list(jsonrpc = "2.0", id = id, method = method)
    req$params <- params %||% structure(list(), names = character())
    # Ida y vuelta por JSON, como en el servidor.
    req <- jsonlite::fromJSON(to_json(req), simplifyVector = FALSE)
    res <- qda_dispatch(req)
    txt <- jsonlite::prettify(to_json(list(request = req, response = res)), indent = 2)
    txt <- gsub(normalizePath(work, winslash = "/"), ".", txt, fixed = TRUE)
    f <- file.path(dir, paste0(file, ".json"))
    writeBin(charToRaw(enc2utf8(paste0(txt))), f)
    written <<- c(written, f)
    res$result
  }
  call("source.list", file = "errores/E_NO_PROJECT")
  call("project.create", list(path = "referencia.qda", name = "Adherencia al tratamiento antihipertensivo (sint\u00e9tico)",
                              user = "Referencia"))
  imp <- call("source.import", list(paths = as.list(file.path("fuentes", read_csv_utf8(file.path(reference_dir(), "fuentes.csv"))$fuente))))
  src <- stats::setNames(vapply(imp$report$imported, function(s) s$guid, ""), vapply(imp$report$imported, function(s) s$name, ""))
  book <- read_csv_utf8(file.path(reference_dir(), "libro_de_codigos.csv"))
  codes <- character()
  for (i in seq_len(nrow(book))) {
    params <- list(name = book$codigo[i], parent_guid = if (is.na(book$padre[i])) NULL else codes[[book$padre[i]]],
                   color = book$color[i], description = book$descripcion[i])
    if (i == 1) r <- call("code.create", params) else r <- qda_dispatch(list(jsonrpc = "2.0", id = 0L, method = "code.create", params = params))$result
    codes[book$codigo[i]] <- r$code$guid
  }
  ref <- read_csv_utf8(file.path(reference_dir(), "codificacion_de_referencia.csv"))
  first_coding <- NULL
  for (i in seq_len(nrow(ref))) {
    params <- list(source_guid = src[[ref$fuente[i]]], start = ref$inicio[i], end = ref$fin[i], code_guid = codes[[ref$codigo[i]]])
    if (i == 1) r <- call("coding.add", params) else r <- qda_dispatch(list(jsonrpc = "2.0", id = 0L, method = "coding.add", params = params))$result
    if (i == 1) first_coding <- r
  }
  rev_after_coding <- get_revision(current_project()$con)
  call("source.list")
  call("source.get", list(guid = src[["X01-caracteres.txt"]]))
  call("code.list")
  call("segments.query", list(code_guids = list(codes[["Emociones"]])))
  call("search.text", list(query = "pastilla", ignore_case = TRUE))
  call("code.update", list(guid = codes[["Costo"]], fields = list(name = "Costo de bolsillo")))
  call("code.move", list(guid = codes[["Costo"]], parent_guid = codes[["Acceso"]], position = 0L))
  call("note.save", list(title = "Trato que aleja", text = "Aparece en E02 y E04 ligado a consultas breves.",
                         targets = list(list(type = "code", guid = codes[["Trato que aleja"]]))))
  call("note.list", list(target_guid = codes[["Trato que aleja"]]))
  call("selection.update", list(guid = first_coding$selection$guid, start = 168L, end = 241L))
  call("project.changes", list(since = rev_after_coding))
  extra <- qda_dispatch(list(jsonrpc = "2.0", id = 0L, method = "coding.add",
                             params = list(source_guid = src[["E03.txt"]], start = 0L, end = 10L, code_guid = codes[["Olvido"]])))$result
  call("coding.remove", list(guid = extra$coding$guid))
  call("code.merge", list(from_guid = codes[["Ausencia de s\u00edntomas"]], into_guid = codes[["Olvido"]]))
  call("code.delete", list(guid = codes[["Efectos adversos"]]))
  notes <- qda_notes()
  call("note.delete", list(guid = notes[[1]]$guid))
  call("project.open", list(path = "referencia.qda", user = "Referencia"))
  call("coding.add", list(source_guid = src[["E01.txt"]], start = 0L, end = 100000L, code_guid = codes[["Olvido"]]),
       file = "errores/E_INVALID_RANGE")
  call("code.create", list(name = "Olvido", parent_guid = codes[["Barreras"]]), file = "errores/E_CONFLICT")
  call("source.get", list(guid = "ffffffff-ffff-4fff-8fff-ffffffffffff"), file = "errores/E_NOT_FOUND")
  call("coding.add", list(source_guid = "no-es-guid", start = 0L, end = 1L, code_guid = codes[["Olvido"]]),
       file = "errores/E_VALIDATION")
  record_analysis(call, src, codes)
  # Importación (etapa A). Va al final para no mover las grabaciones de 0.1.
  writeBin(charToRaw(enc2utf8(paste0("id;edad;grupo;respuesta\n",
    "P01;34;A;Me cuesta acordarme de la pastilla de la noche.\n",
    "P02;51;B;La tomo con el desayuno, nunca se me olvida.\n"))), "encuesta.csv")
  call("source.importPreview", list(path = "fuentes/E01.txt"))
  call("table.preview", list(path = "encuesta.csv"))
  call("table.import", list(spec = list(path = "encuesta.csv", id_column = "id", text_columns = list("respuesta"),
                                        variable_columns = list(list(column = "edad", type = "Integer"),
                                                                list(column = "grupo", type = "Text")),
                                        source_naming = "per_cell")))
  call("codebook.exportQdc", list(path = "libro.qdc"))
  call("codebook.importQdc", list(path = "libro.qdc"))
  writeLines("x", "audio.xyz")
  call("source.importPreview", list(path = "audio.xyz"), file = "errores/E_UNSUPPORTED_FORMAT")
  file.create("vacio.txt")
  call("source.importPreview", list(path = "vacio.txt"), file = "errores/E_EMPTY_IMPORT")
  record_maps(call, src, codes)
  record_media(call, codes)
  # Contrato 0.3: respaldo con destino fijo, para que la grabación sea estable.
  call("project.backup", list(path = "respaldo.qda"))
  invisible(written)
}

# Casos, variables y análisis (contrato 0.2, etapa A). Va al final para no
# mover los GUID ni las revisiones de las grabaciones de 0.1.
record_analysis <- function(call, src, codes) {
  quiet <- function(method, params) qda_dispatch(list(jsonrpc = "2.0", id = 0L, method = method, params = params))$result
  edad <- call("variable.save", list(name = "Edad", type = "Integer"))$variable$guid
  sexo <- quiet("variable.save", list(name = "Sexo", type = "Text"))$variable$guid
  people <- list(c("P01", "E01.txt", 64, "F"), c("P02", "E02.txt", 52, "M"), c("P03", "E03.txt", 71, "F"),
                 c("P04", "E04.txt", 45, "M"))
  cases <- character()
  for (i in seq_along(people)) {
    x <- people[[i]]
    r <- if (i == 1) call("case.save", list(name = x[1])) else quiet("case.save", list(name = x[1]))
    cases[x[1]] <- r$case$guid
    params <- list(case_guid = r$case$guid, add = list(list(type = "source", guid = src[[x[2]]])))
    if (i == 1) call("case.assign", params) else quiet("case.assign", params)
    vals <- list(list(variable_guid = edad, target_type = "case", target_guid = r$case$guid, value = as.integer(x[3])),
                 list(variable_guid = sexo, target_type = "case", target_guid = r$case$guid, value = x[4]))
    if (i == 1) call("variable.setValues", list(values = vals)) else quiet("variable.setValues", list(values = vals))
  }
  call("case.list")
  call("variable.list")
  call("analysis.frequencies", list(group_by = "variable", variable_guid = sexo))
  call("analysis.cooccurrence", list(mode = "same_case", filter = list(code_guids = list(codes[["Olvido"]],
                                     codes[["Rutinas y recordatorios"]], codes[["Emociones"]]))))
  call("analysis.matrix", list(columns = "case", filter = list(code_guids = list(codes[["Barreras"]]))))
  call("analysis.network", list(filter = list(code_guids = list(codes[["Facilitadores"]], codes[["Barreras"]])),
                                mode = "same_source"))
  call("analysis.words", list(top = 10L))
  call("analysis.export", list(method = "analysis.frequencies", params = structure(list(), names = character()),
                               path = "frecuencias.csv", format = "csv"))
  tmp <- quiet("case.save", list(name = "Caso de prueba"))$case$guid
  call("case.delete", list(guid = tmp))
  tmp <- quiet("variable.save", list(name = "Variable de prueba", type = "Boolean"))$variable$guid
  call("variable.delete", list(guid = tmp))
  invisible()
}

# Mapas conceptuales y relaciones entre códigos (contrato 0.2, etapa B).
record_maps <- function(call, src, codes) {
  rel <- call("relation.save", list(from_code = codes[["Olvido"]], to_code = codes[["Rutinas y recordatorios"]],
                                    type = "se contrarresta con", directed = TRUE,
                                    description = "Las rutinas aparecen como respuesta al olvido."))$relation
  call("relation.list", list(code_guid = codes[["Olvido"]]))
  v <- replicate(4, new_guid())
  vertices <- list(
    list(guid = v[1], target_type = "code", target_guid = codes[["Olvido"]], label = "Olvido",
         x = 120, y = 80, color = "#d62728", shape = "rectangle"),
    list(guid = v[2], target_type = "code", target_guid = codes[["Rutinas y recordatorios"]],
         label = "Rutinas y recordatorios", x = 420, y = 80, color = NULL, shape = "rectangle"),
    list(guid = v[3], target_type = "source", target_guid = src[["E01.txt"]], label = "E01.txt",
         x = 120, y = 260, color = NULL, shape = "ellipse"),
    list(guid = v[4], target_type = "free", target_guid = NULL, label = "Idea: el apoyo familiar sostiene la rutina",
         x = 420, y = 260, color = "#ffdd57", shape = "note"))
  edges <- list(
    list(guid = new_guid(), from = v[1], to = v[2], label = rel$type, directed = TRUE, relation_guid = rel$guid),
    list(guid = new_guid(), from = v[3], to = v[1], label = "ejemplo", directed = TRUE, relation_guid = NULL),
    list(guid = new_guid(), from = v[4], to = v[2], label = NULL, directed = FALSE, relation_guid = NULL))
  g <- call("graph.save", list(name = "Olvido y rutinas", description = "Mapa de ejemplo",
                               vertices = vertices, edges = edges))$graph
  call("graph.list")
  call("graph.get", list(guid = g$guid))
  call("analysis.network", list(filter = list(code_guids = list(codes[["Olvido"]], codes[["Rutinas y recordatorios"]])),
                                include = list("relation")), file = "analysis.network-relation")
  tmp <- qda_dispatch(list(jsonrpc = "2.0", id = 0L, method = "relation.save",
                           params = list(from_code = codes[["Emociones"]], to_code = codes[["Olvido"]],
                                         type = "se asocia con", directed = FALSE)))$result$relation$guid
  call("relation.delete", list(guid = tmp))
  tmp <- qda_dispatch(list(jsonrpc = "2.0", id = 0L, method = "graph.save",
                           params = list(name = "Borrador", vertices = list(), edges = list())))$result$graph$guid
  call("graph.delete", list(guid = tmp))
}

# Multimedia (etapa B). Va al final para no mover las grabaciones anteriores.
record_media <- function(call, codes) {
  quiet <- function(method, params) qda_dispatch(list(jsonrpc = "2.0", id = 0L, method = method, params = params))$result
  file.copy(file.path(reference_dir(), "medios"), ".", recursive = TRUE)
  imp <- call("source.import", list(paths = list("medios/M01-sala-de-espera.png", "medios/M02-entrevista.wav",
                                                 "medios/M02-entrevista.vtt")), file = "source.import.medios")
  img <- imp$report$imported[[1]]$guid
  aud <- imp$report$imported[[2]]$guid
  call("source.media", list(guid = img))
  call("source.media", list(guid = aud), file = "source.media.audio")
  call("coding.addRegion", list(source_guid = img, code_guid = codes[["Rutinas y recordatorios"]],
                                region = list(x = 130L, y = 30L, w = 100L, h = 120L)))
  call("coding.addRegion", list(source_guid = aud, code_guid = codes[["Rutinas y recordatorios"]],
                                time = list(start_ms = 3500L, end_ms = 8000L)), file = "coding.addRegion.tiempo")
  quiet("coding.add", list(source_guid = aud, start = 56L, end = 130L, code_guid = codes[["Olvido"]]))
  call("source.get", list(guid = aud), file = "source.get.audio")
  call("sync.list", list(source_guid = aud))
  call("sync.save", list(source_guid = aud, points = list(list(position = 0L, ms = 0L), list(position = 56L, ms = 3400L),
                                                          list(position = 132L, ms = 8000L), list(position = 190L, ms = 12000L))))
  call("segments.query", list(source_guids = list(img, aud)), file = "segments.query.medios")
  invisible()
}
