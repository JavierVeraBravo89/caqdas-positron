test_that("qda_create aplica todas las migraciones y deja el proyecto abierto", {
  f <- local_empty_project()
  info <- qda_project()
  expect_equal(info$schema_version, codifica:::latest_schema_version())
  expect_false(info$read_only)
  expect_equal(info$revision, 0L)
  expect_match(info$project_guid, "^[0-9a-f-]{36}$")
  con <- DBI::dbConnect(RSQLite::SQLite(), f)
  withr::defer(DBI::dbDisconnect(con))
  tabs <- setdiff(DBI::dbListTables(con), "sqlite_sequence")
  # 14 tablas de 001, source_media y sync_point de 002, cinco de 003.
  expect_length(tabs, 21)
  keys <- DBI::dbGetQuery(con, "SELECT key FROM meta")$key
  expect_setequal(keys, c("project_guid", "name", "schema_version", "app_version_created",
                          "app_version_modified", "created_at", "revision"))
})

test_that("qda_create rechaza un archivo existente y qda_open uno inexistente", {
  f <- local_empty_project()
  expect_error(qda_create(f, "Otra", "Ana"), class = "E_CONFLICT")
  expect_error(qda_open(tempfile(), "Ana"), class = "E_NOT_FOUND")
  basura <- withr::local_tempfile(fileext = ".qda")
  writeLines("no es sqlite", basura)
  expect_error(qda_open(basura, "Ana"), class = "E_VALIDATION")
})

test_that("sin proyecto abierto las funciones devuelven E_NO_PROJECT", {
  qda_close()
  expect_error(qda_sources(), class = "E_NO_PROJECT")
  expect_error(qda_segments(), class = "E_NO_PROJECT")
})

test_that("un esquema m\u00e1s nuevo abre en solo lectura y rechaza escrituras", {
  f <- local_empty_project()
  qda_close()
  con <- DBI::dbConnect(RSQLite::SQLite(), f)
  DBI::dbExecute(con, "PRAGMA user_version = 99")
  DBI::dbDisconnect(con)
  info <- qda_open(f, "Ana")
  expect_true(info$read_only)
  expect_equal(info$schema_version, 99L)
  expect_error(qda_code_add("Nuevo"), class = "E_READ_ONLY")
  expect_s3_class(qda_sources(), "data.frame")
})

test_that("toda escritura anota usuario y fecha, sube la revisi\u00f3n en uno y deja fila en change_log", {
  f <- local_empty_project(user = "Ana")
  ana <- qda_project()$user$guid
  code <- qda_code_add("Uno")
  expect_equal(qda_project()$revision, 1L)
  expect_equal(code$created_by, ana)
  expect_match(code$created_at, "^\\d{4}-\\d{2}-\\d{2}T\\d{2}:\\d{2}:\\d{2}Z$")
  qda_open(f, "Berta")
  berta <- qda_project()$user$guid
  expect_false(identical(ana, berta))
  upd <- qda_code_update(code$guid, list(name = "Uno bis"))
  expect_equal(qda_project()$revision, 2L)
  expect_equal(upd$modified_by, berta)
  expect_equal(upd$created_by, ana)
  log <- DBI::dbGetQuery(qda_project_con(), "SELECT revision, user_guid, entity, operation FROM change_log ORDER BY id")
  expect_equal(log$revision, c(1L, 2L))
  expect_equal(log$user_guid, c(ana, berta))
  expect_equal(log$operation, c("create", "update"))
  # El mismo nombre de usuario reutiliza el registro.
  qda_open(f, "Ana")
  expect_equal(qda_project()$user$guid, ana)
})

test_that("change_log no admite cambios ni borrados", {
  f <- local_empty_project()
  qda_code_add("Uno")
  con <- qda_project_con()
  expect_error(DBI::dbExecute(con, "DELETE FROM change_log"), "solo admite inserciones")
  expect_error(DBI::dbExecute(con, "UPDATE change_log SET entity = 'x'"), "solo admite inserciones")
})
