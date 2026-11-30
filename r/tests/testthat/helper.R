qda_project_con <- function() codifica:::current_project()$con

ref_file <- function(...) system.file("referencia", ..., package = "codifica", mustWork = TRUE)

read_ref <- function(name) utils::read.csv(ref_file(name), stringsAsFactors = FALSE, encoding = "UTF-8", na.strings = "")

# Proyecto de referencia nuevo, cerrado al terminar la prueba que lo pide.
local_ref_project <- function(env = parent.frame(), user = "Referencia") {
  f <- withr::local_tempfile(fileext = ".qda", .local_envir = env)
  qda_example(f, user = user)
  withr::defer(qda_close(), envir = env)
  f
}

local_empty_project <- function(env = parent.frame(), user = "Ana") {
  f <- withr::local_tempfile(fileext = ".qda", .local_envir = env)
  qda_create(f, "Prueba", user)
  withr::defer(qda_close(), envir = env)
  f
}

code_guid <- function(name) {
  cd <- qda_codes()
  cd$guid[cd$name == name]
}

source_guid <- function(name) {
  s <- qda_sources()
  s$guid[s$name == name]
}

# Ida y vuelta por JSON, como en el cable.
wire <- function(x) jsonlite::fromJSON(codifica:::to_json(x), simplifyVector = FALSE)

rpc <- function(method, params = NULL, id = 1L) {
  req <- list(jsonrpc = "2.0", id = id, method = method)
  req$params <- params %||% structure(list(), names = character())
  wire(qda_dispatch(wire(req)))
}

`%||%` <- function(a, b) if (is.null(a)) b else a

# Proyecto de referencia con cuatro casos (P01-P04 = E01-E04), Edad y Sexo.
local_cases <- function(env = parent.frame()) {
  local_ref_project(env)
  s <- qda_sources()
  ed <- qda_variable_save("Edad", "Integer")$guid
  sx <- qda_variable_save("Sexo", "Text")$guid
  g <- character()
  for (i in 1:4) {
    nm <- sprintf("P%02d", i)
    g[nm] <- qda_case_save(nm)$guid
    qda_case_assign(g[[nm]], s$guid[s$name == sprintf("E%02d.txt", i)])
    qda_variable_set_values(list(
      list(variable_guid = ed, target_type = "case", target_guid = g[[nm]], value = c(64, 52, 71, 45)[i]),
      list(variable_guid = sx, target_type = "case", target_guid = g[[nm]], value = c("F", "M", "F", "M")[i])))
  }
  list(cases = g, edad = ed, sexo = sx)
}

