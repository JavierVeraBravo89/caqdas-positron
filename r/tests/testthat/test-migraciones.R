mig_dir <- function(extra = list()) {
  d <- withr::local_tempdir(.local_envir = parent.frame())
  file.copy(system.file("migraciones", "001-esquema-inicial.sql", package = "codifica"), d)
  for (nm in names(extra)) writeLines(extra[[nm]], file.path(d, nm), useBytes = TRUE)
  d
}

# Proyecto de referencia con el esquema 1 (fixtures/referencia-v1.qda, escrito
# con el paquete antes de la migración 002), aunque el paquete traiga más
# migraciones.
v1_project <- function(env = parent.frame()) {
  f <- withr::local_tempfile(fileext = ".qda", .local_envir = env)
  file.copy(test_path("fixtures", "referencia-v1.qda"), f)
  f
}

dump_db <- function(f) {
  con <- DBI::dbConnect(RSQLite::SQLite(), f, flags = RSQLite::SQLITE_RO)
  withr::defer(DBI::dbDisconnect(con))
  tabs <- sort(DBI::dbListTables(con))
  c(list(user_version = codifica:::schema_version(con)),
    stats::setNames(lapply(tabs, function(t) DBI::dbGetQuery(con, sprintf("SELECT * FROM \"%s\" ORDER BY 1", t))), tabs))
}

test_that("split_sql respeta cuerpos de disparadores, comillas y comentarios", {
  sql <- "CREATE TABLE a (x TEXT DEFAULT 'a;b'); -- comentario; con punto y coma
  CREATE TRIGGER t BEFORE DELETE ON a BEGIN SELECT RAISE(ABORT, 'no; nunca'); END;
  /* bloque ; */ INSERT INTO a VALUES ('c''d;');"
  s <- codifica:::split_sql(sql)
  expect_length(s, 3)
  expect_match(s[2], "END$")
  expect_match(s[3], "^INSERT")
})

test_that("una migraci\u00f3n nueva respalda, migra y es idempotente", {
  f <- v1_project()
  d <- mig_dir(list("002-prueba.sql" = c("BEGIN;", "CREATE TABLE prueba (id INTEGER PRIMARY KEY);",
                                         "PRAGMA user_version = 2;", "COMMIT;")))
  con <- codifica:::db_connect(f)
  withr::defer(DBI::dbDisconnect(con))
  r1 <- codifica:::migrate(con, path = f, dir = d)
  expect_equal(c(r1$from, r1$to), c(1L, 2L))
  expect_true(file.exists(r1$backup))
  expect_true(DBI::dbExistsTable(con, "prueba"))
  expect_equal(codifica:::get_meta(con, "schema_version"), "2")
  # El respaldo conserva la versión anterior completa.
  b <- dump_db(r1$backup)
  expect_equal(b$user_version, 1L)
  expect_equal(nrow(b$coding), 26L)
  # Segunda pasada: nada que hacer, sin respaldo nuevo.
  r2 <- codifica:::migrate(con, path = f, dir = d)
  expect_null(r2$backup)
  expect_equal(c(r2$from, r2$to), c(2L, 2L))
  expect_length(list.files(dirname(f), pattern = paste0(basename(f), "\\.respaldo")), 1)
})

test_that("una migraci\u00f3n que falla deja el original intacto", {
  f <- v1_project()
  before <- dump_db(f)
  d <- mig_dir(list("002-falla.sql" = c("CREATE TABLE a_medias (id INTEGER);",
                                        "ALTER TABLE code ADD COLUMN extra TEXT;",
                                        "INSERT INTO tabla_que_no_existe VALUES (1);")))
  con <- codifica:::db_connect(f)
  expect_error(codifica:::migrate(con, path = f, dir = d))
  DBI::dbDisconnect(con)
  after <- dump_db(f)
  expect_identical(after, before)
})

test_that("qda_open informa la falla de migraci\u00f3n como E_INTERNAL sin tocar el archivo", {
  f <- v1_project()
  before <- dump_db(f)
  d <- mig_dir(list("002-falla.sql" = "INSERT INTO no_existe VALUES (1);"))
  local_mocked_bindings(migrations_dir = function() d, .package = "codifica")
  expect_error(qda_open(f, "Ana"), class = "E_INTERNAL")
  expect_identical(dump_db(f), before)
})

test_that("qda_open migra un archivo de versi\u00f3n anterior", {
  f <- v1_project()
  d <- withr::local_tempdir()
  file.copy(codifica:::list_migrations()$file, d)
  n <- codifica:::latest_schema_version() + 1L
  writeLines("CREATE TABLE prueba (id INTEGER PRIMARY KEY);", file.path(d, sprintf("%03d-prueba.sql", n)))
  local_mocked_bindings(migrations_dir = function() d, .package = "codifica")
  info <- qda_open(f, "Ana")
  withr::defer(qda_close())
  expect_equal(info$schema_version, n)
  expect_false(info$read_only)
  expect_equal(nrow(qda_segments()), 26L)
})
